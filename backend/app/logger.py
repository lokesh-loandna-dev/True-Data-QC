import logging
from logging.handlers import TimedRotatingFileHandler
import os
import re
from datetime import datetime, timezone, timedelta

# Ensure logs directory exists inside backend directory
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG_DIR = os.path.join(BASE_DIR, "logs")
os.makedirs(LOG_DIR, exist_ok=True)
LOG_FILE = os.path.join(LOG_DIR, "backend.log")
API_INGESTION_LOG_FILE = os.path.join(LOG_DIR, "api_ingestion.log")
ACTIVITY_LOG_FILE = os.path.join(LOG_DIR, "activity.log")

# Create dedicated backend logger
logger = logging.getLogger("ops_qc_backend")
logger.setLevel(logging.INFO)

# Create dedicated API ingestion logger (isolated from backend.log)
api_ingestion_logger = logging.getLogger("ops_qc_api_ingestion")
api_ingestion_logger.setLevel(logging.INFO)
api_ingestion_logger.propagate = False

# Create dedicated business activity logger (isolated from backend.log; retention managed by logrotate)
activity_logger = logging.getLogger("ops_qc_activity")
activity_logger.setLevel(logging.INFO)
activity_logger.propagate = False

# Formatter displaying timestamp, log level, action, username, email, and clear issue statement with fixed column alignment
class StructuredLogFormatter(logging.Formatter):
    def format(self, record):
        timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        username = str(getattr(record, 'username', 'N/A') or 'N/A')
        email = str(getattr(record, 'email', 'N/A') or 'N/A')
        action = str(getattr(record, 'action', 'GENERAL') or 'GENERAL')
        raw_issue = getattr(record, 'issue', None)
        if raw_issue is None:
            raw_issue = record.getMessage()
        
        # Clean and sanitize issue message (replace newlines to ensure single-line column alignment)
        issue_str = str(raw_issue)
        lines = [line.strip() for line in issue_str.replace("\r\n", "\n").replace("\r", "\n").split("\n") if line.strip()]
        clean_issue = " | ".join(lines) if lines else ""
        
        if record.exc_info:
            if not record.exc_text:
                record.exc_text = self.formatException(record.exc_info)
            if record.exc_text:
                exc_lines = [l.strip() for l in record.exc_text.replace("\r\n", "\n").replace("\r", "\n").split("\n") if l.strip()]
                clean_issue += " | Exception: " + " | ".join(exc_lines)

        levelname = record.levelname
        
        return (
            f"[{timestamp}] "
            f"[{levelname:<7}] "
            f"[Action: {action:<22}] "
            f"[Username: {username:<12}] "
            f"[Email: {email:<25}] - "
            f"Issue: {clean_issue}"
        )

formatter = StructuredLogFormatter()

# Add TimedRotatingFileHandler to rotate daily and retain 3 days of logs
if not any(isinstance(h, logging.FileHandler) for h in logger.handlers):
    file_handler = TimedRotatingFileHandler(
        LOG_FILE,
        when='D',
        interval=1,
        backupCount=3,
        encoding='utf-8'
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

# Add Stream (Console) Handler if not already added
if not any(isinstance(h, logging.StreamHandler) and not isinstance(h, logging.FileHandler) for h in logger.handlers):
    console_handler = logging.StreamHandler()
    console_handler.setFormatter(formatter)
    logger.addHandler(console_handler)

# Route SQLAlchemy pool warnings into the same log file for early pool exhaustion visibility
_sa_pool_logger = logging.getLogger("sqlalchemy.pool")
_sa_pool_logger.setLevel(logging.WARNING)
if not any(isinstance(h, logging.FileHandler) for h in _sa_pool_logger.handlers):
    _sa_pool_logger.addHandler(file_handler)

# Dedicated daily rotating file handler for API ingestion logs
if not any(isinstance(h, logging.FileHandler) for h in api_ingestion_logger.handlers):
    api_ingestion_file_handler = TimedRotatingFileHandler(
        API_INGESTION_LOG_FILE,
        when='D',
        interval=1,
        backupCount=3,
        encoding='utf-8'
    )
    api_ingestion_file_handler.setFormatter(formatter)
    api_ingestion_logger.addHandler(api_ingestion_file_handler)

# Dedicated file handler for business activity logs (rotation & retention managed by logrotate)
if not any(isinstance(h, logging.FileHandler) for h in activity_logger.handlers):
    activity_file_handler = logging.FileHandler(
        ACTIVITY_LOG_FILE,
        encoding='utf-8'
    )
    activity_file_handler.setFormatter(formatter)
    activity_logger.addHandler(activity_file_handler)


def _purge_old_lines(log_file_path: str, cutoff: datetime):
    """Remove log lines older than cutoff from an active log file."""
    if not os.path.exists(log_file_path):
        return
    try:
        with open(log_file_path, "r", encoding="utf-8") as f:
            lines = f.readlines()

        retained_lines = []
        for line in lines:
            match = re.match(r"^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) UTC\]", line)
            if match:
                try:
                    log_dt = datetime.strptime(match.group(1), "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
                    if log_dt >= cutoff:
                        retained_lines.append(line)
                except ValueError:
                    retained_lines.append(line)
            else:
                retained_lines.append(line)

        with open(log_file_path, "w", encoding="utf-8") as f:
            f.writelines(retained_lines)
    except Exception:
        pass


def cleanup_old_logs(retention_days: int = 3):
    """
    Purges log lines in backend.log, api_ingestion.log, and backup log files in the logs directory
    that are older than retention_days (default 3 days).
    """
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=retention_days)

    # 1. Clean up old lines inside active log files
    _purge_old_lines(LOG_FILE, cutoff)
    _purge_old_lines(API_INGESTION_LOG_FILE, cutoff)

    # 2. Remove rotated backup log files older than retention_days (never touch activity.log* managed by logrotate)
    try:
        cutoff_ts = cutoff.timestamp()
        for fname in os.listdir(LOG_DIR):
            fpath = os.path.join(LOG_DIR, fname)
            if (
                os.path.isfile(fpath)
                and fname not in ("backend.log", "api_ingestion.log")
                and not fname.startswith("activity.log")
            ):
                if os.path.getmtime(fpath) < cutoff_ts:
                    try:
                        os.remove(fpath)
                    except OSError:
                        pass
    except Exception:
        pass


def _emit_log(target_logger: logging.Logger, level: str, action: str, issue: str, username: str = "N/A", email: str = "N/A", audit_db: bool = True):
    """Shared helper to sanitize, format, emit to a logger, and optionally record DB audit log."""
    username_clean = username if username else "N/A"
    email_clean = email if email else "N/A"

    issue_str = str(issue) if issue else ""
    lines = [line.strip() for line in issue_str.replace("\r\n", "\n").replace("\r", "\n").split("\n") if line.strip()]
    clean_issue = " | ".join(lines) if lines else ""

    extra = {
        'username': username_clean,
        'email': email_clean,
        'action': action,
        'issue': clean_issue
    }

    lvl = level.upper()
    if lvl in ("ERROR", "CRITICAL"):
        target_logger.error(clean_issue, extra=extra)
    elif lvl in ("WARNING", "WARN"):
        target_logger.warning(clean_issue, extra=extra)
    elif lvl == "DEBUG":
        target_logger.debug(clean_issue, extra=extra)
    else:
        target_logger.info(clean_issue, extra=extra)

    if audit_db:
        try:
            from app.database.operations import create_audit_log
            create_audit_log(
                log_level=lvl,
                action=action,
                username=username_clean,
                email=email_clean,
                issue=clean_issue
            )
        except Exception:
            # DB log failure should never disrupt request flow
            pass


def log_event(level: str, action: str, issue: str, username: str = "N/A", email: str = "N/A"):
    """
    Logs backend events with timestamp, username, email, action, and explicit issue description.
    Persists to backend.log, outputs to console, and attempts database audit log recording.
    """
    _emit_log(logger, level, action, issue, username=username, email=email, audit_db=True)


def log_api_ingestion(level: str, action: str, issue: str, username: str = "N/A", email: str = "N/A", audit_db: bool = False):
    """
    Logs API ingestion events exclusively to backend/logs/api_ingestion.log,
    keeping API ingestion diagnostics separated from backend.log.
    """
    _emit_log(api_ingestion_logger, level, action, issue, username=username, email=email, audit_db=audit_db)


def log_activity(
    action_type: str,
    module: str,
    user_id: int | None = None,
    username: str | None = None,
    email: str | None = None,
    user_role: str | None = None,
    entity_id: int | None = None,
    loan_id: str | None = None,
    filename: str | None = None,
    ingestion_mode: str | None = None,
    record_count: int | None = None,
) -> None:
    """
    Logs business activity events (INGESTED / UPDATED / DELETED) exclusively to
    backend/logs/activity.log in single-line formatted text.
    """
    parts = [f"Module: {str(module or '').strip() or 'N/A'}"]
    if user_id is not None:
        parts.append(f"UserId: {user_id}")
    if user_role:
        parts.append(f"Role: {user_role}")
    if entity_id is not None:
        parts.append(f"EntityId: {entity_id}")
    if loan_id is not None:
        parts.append(f"LoanId: {loan_id}")
    if filename is not None:
        parts.append(f"File: {filename}")
    if ingestion_mode is not None:
        parts.append(f"Mode: {ingestion_mode}")
    if record_count is not None:
        parts.append(f"Records: {record_count}")

    detail = " | ".join(parts)
    action_clean = str(action_type or "ACTIVITY").strip().upper()
    _emit_log(
        activity_logger,
        "INFO",
        action_clean,
        detail,
        username=username or "System",
        email=email or "N/A",
        audit_db=False,
    )


