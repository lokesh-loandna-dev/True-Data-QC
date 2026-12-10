import json
import math
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text

from app.auth import get_current_user_id
from app.database.connection import engine
from app.database.operations import get_user_by_id

router = APIRouter(
    prefix="/api/activity-logs",
    tags=["Activity Logs"],
)

_COL_MAP: Dict[str, str] = {
    "id": "al.id",
    "created_at": "al.created_at",
    "action_type": "al.action_type",
    "module": "al.module",
    "entity_id": "al.entity_id",
    "loan_id": "al.loan_id",
    "filename": "al.filename",
    "ingestion_mode": "al.ingestion_mode",
    "record_count": "al.record_count",
    "username": "al.username",
    "email": "al.email",
    "user_role": "al.user_role",
}

_FILTER_OPTION_COLS: Dict[str, str] = {
    "action_type": "al.action_type",
    "module": "al.module",
    "loan_id": "al.loan_id",
    "filename": "al.filename",
    "ingestion_mode": "al.ingestion_mode",
    "username": "al.username",
    "user_role": "al.user_role",
}


def _format_utc_iso(dt_val: Any) -> Optional[str]:
    if not dt_val:
        return None
    if isinstance(dt_val, str):
        if not dt_val.endswith("Z") and "+" not in dt_val:
            return dt_val + "Z"
        return dt_val
    iso = dt_val.isoformat()
    if not iso.endswith("Z") and "+" not in iso:
        return iso + "Z"
    return iso


def _parse_utc_param(val: Optional[str]) -> Optional[datetime]:
    if not val:
        return None
    s = val.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is not None:
            dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
        return dt
    except Exception:
        return None


def _require_authenticated_user(user_id: int = Depends(get_current_user_id)) -> dict:
    user = get_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


def _build_numeric_clause(expr: str, fval: dict, prefix: str, params: dict) -> Optional[str]:
    op = str(fval.get("operator", "=")).strip().lower()
    raw_v1 = fval.get("value")
    if raw_v1 is None or str(raw_v1).strip() == "":
        return None
    try:
        v1 = float(raw_v1)
    except (TypeError, ValueError):
        return None

    p1 = f"{prefix}_v1"
    params[p1] = v1
    op_map = {"=": "=", "!=": "!=", ">": ">", ">=": ">=", "<": "<", "<=": "<="}
    if op in op_map:
        return f"CAST({expr} AS FLOAT) {op_map[op]} :{p1}"
    if op == "between":
        raw_v2 = fval.get("value2")
        if raw_v2 is None or str(raw_v2).strip() == "":
            return None
        try:
            v2 = float(raw_v2)
        except (TypeError, ValueError):
            return None
        p2 = f"{prefix}_v2"
        lo, hi = (v1, v2) if v1 <= v2 else (v2, v1)
        params[p1], params[p2] = lo, hi
        return f"CAST({expr} AS FLOAT) BETWEEN :{p1} AND :{p2}"
    return None


def _build_where_clauses(
    *,
    search: Optional[str] = None,
    action_type: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    filters: Optional[str] = None,
    exclude_filter_col: Optional[str] = None,
) -> tuple[List[str], Dict[str, Any]]:
    clauses: List[str] = []
    params: Dict[str, Any] = {}

    if action_type and action_type.strip().upper() in ("INGESTED", "UPDATED", "DELETED"):
        clauses.append("UPPER(LTRIM(RTRIM(al.action_type))) = :quick_action_type")
        params["quick_action_type"] = action_type.strip().upper()

    from_dt = _parse_utc_param(from_date)
    if from_dt is not None:
        clauses.append("al.created_at >= :from_dt")
        params["from_dt"] = from_dt

    to_dt = _parse_utc_param(to_date)
    if to_dt is not None:
        clauses.append("al.created_at <= :to_dt")
        params["to_dt"] = to_dt

    if search and search.strip():
        params["search"] = f"%{search.strip()}%"
        search_fields = [
            "al.action_type LIKE :search",
            "al.module LIKE :search",
            "al.loan_id LIKE :search",
            "al.filename LIKE :search",
            "al.ingestion_mode LIKE :search",
            "al.username LIKE :search",
            "al.email LIKE :search",
            "al.user_role LIKE :search",
        ]
        clauses.append("(" + " OR ".join(search_fields) + ")")

    if filters:
        try:
            parsed_filters = json.loads(filters)
        except Exception:
            parsed_filters = None
        if isinstance(parsed_filters, dict):
            for idx, (col_key, fval) in enumerate(parsed_filters.items()):
                if exclude_filter_col and col_key == exclude_filter_col:
                    continue
                expr = _COL_MAP.get(col_key)
                if not expr or fval is None:
                    continue
                prefix = f"cf_{idx}"
                built = None
                if isinstance(fval, dict) and fval.get("type") == "number":
                    built = _build_numeric_clause(expr, fval, prefix, params)
                elif isinstance(fval, list) and len(fval) > 0:
                    clean_vals = [str(v).strip() for v in fval if v is not None and str(v).strip() != ""]
                    if clean_vals:
                        placeholders = []
                        for vi, val in enumerate(clean_vals[:1500]):
                            pname = f"{prefix}_{vi}"
                            params[pname] = val
                            placeholders.append(f":{pname}")
                        built = f"LTRIM(RTRIM(CAST({expr} AS NVARCHAR(500)))) IN ({', '.join(placeholders)})"
                elif isinstance(fval, str) and fval.strip():
                    pname = f"{prefix}_s"
                    params[pname] = f"%{fval.strip()}%"
                    built = f"CAST({expr} AS NVARCHAR(500)) LIKE :{pname}"

                if built:
                    clauses.append(built)

    return clauses, params


def _ensure_activity_table_exists(conn) -> bool:
    exists = conn.execute(
        text("SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'activity_logs'")
    ).scalar()
    return bool(exists)


@router.get("/")
def get_activity_logs(
    _: dict = Depends(_require_authenticated_user),
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=200),
    search: Optional[str] = None,
    action_type: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    sort_by: str = Query("created_at"),
    sort_dir: str = Query("desc"),
    filters: Optional[str] = None,
    include_filter_options: bool = False,
):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    try:
        with engine.connect() as conn:
            if not _ensure_activity_table_exists(conn):
                raise HTTPException(
                    status_code=503,
                    detail="Activity logs table (dbo.activity_logs) does not exist yet. Please ask the DBA to run backend/activity_logs_dba.sql.",
                )

            clauses, params = _build_where_clauses(
                search=search,
                action_type=action_type,
                from_date=from_date,
                to_date=to_date,
                filters=filters,
            )
            where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""

            sort_col = _COL_MAP.get(sort_by, "al.created_at")
            sort_direction = "ASC" if str(sort_dir).strip().lower() == "asc" else "DESC"
            if sort_col == "al.created_at":
                order_sql = f"ORDER BY al.created_at {sort_direction}, al.id {sort_direction}"
            else:
                order_sql = f"ORDER BY {sort_col} {sort_direction}, al.created_at DESC, al.id DESC"

            total = conn.execute(
                text(f"SELECT COUNT(*) FROM dbo.activity_logs al {where_sql}"),
                params,
            ).scalar() or 0

            offset = (page - 1) * limit
            query_params = {**params, "offset": offset, "limit": limit}
            rows = conn.execute(
                text(f"""
                    SELECT
                        al.id,
                        al.created_at,
                        al.action_type,
                        al.module,
                        al.entity_id,
                        al.loan_id,
                        al.filename,
                        al.ingestion_mode,
                        al.record_count,
                        al.user_id,
                        al.username,
                        al.email,
                        al.user_role
                    FROM dbo.activity_logs al
                    {where_sql}
                    {order_sql}
                    OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY
                """),
                query_params,
            ).mappings().all()

            logs = []
            for row in rows:
                item = dict(row)
                item["created_at"] = _format_utc_iso(item.get("created_at"))
                logs.append(item)

            resp: Dict[str, Any] = {
                "status": "success",
                "logs": logs,
                "total": total,
                "page": page,
                "limit": limit,
                "total_pages": math.ceil(total / limit) if total else 0,
            }

            if include_filter_options:
                filter_opts: Dict[str, List[str]] = {}
                for opt_key, opt_expr in _FILTER_OPTION_COLS.items():
                    opt_rows = conn.execute(
                        text(f"""
                            SELECT DISTINCT TOP 200 LTRIM(RTRIM(CAST({opt_expr} AS NVARCHAR(500)))) AS val
                            FROM dbo.activity_logs al
                            WHERE {opt_expr} IS NOT NULL AND LTRIM(RTRIM(CAST({opt_expr} AS NVARCHAR(500)))) <> ''
                            ORDER BY val
                        """)
                    ).scalars().all()
                    filter_opts[opt_key] = [str(v) for v in opt_rows if v is not None]
                resp["filter_options"] = filter_opts

            return resp
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/filter-options")
def get_activity_log_filter_options(
    _: dict = Depends(_require_authenticated_user),
    column: str = Query(...),
    search: Optional[str] = None,
    global_search: Optional[str] = None,
    action_type: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    filters: Optional[str] = None,
    limit: int = Query(200, ge=1, le=500),
):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    target_expr = _FILTER_OPTION_COLS.get(column)
    if not target_expr:
        return {"status": "success", "column": column, "options": []}

    try:
        with engine.connect() as conn:
            if not _ensure_activity_table_exists(conn):
                return {"status": "success", "column": column, "options": []}

            clauses, params = _build_where_clauses(
                search=global_search,
                action_type=action_type,
                from_date=from_date,
                to_date=to_date,
                filters=filters,
                exclude_filter_col=column,
            )
            clauses.append(
                f"{target_expr} IS NOT NULL AND LTRIM(RTRIM(CAST({target_expr} AS NVARCHAR(500)))) <> ''"
            )
            if search and search.strip():
                clauses.append(f"CAST({target_expr} AS NVARCHAR(500)) LIKE :opt_search")
                params["opt_search"] = f"%{search.strip()}%"

            where_sql = "WHERE " + " AND ".join(clauses)
            rows = conn.execute(
                text(f"""
                    SELECT DISTINCT TOP {int(limit)} LTRIM(RTRIM(CAST({target_expr} AS NVARCHAR(500)))) AS val
                    FROM dbo.activity_logs al
                    {where_sql}
                    ORDER BY val ASC
                """),
                params,
            ).scalars().all()
            return {
                "status": "success",
                "column": column,
                "options": [str(v) for v in rows if v is not None],
            }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
