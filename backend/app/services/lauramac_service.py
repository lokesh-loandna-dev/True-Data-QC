import json
import time
import urllib.request
import urllib.error
from datetime import datetime, timezone
from typing import Dict, Any, Optional

from app.config import LAURAMAC_BASE_URL, LAURAMAC_USERNAME, LAURAMAC_PASSWORD
from app.logger import log_api_ingestion


class LauramacError(Exception):
    """Base exception for Lauramac API errors."""
    pass


class LauramacAuthError(LauramacError):
    """Authentication failure with Lauramac."""
    pass


class LauramacAPIError(LauramacError):
    """Error returned by Lauramac loan data API."""
    pass


class LauramacService:
    def __init__(self):
        self._token: Optional[str] = None
        self._token_expires_at: float = 0.0  # Unix timestamp

    def authenticate(
        self,
        force: bool = False,
        username: str = "N/A",
        email: str = "N/A",
        request_id: str = "",
    ) -> str:
        """Authenticate with Lauramac and obtain a Bearer Token.

        Caches the token in-memory until expiration. Uses standard library
        urllib so no external dependencies are required.
        """
        req_prefix = f"[ReqID: {request_id}] " if request_id else ""
        now = time.time()
        # Re-use token if valid for at least 60 more seconds
        if not force and self._token and self._token_expires_at > (now + 60):
            return self._token

        if not LAURAMAC_USERNAME or not LAURAMAC_PASSWORD:
            err_msg = "Lauramac API credentials (LAURAMAC_USERNAME / LAURAMAC_PASSWORD) are not configured in .env"
            log_api_ingestion("ERROR", "LAURAMAC_AUTH_ERROR", f"{req_prefix}{err_msg}", username=username, email=email)
            raise LauramacAuthError(err_msg)

        auth_url = f"{LAURAMAC_BASE_URL}/login/authenticate"
        headers = {
            "username": LAURAMAC_USERNAME,
            "Content-Type": "application/json"
        }
        body = json.dumps({
            "username": LAURAMAC_USERNAME,
            "password": LAURAMAC_PASSWORD
        }).encode("utf-8")

        req = urllib.request.Request(auth_url, data=body, headers=headers, method="POST")

        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                resp_bytes = resp.read()
                raw_text = resp_bytes.decode("utf-8", errors="replace")
                status_code = resp.status
        except urllib.error.HTTPError as e:
            raw_text = e.read().decode("utf-8", errors="replace")
            err_msg = raw_text[:300]
            try:
                err_json = json.loads(raw_text)
                err_msg = err_json.get("Message") or err_json.get("message") or err_msg
            except Exception:
                pass
            full_err = f"Lauramac authentication failed ({e.code}): {err_msg}"
            log_api_ingestion("ERROR", "LAURAMAC_AUTH_ERROR", f"{req_prefix}{full_err}", username=username, email=email)
            raise LauramacAuthError(full_err)
        except urllib.error.URLError as e:
            full_err = f"Failed to connect to Lauramac authentication service: {e.reason}"
            log_api_ingestion("ERROR", "LAURAMAC_AUTH_ERROR", f"{req_prefix}{full_err}", username=username, email=email)
            raise LauramacAuthError(full_err)
        except Exception as e:
            full_err = f"Failed to connect to Lauramac authentication service: {str(e)}"
            log_api_ingestion("ERROR", "LAURAMAC_AUTH_ERROR", f"{req_prefix}{full_err}", username=username, email=email)
            raise LauramacAuthError(full_err)

        if status_code != 200:
            full_err = f"Lauramac authentication failed ({status_code}): {raw_text[:300]}"
            log_api_ingestion("ERROR", "LAURAMAC_AUTH_ERROR", f"{req_prefix}{full_err}", username=username, email=email)
            raise LauramacAuthError(full_err)

        try:
            data = json.loads(raw_text)
        except Exception:
            full_err = "Invalid JSON returned by Lauramac authentication service."
            log_api_ingestion("ERROR", "LAURAMAC_AUTH_ERROR", f"{req_prefix}{full_err}", username=username, email=email)
            raise LauramacAuthError(full_err)

        token = data.get("Token")
        if not token:
            full_err = "Lauramac authentication succeeded but did not return a 'Token'."
            log_api_ingestion("ERROR", "LAURAMAC_AUTH_ERROR", f"{req_prefix}{full_err}", username=username, email=email)
            raise LauramacAuthError(full_err)

        self._token = token
        expiry_str = data.get("Token Expiry")
        parsed_expiry = None
        if expiry_str:
            for fmt in ("%m-%d-%Y %H:%M:%S", "%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%d %H:%M:%S"):
                try:
                    dt = datetime.strptime(expiry_str, fmt)
                    parsed_expiry = dt.replace(tzinfo=timezone.utc).timestamp()
                    break
                except Exception:
                    pass

        if parsed_expiry and parsed_expiry > now:
            self._token_expires_at = parsed_expiry
        else:
            self._token_expires_at = now + (25 * 60)

        log_api_ingestion(
            "INFO",
            "LAURAMAC_AUTH_SUCCESS",
            f"{req_prefix}Successfully authenticated with Lauramac API for user {LAURAMAC_USERNAME} (force={force}, expiry={expiry_str or 'default_25m'})",
            username=username,
            email=email,
        )
        return self._token

    def fetch_loan_truedata(
        self,
        loan_id: str,
        seller_name: str,
        username: str = "N/A",
        email: str = "N/A",
        request_id: str = "",
    ) -> Dict[str, Any]:
        """Fetch True Data for a specific Loan ID and Seller Name from Lauramac API."""
        clean_loan_id = str(loan_id or "").strip()
        clean_seller_name = str(seller_name or "").strip()
        req_prefix = f"[ReqID: {request_id}] " if request_id else ""

        if not clean_loan_id:
            raise LauramacAPIError("Loan ID is required.")
        if not clean_seller_name:
            raise LauramacAPIError("Seller Name is required.")

        token = self.authenticate(username=username, email=email, request_id=request_id)
        loan_url = f"{LAURAMAC_BASE_URL}/apis/loan/truedata"

        log_api_ingestion(
            "INFO",
            "LAURAMAC_FETCH_REQUEST",
            f"{req_prefix}Calling Lauramac GET {loan_url} | LoanId: {clean_loan_id} | Seller: {clean_seller_name}",
            username=username,
            email=email,
        )

        t0 = time.monotonic()

        def _make_call(bearer_token: str):
            headers = {
                "Authorization": f"Bearer {bearer_token}",
                "UserName": LAURAMAC_USERNAME,
                "LoanId": clean_loan_id,
                "SellerName": clean_seller_name
            }
            req = urllib.request.Request(loan_url, headers=headers, method="GET")
            with urllib.request.urlopen(req, timeout=20) as resp:
                resp_bytes = resp.read()
                return resp.status, resp_bytes.decode("utf-8", errors="replace")

        retried_auth = False
        try:
            status_code, raw_text = _make_call(token)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                retried_auth = True
                # Retry once with refreshed token
                try:
                    fresh_token = self.authenticate(
                        force=True, username=username, email=email, request_id=request_id
                    )
                    status_code, raw_text = _make_call(fresh_token)
                except Exception as retry_err:
                    elapsed_ms = int((time.monotonic() - t0) * 1000)
                    full_err = f"Lauramac authentication error on retry: {str(retry_err)}"
                    log_api_ingestion(
                        "ERROR",
                        "LAURAMAC_FETCH_ERROR",
                        f"{req_prefix}{full_err} | LoanId: {clean_loan_id} | Seller: {clean_seller_name} | ElapsedMs: {elapsed_ms}",
                        username=username,
                        email=email,
                    )
                    raise LauramacAPIError(full_err)
            else:
                elapsed_ms = int((time.monotonic() - t0) * 1000)
                raw_text = e.read().decode("utf-8", errors="replace")
                err_msg = raw_text[:300]
                try:
                    err_json = json.loads(raw_text)
                    err_msg = err_json.get("Message") or err_json.get("message") or err_msg
                except Exception:
                    pass
                full_err = f"Lauramac API request failed ({e.code}): {err_msg}"
                log_api_ingestion(
                    "ERROR",
                    "LAURAMAC_FETCH_ERROR",
                    f"{req_prefix}{full_err} | LoanId: {clean_loan_id} | Seller: {clean_seller_name} | ElapsedMs: {elapsed_ms}",
                    username=username,
                    email=email,
                )
                raise LauramacAPIError(full_err)
        except urllib.error.URLError as e:
            elapsed_ms = int((time.monotonic() - t0) * 1000)
            full_err = f"Network error communicating with Lauramac API: {e.reason}"
            log_api_ingestion(
                "ERROR",
                "LAURAMAC_FETCH_ERROR",
                f"{req_prefix}{full_err} | LoanId: {clean_loan_id} | Seller: {clean_seller_name} | ElapsedMs: {elapsed_ms}",
                username=username,
                email=email,
            )
            raise LauramacAPIError(full_err)
        except Exception as e:
            elapsed_ms = int((time.monotonic() - t0) * 1000)
            full_err = f"Network error communicating with Lauramac API: {str(e)}"
            log_api_ingestion(
                "ERROR",
                "LAURAMAC_FETCH_ERROR",
                f"{req_prefix}{full_err} | LoanId: {clean_loan_id} | Seller: {clean_seller_name} | ElapsedMs: {elapsed_ms}",
                username=username,
                email=email,
            )
            raise LauramacAPIError(full_err)

        elapsed_ms = int((time.monotonic() - t0) * 1000)

        if status_code != 200:
            full_err = f"Lauramac API request failed ({status_code}): {raw_text[:300]}"
            log_api_ingestion(
                "ERROR",
                "LAURAMAC_FETCH_ERROR",
                f"{req_prefix}{full_err} | LoanId: {clean_loan_id} | Seller: {clean_seller_name} | ElapsedMs: {elapsed_ms}",
                username=username,
                email=email,
            )
            raise LauramacAPIError(full_err)

        try:
            data = json.loads(raw_text)
        except Exception:
            full_err = "Invalid JSON response returned by Lauramac API."
            log_api_ingestion(
                "ERROR",
                "LAURAMAC_FETCH_ERROR",
                f"{req_prefix}{full_err} | LoanId: {clean_loan_id} | Seller: {clean_seller_name} | ElapsedMs: {elapsed_ms} | PayloadBytes: {len(raw_text)}",
                username=username,
                email=email,
            )
            raise LauramacAPIError(full_err)

        # Check for error payload like {"Error Code": ..., "Message": ...}
        if "Error Code" in data and not data.get("True Data"):
            err_msg = data.get("Message") or f"Error Code: {data.get('Error Code')}"
            full_err = f"Lauramac API reported error: {err_msg}"
            log_api_ingestion(
                "ERROR",
                "LAURAMAC_FETCH_ERROR",
                f"{req_prefix}{full_err} | LoanId: {clean_loan_id} | Seller: {clean_seller_name} | ElapsedMs: {elapsed_ms} | ResponseKeys: {list(data.keys())}",
                username=username,
                email=email,
            )
            raise LauramacAPIError(full_err)

        true_data = data.get("True Data")
        if not true_data or not isinstance(true_data, dict):
            full_err = (
                f"No 'True Data' object found in Lauramac response for Loan ID '{clean_loan_id}' and Seller '{clean_seller_name}'."
            )
            log_api_ingestion(
                "ERROR",
                "LAURAMAC_FETCH_ERROR",
                f"{req_prefix}{full_err} | ElapsedMs: {elapsed_ms} | ResponseKeys: {list(data.keys()) if isinstance(data, dict) else type(data).__name__}",
                username=username,
                email=email,
            )
            raise LauramacAPIError(full_err)

        if len(true_data) == 0:
            full_err = f"'True Data' object is empty for Loan ID '{clean_loan_id}' and Seller '{clean_seller_name}'."
            log_api_ingestion(
                "ERROR",
                "LAURAMAC_FETCH_ERROR",
                f"{req_prefix}{full_err} | ElapsedMs: {elapsed_ms}",
                username=username,
                email=email,
            )
            raise LauramacAPIError(full_err)

        total_fields = len(true_data)
        non_empty_fields = sum(1 for v in true_data.values() if v is not None and str(v).strip() != "")
        empty_fields = total_fields - non_empty_fields
        field_keys = list(true_data.keys())
        if total_fields <= 25:
            keys_summary = f"Keys: {field_keys}"
        else:
            keys_summary = f"SampleKeys(first10+last5): {field_keys[:10]} ... {field_keys[-5:]}"

        api_loan_id = data.get("Loan Id") or true_data.get("LoanID") or "N/A"
        log_api_ingestion(
            "INFO",
            "LAURAMAC_FETCH_SUCCESS",
            (
                f"{req_prefix}Lauramac HTTP {status_code} ({elapsed_ms}ms, auth_retry={retried_auth}, payload_bytes={len(raw_text)}) | "
                f"ReqLoanId: {clean_loan_id} | RespLoanId: {api_loan_id} | Seller: {clean_seller_name} | "
                f"TotalFields: {total_fields} (NonEmpty: {non_empty_fields}, Empty: {empty_fields}) | "
                f"TopLevelKeys: {list(data.keys())} | {keys_summary}"
            ),
            username=username,
            email=email,
        )
        return data


# Global singleton instance
lauramac_client = LauramacService()
