import io
import json
import os
import random
import re
import sys
import tempfile
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Dict, Any, Optional

from fastapi import APIRouter, UploadFile, File, Form, HTTPException, Depends, BackgroundTasks
from fastapi.responses import StreamingResponse, FileResponse
from pydantic import BaseModel
from sqlalchemy import text
import pandas as pd
import openpyxl

from app.auth import get_current_user_id
from app.database.connection import engine
from app.database.operations import (
    get_user_by_id,
    create_activity_log,
    create_activity_logs_batch,
)
from app.security import (
    is_super_admin,
    is_admin_pre_underwriter,
    is_admin_junior_underwriter,
    is_any_admin,
    check_package_access,
)
from app.logger import log_event, log_api_ingestion
from app.services.lauramac_service import (
    lauramac_client,
    LauramacAuthError,
    LauramacAPIError,
)
from lm_helper.validate_loan_files_combined_v3 import evaluate_rows, summarize, find_header_row, is_blank

router = APIRouter(
    prefix="/api/loans",
    tags=["Loans"]
)

def _is_deadlock(exc: Exception) -> bool:
    s = str(exc)
    return "1205" in s or "deadlock" in s.lower()

_has_ingestion_mode_column = None

def _check_has_ingestion_mode_col(conn) -> bool:
    global _has_ingestion_mode_column
    if _has_ingestion_mode_column is None:
        try:
            res = conn.execute(text("SELECT COL_LENGTH('loan_packages', 'ingestion_mode')")).scalar()
            _has_ingestion_mode_column = bool(res is not None)
        except Exception:
            _has_ingestion_mode_column = False
    return _has_ingestion_mode_column

def _retry_on_deadlock(fn, max_retries: int = 3):
    for attempt in range(max_retries):
        try:
            return fn()
        except Exception as exc:
            if attempt < max_retries - 1 and _is_deadlock(exc):
                time.sleep(0.1 * (2 ** attempt) + random.random() * 0.5)
                continue
            raise

# Paths for lm_helper and condition validation specs
LM_HELPER_DIR = Path(__file__).resolve().parent.parent.parent / "lm_helper"
if str(LM_HELPER_DIR) not in sys.path:
    sys.path.insert(0, str(LM_HELPER_DIR))

import condition_validation as cv
cv_pre = cv
cv_junior = cv

PRE_SPEC_PATH = LM_HELPER_DIR / "Condition_Validation_Pre_Underwriter.xlsx"
JUNIOR_SPEC_PATH = LM_HELPER_DIR / "Condition_Validation_Junior_Underwriter.xlsx"

PRE_UW_DIR = LM_HELPER_DIR
JUNIOR_UW_DIR = LM_HELPER_DIR

# Load rules directly on startup using unified role-based profiles
PRE_UW_RULES = None
if PRE_SPEC_PATH.exists():
    try:
        PRE_UW_RULES = cv.load_rules(PRE_SPEC_PATH, profile="preuw")
        log_event("INFO", "SPEC_LOADED", f"Pre-Underwriter spec loaded OK: {len(PRE_UW_RULES)} fields from {PRE_SPEC_PATH.name}")
    except Exception as e:
        log_event("ERROR", "SPEC_LOAD_FAILED", f"Pre-Underwriter spec failed to load: {e}")
else:
    log_event("ERROR", "SPEC_LOAD_FAILED", f"Pre-Underwriter spec not found: {PRE_SPEC_PATH}")

JUNIOR_UW_RULES = None
if JUNIOR_SPEC_PATH.exists():
    try:
        JUNIOR_UW_RULES = cv.load_rules(JUNIOR_SPEC_PATH, profile="jruw")
        log_event("INFO", "SPEC_LOADED", f"Junior-Underwriter spec loaded OK: {len(JUNIOR_UW_RULES)} fields from {JUNIOR_SPEC_PATH.name}")
    except Exception as e:
        log_event("ERROR", "SPEC_LOAD_FAILED", f"Junior-Underwriter spec failed to load: {e}")
else:
    log_event("ERROR", "SPEC_LOAD_FAILED", f"Junior-Underwriter spec not found: {JUNIOR_SPEC_PATH}")

CONDITION_RULES = PRE_UW_RULES

# Load data dictionary once at startup — same pattern as CONDITION_RULES above.
# Eliminates SELECT * FROM data_dictionary (~6,962 rows) on every /validate request.
# Call reload_dict_cache() after a dictionary upload to refresh without restarting.
_LOCAL_DICT_VERSION = None
DATA_DICT = None

def _format_utc_iso(dt_val):
    """Serialize a database datetime (stored in UTC) as an ISO-8601 string with 'Z' suffix."""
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

def _build_dict_df(rows):
    data_list = []
    for row in rows:
        r = dict(row)
        fn = (
            r.get("field_name") or r.get("Field Name") or r.get("fieldname")
            or r.get("data_field") or r.get("Data Field") or r.get("field") or ""
        )
        fl = (
            r.get("field_label") or r.get("Field Label") or r.get("fieldlabel")
            or r.get("data_label") or r.get("Data Label") or r.get("label") or ""
        )
        dt = (
            r.get("data_type") or r.get("Data Type") or r.get("datatype")
            or r.get("type") or ""
        )
        fe = (
            r.get("field_enumerations") or r.get("Field Enumerations") or r.get("fieldenumerations")
            or r.get("field_enumeration") or r.get("enumerations") or r.get("enum") or ""
        )
        data_list.append({
            "Field Name": str(fn) if fn is not None else "",
            "Field Label": str(fl) if fl is not None else "",
            "Data Type": str(dt) if dt is not None else "",
            "Field Enumerations": str(fe) if fe is not None else ""
        })
    df = pd.DataFrame(data_list)
    if df.empty:
        return pd.DataFrame(columns=["Field Name", "Field Label", "Data Type", "Field Enumerations"])
    # Filter out empty or whitespace-only labels
    df = df[df["Field Label"].astype(str).str.strip() != ""].copy()
    df["_key"] = df["Field Label"].astype(str).str.strip()
    df = df.drop_duplicates("_key")
    return df.set_index("_key")

def reload_dict_cache(version=None):
    global DATA_DICT, _LOCAL_DICT_VERSION
    if not engine:
        return
    try:
        from app.database.operations import get_data_dict_version
        v = version or get_data_dict_version()
        with engine.connect() as conn:
            table_exists = conn.execute(text(
                "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'data_dictionary'"
            )).scalar()
            if table_exists:
                rows = conn.execute(text(
                    "SELECT field_name, field_label, data_type, field_enumerations FROM dbo.data_dictionary"
                )).mappings().all()
                DATA_DICT = _build_dict_df(rows)
            else:
                DATA_DICT = _build_dict_df([])
        _LOCAL_DICT_VERSION = v
    except Exception as e:
        print(f"Warning: Failed to load data dictionary: {e}")

def ensure_dict_cache():
    global DATA_DICT, _LOCAL_DICT_VERSION
    try:
        from app.database.operations import get_data_dict_version
        db_version = get_data_dict_version()
        if _LOCAL_DICT_VERSION != db_version or DATA_DICT is None:
            reload_dict_cache(db_version)
    except Exception as e:
        print(f"Warning: Failed to check dict cache version: {e}")

try:
    ensure_dict_cache()
except Exception:
    pass


class LoanRecordInput(BaseModel):
    loan_id: Optional[str] = None
    data_field: Optional[str] = None
    data_label: Optional[str] = None
    true_data: Optional[str] = None
    dictionary_match_status: Optional[str] = None
    data_type_validation: Optional[str] = None
    data_type_remarks: Optional[str] = None
    numeric_format_flag: Optional[str] = None
    enum_validation: Optional[str] = None
    enum_remarks: Optional[str] = None
    macro_validation_result: Optional[str] = None
    result: Optional[str] = None
    condition_validation: Optional[str] = None
    condition_rule_type: Optional[str] = None
    condition_remarks: Optional[str] = None
    condition_text: Optional[str] = None
    condition_outcome: Optional[str] = None
    final_result: Optional[str] = None
    final_remarks: Optional[str] = None
    action: Optional[str] = None
    remark: Optional[str] = None
    raw_data: Optional[Dict[str, Any]] = None

class LoanSaveRequest(BaseModel):
    filename: str
    summary: Dict[str, Any]
    records: List[LoanRecordInput]
    loan_id: Optional[str] = None
    ingestion_mode: Optional[str] = None

class LoanApiFetchRequest(BaseModel):
    loan_id: str
    seller_name: str
    mode: Optional[str] = None

@router.post("/validate")
def validate_loan_file(
    file: UploadFile = File(...),
    mode: Optional[str] = Form(None),
    user_id: int = Depends(get_current_user_id)
):
    if not file.filename.endswith(('.xlsx', '.xls', '.xlsm')):
        raise HTTPException(status_code=400, detail="Only Excel files (.xlsx, .xls, .xlsm) are supported")

    try:
        contents = file.file.read()

        # Check user role and pick folder, code and xlsx based on that
        user_data = get_user_by_id(user_id) or {}
        raw_role = str(user_data.get("role") or "").strip()
        user_role_lower = raw_role.lower()
        username = user_data.get("username", "N/A")
        email = user_data.get("email", "N/A")

        req_mode = str(mode or "").strip().lower()
        is_super = is_super_admin(raw_role)
        is_admin = is_any_admin(raw_role) or ("admin" in user_role_lower)

        if (is_super or is_admin) and req_mode:
            if "junior" in req_mode:
                active_spec = JUNIOR_SPEC_PATH
                active_rules = JUNIOR_UW_RULES
                role_label = "Junior Underwriter"
                ingestion_mode = "junior-underwrite"
            else:
                active_spec = PRE_SPEC_PATH
                active_rules = PRE_UW_RULES
                role_label = "Pre Underwriter"
                ingestion_mode = "pre-underwrite"
        elif "junior" in user_role_lower:
            active_spec = JUNIOR_SPEC_PATH
            active_rules = JUNIOR_UW_RULES
            role_label = "Junior Underwriter"
            ingestion_mode = "junior-underwrite"
        else:
            active_spec = PRE_SPEC_PATH
            active_rules = PRE_UW_RULES
            role_label = "Pre Underwriter"
            ingestion_mode = "pre-underwrite"

        active_folder = LM_HELPER_DIR

        # In logs mark it when spec profile being used for ingestion
        ingestion_msg = f"[INGESTION] Active Spec: {active_spec.name} | Mode: {role_label} | File: {file.filename} | User: {username} (Role: {raw_role})"
        print(ingestion_msg)
        log_event("INFO", "INGESTION_FOLDER_ACTIVE", ingestion_msg, username=username, email=email)

        ensure_dict_cache()
        dictionary = DATA_DICT
        if dictionary is None or len(dictionary) == 0:
            raise HTTPException(
                status_code=400,
                detail="Data dictionary is empty in the database. Please upload a valid Data Dictionary Excel file in the Data Dictionary tab first before validating loan files."
            )

        # Load uploaded Excel
        workbook = openpyxl.load_workbook(io.BytesIO(contents), data_only=True)
        worksheet = workbook.active

        try:
            header_row = find_header_row(worksheet)
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))

        headers = {}
        excel_headers = []
        for cell in worksheet[header_row]:
            if cell.value is not None and str(cell.value).strip():
                h_name = str(cell.value).strip()
                headers.setdefault(h_name, cell.column)
                if h_name not in excel_headers:
                    excel_headers.append(h_name)

        for required in ("Data Field", "Data Label", "True Data"):
            if required not in headers:
                raise HTTPException(
                    status_code=400,
                    detail=f"Missing required column '{required}' in sheet '{worksheet.title}'. Found headers: {list(headers.keys())}"
                )

        name_col = headers["Data Field"]
        label_col = headers["Data Label"]
        value_col = headers["True Data"]
        loan_id_col = headers.get("Loan ID")
        first_data_row = header_row + 1

        raw_field_names = [worksheet.cell(row=r, column=name_col).value
                           for r in range(first_data_row, worksheet.max_row + 1)]
        raw_labels = [worksheet.cell(row=r, column=label_col).value
                      for r in range(first_data_row, worksheet.max_row + 1)]
        raw_values = [worksheet.cell(row=r, column=value_col).value
                      for r in range(first_data_row, worksheet.max_row + 1)]
        raw_loan_ids = ([worksheet.cell(row=r, column=loan_id_col).value
                         for r in range(first_data_row, worksheet.max_row + 1)]
                        if loan_id_col else [None] * len(raw_labels))

        # Capture all row values for all headers present in Excel
        raw_all_rows = []
        for r in range(first_data_row, worksheet.max_row + 1):
            row_dict = {}
            for h_name in excel_headers:
                c_idx = headers[h_name]
                c_val = worksheet.cell(row=r, column=c_idx).value
                row_dict[h_name] = str(c_val) if c_val is not None else ""
            raw_all_rows.append(row_dict)

        # Filter out completely blank rows
        field_names = []
        labels = []
        values = []
        loan_ids = []
        filtered_all_rows = []
        for i in range(len(raw_labels)):
            if not (is_blank(raw_field_names[i]) and is_blank(raw_labels[i]) and is_blank(raw_values[i])):
                field_names.append(raw_field_names[i])
                labels.append(raw_labels[i])
                values.append(raw_values[i])
                loan_ids.append(raw_loan_ids[i])
                filtered_all_rows.append(raw_all_rows[i])

        if not labels:
            raise HTTPException(status_code=400, detail="The Excel sheet does not contain any valid data rows.")

        # Run validation with the active underwriter rules
        results = evaluate_rows(
            field_names, labels, values, dictionary, loan_ids=loan_ids,
            condition_rules=active_rules,
        )
        stats = summarize(file.filename, results, labels, dictionary)
        if "Review Required" not in stats and "Overall Review Required" in stats:
            stats["Review Required"] = stats["Overall Review Required"]

        # Build response records list with all excel fields included
        response_records = []
        for idx, row_res in enumerate(results):
            raw_row = filtered_all_rows[idx]
            has_condition_text_outcome = len(row_res) >= 15
            cond_val = row_res[8] if len(row_res) > 8 else None
            cond_type = row_res[9] if len(row_res) > 9 else None
            cond_rem = row_res[10] if len(row_res) > 10 else None
            cond_text = row_res[11] if has_condition_text_outcome else None
            cond_outcome = row_res[12] if has_condition_text_outcome else None
            fin_res = row_res[13] if has_condition_text_outcome else (row_res[11] if len(row_res) > 11 else row_res[7])
            fin_rem = row_res[14] if has_condition_text_outcome else (row_res[12] if len(row_res) > 12 else "")

            # Ensure Condition Text and Condition Outcome are in raw_row as well
            if cond_text is not None:
                raw_row["Condition Text"] = cond_text
            if cond_outcome is not None:
                raw_row["Condition Outcome"] = cond_outcome

            rec = {
                "loan_id": str(loan_ids[idx]) if loan_ids[idx] is not None else None,
                "data_field": str(field_names[idx]) if field_names[idx] is not None else None,
                "data_label": str(labels[idx]) if labels[idx] is not None else None,
                "true_data": str(values[idx]) if values[idx] is not None else None,
                "dictionary_match_status": row_res[0],
                "data_type_validation": row_res[1],
                "data_type_remarks": row_res[2],
                "numeric_format_flag": row_res[3],
                "enum_validation": row_res[4],
                "enum_remarks": row_res[5],
                "macro_validation_result": row_res[6],
                "result": row_res[7],
                "condition_validation": cond_val,
                "condition_rule_type": cond_type,
                "condition_remarks": cond_rem,
                "condition_text": cond_text,
                "condition_outcome": cond_outcome,
                "final_result": fin_res,
                "final_remarks": fin_rem,
                "action": "",
                "remark": "",
                "raw_data": raw_row
            }
            # Merge raw_row keys into record if key not already in rec
            for k, v in raw_row.items():
                if k not in rec:
                    rec[k] = v
            response_records.append(rec)

        # Extract loan_id from row where Data Field value is 'Loan ID' (True Data value)
        extracted_loan_id = None
        for fn, val in zip(field_names, values):
            if fn and str(fn).strip().lower() in ("loan id", "loan_id", "loanid"):
                if val is not None and str(val).strip() != "":
                    extracted_loan_id = str(val).strip()
                    break

        if not extracted_loan_id:
            for lbl, val in zip(labels, values):
                if lbl and str(lbl).strip().lower() in ("loan id", "loan_id", "loanid"):
                    if val is not None and str(val).strip() != "":
                        extracted_loan_id = str(val).strip()
                        break

        if not extracted_loan_id and any(lid is not None for lid in loan_ids):
            for lid in loan_ids:
                if lid is not None and str(lid).strip() != "":
                    extracted_loan_id = str(lid).strip()
                    break

        return {
            "filename": file.filename,
            "loan_id": extracted_loan_id,
            "headers": excel_headers,
            "summary": stats,
            "records": response_records,
            "ingestion_folder": str(active_folder),
            "ingestion_mode": ingestion_mode,
            "active_spec": active_spec.name,
            "role_label": role_label
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/fetch-and-validate")
def fetch_and_validate_loan_api(
    body: LoanApiFetchRequest,
    user_id: int = Depends(get_current_user_id)
):
    loan_id_input = str(body.loan_id or "").strip()
    seller_name_input = str(body.seller_name or "").strip()

    if not loan_id_input:
        raise HTTPException(status_code=400, detail="Loan ID is required.")
    if not seller_name_input:
        raise HTTPException(status_code=400, detail="Seller Name is required.")

    # Check user role and pick folder, code and spec based on that
    user_data = get_user_by_id(user_id) or {}
    raw_role = str(user_data.get("role") or "").strip()
    user_role_lower = raw_role.lower()
    username = user_data.get("username", "N/A")
    email = user_data.get("email", "N/A")

    req_mode = (body.mode or "").strip().lower()
    is_super = is_super_admin(raw_role)
    is_admin = is_any_admin(raw_role) or ("admin" in user_role_lower)

    if (is_super or is_admin) and req_mode:
        if "junior" in req_mode:
            active_spec = JUNIOR_SPEC_PATH
            active_rules = JUNIOR_UW_RULES
            role_label = "Junior Underwriter"
            ingestion_mode = "junior-underwrite"
        else:
            active_spec = PRE_SPEC_PATH
            active_rules = PRE_UW_RULES
            role_label = "Pre Underwriter"
            ingestion_mode = "pre-underwrite"
    elif "junior" in user_role_lower:
        active_spec = JUNIOR_SPEC_PATH
        active_rules = JUNIOR_UW_RULES
        role_label = "Junior Underwriter"
        ingestion_mode = "junior-underwrite"
    else:
        active_spec = PRE_SPEC_PATH
        active_rules = PRE_UW_RULES
        role_label = "Pre Underwriter"
        ingestion_mode = "pre-underwrite"

    active_folder = LM_HELPER_DIR
    clean_seller = re.sub(r'[\\/*?:"<>|]', "", seller_name_input)
    clean_loan_id = re.sub(r'[\\/*?:"<>|]', "", loan_id_input)
    now_str = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    filename = f"Loan_{clean_loan_id}_{clean_seller}_{now_str}.json"

    request_id = uuid.uuid4().hex[:8]
    req_t0 = time.monotonic()

    ingestion_msg = (
        f"[ReqID: {request_id}] [API INGESTION] Active Spec: {active_spec.name} | "
        f"Mode: {role_label} ({ingestion_mode}) | LoanId: {clean_loan_id} | "
        f"Seller: {clean_seller} | User: {username} (Role: {raw_role})"
    )
    print(ingestion_msg)
    log_api_ingestion("INFO", "API_INGESTION_START", ingestion_msg, username=username, email=email, audit_db=True)

    ensure_dict_cache()
    dictionary = DATA_DICT
    if dictionary is None or len(dictionary) == 0:
        err_detail = "Data dictionary is empty in the database. Please upload a valid Data Dictionary Excel file in the Data Dictionary tab first."
        log_api_ingestion(
            "ERROR",
            "API_INGESTION_ERROR",
            f"[ReqID: {request_id}] {err_detail} | LoanId: {clean_loan_id} | Seller: {clean_seller}",
            username=username,
            email=email,
            audit_db=True,
        )
        raise HTTPException(
            status_code=400,
            detail=err_detail
        )

    # 1. Fetch from Lauramac
    try:
        api_response = lauramac_client.fetch_loan_truedata(
            loan_id_input,
            seller_name_input,
            username=username,
            email=email,
            request_id=request_id,
        )
    except (LauramacAuthError, LauramacAPIError) as lme:
        log_api_ingestion(
            "ERROR",
            "API_INGESTION_ERROR",
            f"[ReqID: {request_id}] Lauramac fetch failed for LoanId: {clean_loan_id}, Seller: {clean_seller} | Error: {str(lme)}",
            username=username,
            email=email,
            audit_db=True,
        )
        raise HTTPException(status_code=400, detail=str(lme))
    except Exception as ex:
        err_detail = f"Failed to communicate with Lauramac API: {str(ex)}"
        log_api_ingestion(
            "ERROR",
            "API_INGESTION_ERROR",
            f"[ReqID: {request_id}] {err_detail} | LoanId: {clean_loan_id}, Seller: {clean_seller}",
            username=username,
            email=email,
            audit_db=True,
        )
        raise HTTPException(status_code=502, detail=err_detail)

    true_data_obj = api_response.get("True Data", {})
    if not true_data_obj or not isinstance(true_data_obj, dict):
        err_detail = f"No 'True Data' object found in Lauramac response for Loan ID '{loan_id_input}' and Seller '{seller_name_input}'."
        log_api_ingestion(
            "ERROR",
            "API_INGESTION_ERROR",
            f"[ReqID: {request_id}] {err_detail}",
            username=username,
            email=email,
            audit_db=True,
        )
        raise HTTPException(
            status_code=400,
            detail=err_detail
        )

    extracted_loan_id = str(api_response.get("Loan Id") or true_data_obj.get("LoanID") or loan_id_input).strip()

    # Build mapping from Field Label -> Field Name
    label_to_field_name = {}
    if "Field Name" in dictionary.columns:
        for lbl, fn in zip(dictionary.index, dictionary["Field Name"]):
            if lbl and lbl not in label_to_field_name:
                label_to_field_name[str(lbl).strip()] = str(fn).strip()

    field_names = []
    labels = []
    values = []
    loan_ids = []
    raw_all_rows = []

    excel_headers = ["Data Field", "Data Label", "True Data", "Loan ID"]

    for label_key, val in true_data_obj.items():
        clean_label = str(label_key).strip()
        field_name = label_to_field_name.get(clean_label, clean_label)
        val_str = str(val) if val is not None else ""

        field_names.append(field_name)
        labels.append(clean_label)
        values.append(val)
        loan_ids.append(extracted_loan_id)

        raw_row = {
            "Data Field": field_name,
            "Data Label": clean_label,
            "True Data": val_str,
            "Loan ID": extracted_loan_id
        }
        raw_all_rows.append(raw_row)

    if not labels:
        err_detail = "The Lauramac True Data payload does not contain any valid fields."
        log_api_ingestion(
            "ERROR",
            "API_INGESTION_ERROR",
            f"[ReqID: {request_id}] {err_detail} | LoanId: {extracted_loan_id} | Seller: {clean_seller}",
            username=username,
            email=email,
            audit_db=True,
        )
        raise HTTPException(status_code=400, detail=err_detail)

    try:
        results = evaluate_rows(
            field_names, labels, values, dictionary, loan_ids=loan_ids,
            condition_rules=active_rules,
        )
        stats = summarize(filename, results, labels, dictionary)
        if "Review Required" not in stats and "Overall Review Required" in stats:
            stats["Review Required"] = stats["Overall Review Required"]

        response_records = []
        for idx, row_res in enumerate(results):
            raw_row = raw_all_rows[idx]
            has_condition_text_outcome = len(row_res) >= 15
            cond_val = row_res[8] if len(row_res) > 8 else None
            cond_type = row_res[9] if len(row_res) > 9 else None
            cond_rem = row_res[10] if len(row_res) > 10 else None
            cond_text = row_res[11] if has_condition_text_outcome else None
            cond_outcome = row_res[12] if has_condition_text_outcome else None
            fin_res = row_res[13] if has_condition_text_outcome else (row_res[11] if len(row_res) > 11 else row_res[7])
            fin_rem = row_res[14] if has_condition_text_outcome else (row_res[12] if len(row_res) > 12 else "")

            if cond_text is not None:
                raw_row["Condition Text"] = cond_text
            if cond_outcome is not None:
                raw_row["Condition Outcome"] = cond_outcome

            rec = {
                "loan_id": extracted_loan_id,
                "data_field": field_names[idx],
                "data_label": labels[idx],
                "true_data": str(values[idx]) if values[idx] is not None else None,
                "dictionary_match_status": row_res[0],
                "data_type_validation": row_res[1],
                "data_type_remarks": row_res[2],
                "numeric_format_flag": row_res[3],
                "enum_validation": row_res[4],
                "enum_remarks": row_res[5],
                "macro_validation_result": row_res[6],
                "result": row_res[7],
                "condition_validation": cond_val,
                "condition_rule_type": cond_type,
                "condition_remarks": cond_rem,
                "condition_text": cond_text,
                "condition_outcome": cond_outcome,
                "final_result": fin_res,
                "final_remarks": fin_rem,
                "action": "",
                "remark": "",
                "raw_data": raw_row
            }
            for k, v in raw_row.items():
                if k not in rec:
                    rec[k] = v
            response_records.append(rec)

        elapsed_ms = int((time.monotonic() - req_t0) * 1000)
        matched_count = sum(1 for r in response_records if str(r.get("dictionary_match_status") or "").lower() == "matched")
        unmatched_count = len(response_records) - matched_count
        log_api_ingestion(
            "INFO",
            "API_INGESTION_SUCCESS",
            (
                f"[ReqID: {request_id}] Successfully validated API loan {extracted_loan_id} | Seller: {clean_seller} | "
                f"Mode: {ingestion_mode} | TotalRecords: {len(response_records)} "
                f"(DictMatched: {matched_count}, Unmatched: {unmatched_count}) | "
                f"Summary: Valid={stats.get('Valid', 0)}, Invalid={stats.get('Invalid', 0)}, "
                f"Blank={stats.get('Blank', 0)}, ReviewRequired={stats.get('Review Required', 0)} | "
                f"ElapsedMs: {elapsed_ms}"
            ),
            username=username,
            email=email,
            audit_db=True,
        )

        return {
            "filename": filename,
            "loan_id": extracted_loan_id,
            "headers": excel_headers,
            "summary": stats,
            "records": response_records,
            "ingestion_folder": str(active_folder),
            "ingestion_mode": ingestion_mode,
            "active_spec": active_spec.name,
            "role_label": role_label
        }

    except Exception as e:
        log_api_ingestion(
            "ERROR",
            "API_INGESTION_ERROR",
            f"[ReqID: {request_id}] Validation failed for LoanId: {extracted_loan_id}, Seller: {clean_seller} | Error: {str(e)}",
            username=username,
            email=email,
            audit_db=True,
        )
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/save")
def save_loan_package(body: LoanSaveRequest, user_id: int = Depends(get_current_user_id)):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    try:
        # Determine loan_id for this package
        loan_id_val = body.loan_id
        if not loan_id_val:
            for r in body.records:
                df_clean = str(r.data_field or '').strip().lower()
                if df_clean in ("loan id", "loan_id", "loanid"):
                    if r.true_data is not None and str(r.true_data).strip() != "":
                        loan_id_val = str(r.true_data).strip()
                        break
        if not loan_id_val:
            for r in body.records:
                dl_clean = str(r.data_label or '').strip().lower()
                if dl_clean in ("loan id", "loan_id", "loanid"):
                    if r.true_data is not None and str(r.true_data).strip() != "":
                        loan_id_val = str(r.true_data).strip()
                        break
        if not loan_id_val:
            for r in body.records:
                if r.loan_id is not None and str(r.loan_id).strip() != "":
                    loan_id_val = str(r.loan_id).strip()
                    break

        # Determine ingestion mode label to store
        raw_ingestion_mode = str(body.ingestion_mode or "").strip().lower()
        if not raw_ingestion_mode:
            user_data = get_user_by_id(user_id) or {}
            raw_role = str(user_data.get("role") or "").strip().lower()
            stored_mode = "Junior Underwriter" if "junior" in raw_role else "Pre Underwriter"
        elif "junior" in raw_ingestion_mode:
            stored_mode = "Junior Underwriter"
        else:
            stored_mode = "Pre Underwriter"

        summary_dict = body.summary
        params = {
            "filename": body.filename,
            "loan_id": loan_id_val,
            "user_id": user_id,
            "total_fields": int(summary_dict.get("Total Fields", 0)),
            "matched": int(summary_dict.get("Matched", 0)),
            "unmatched": int(summary_dict.get("Unmatched", 0)),
            "type_pass": int(summary_dict.get("Type Pass", 0)),
            "type_fail": int(summary_dict.get("Type Fail", 0)),
            "blank_values": int(summary_dict.get("Blank Values", 0)),
            "total_enum": int(summary_dict.get("Total Enum", 0)),
            "enum_pass": int(summary_dict.get("Enum Pass", 0)),
            "enum_format_variance": int(summary_dict.get("Enum Format Variance", 0)),
            "enum_fail": int(summary_dict.get("Enum Fail", 0)),
            "enum_no_list": int(summary_dict.get("Enum No List", 0)),
            "numeric_format_flagged": int(summary_dict.get("Numeric Format Flagged", 0)),
            "total_macro": int(summary_dict.get("Total Macro", 0)),
            "macro_valid": int(summary_dict.get("Macro Valid", 0)),
            "macro_invalid": int(summary_dict.get("Macro Invalid", 0)),
            "final_valid": int(summary_dict.get("Final Valid", 0)),
            "final_invalid": int(summary_dict.get("Final Invalid", 0)),
            "final_blank": int(summary_dict.get("Final Blank", 0)),
            "review_required": int(summary_dict.get("Review Required", 0) or summary_dict.get("Overall Review Required", 0))
        }

        insert_record_sql = text("""
        INSERT INTO loan_package_records (
            package_id, loan_id, data_field, data_label, true_data,
            dictionary_match_status, data_type_validation, data_type_remarks,
            numeric_format_flag, enum_validation, enum_remarks,
            macro_validation_result, result,
            final_result, final_remarks,
            condition_validation, condition_rule_type, condition_remarks,
            action, remark, raw_data
        )
        VALUES (
            :package_id, :loan_id, :data_field, :data_label, :true_data,
            :dictionary_match_status, :data_type_validation, :data_type_remarks,
            :numeric_format_flag, :enum_validation, :enum_remarks,
            :macro_validation_result, :result,
            :final_result, :final_remarks,
            :condition_validation, :condition_rule_type, :condition_remarks,
            :action, :remark, :raw_data
        )
        """)

        # Pre-build all record params outside the transaction so the write lock
        # is held only for the actual INSERTs, not the CPU-bound dict/string work.
        all_record_params = []
        for r in body.records:
            raw_dict = dict(r.raw_data) if isinstance(r.raw_data, dict) else {}
            raw_dict["ingestion_mode"] = stored_mode
            if r.condition_text is not None and "Condition Text" not in raw_dict:
                raw_dict["Condition Text"] = r.condition_text
            if r.condition_outcome is not None and "Condition Outcome" not in raw_dict:
                raw_dict["Condition Outcome"] = r.condition_outcome
            raw_dict.pop("condition_text", None)
            raw_dict.pop("condition_outcome", None)
            all_record_params.append({
                "package_id": None,  # filled in after INSERT of package header
                "loan_id": str(r.loan_id) if r.loan_id is not None else None,
                "data_field": str(r.data_field) if r.data_field is not None else None,
                "data_label": str(r.data_label) if r.data_label is not None else None,
                "true_data": str(r.true_data) if r.true_data is not None else None,
                "dictionary_match_status": str(r.dictionary_match_status) if r.dictionary_match_status is not None else None,
                "data_type_validation": str(r.data_type_validation) if r.data_type_validation is not None else None,
                "data_type_remarks": str(r.data_type_remarks) if r.data_type_remarks is not None else None,
                "numeric_format_flag": str(r.numeric_format_flag) if r.numeric_format_flag is not None else None,
                "enum_validation": str(r.enum_validation) if r.enum_validation is not None else None,
                "enum_remarks": str(r.enum_remarks) if r.enum_remarks is not None else None,
                "macro_validation_result": str(r.macro_validation_result) if r.macro_validation_result is not None else None,
                "result": str(r.result) if r.result is not None else None,
                "final_result": str(r.final_result) if r.final_result is not None else (str(r.result) if r.result is not None else None),
                "final_remarks": str(r.final_remarks) if r.final_remarks is not None else None,
                "condition_validation": str(r.condition_validation) if r.condition_validation is not None else None,
                "condition_rule_type": str(r.condition_rule_type) if r.condition_rule_type is not None else None,
                "condition_remarks": str(r.condition_remarks) if r.condition_remarks is not None else None,
                "action": str(r.action) if r.action is not None else None,
                "remark": str(r.remark) if r.remark is not None else None,
                "raw_data": json.dumps(raw_dict) if raw_dict else None,
            })

        def _do_save():
            with engine.begin() as conn:
                has_mode_col = _check_has_ingestion_mode_col(conn)
                if has_mode_col:
                    insert_package_sql = text("""
                    INSERT INTO loan_packages (
                        filename, loan_id, user_id, uploaded_at, total_fields, matched, unmatched, type_pass, type_fail, blank_values,
                        total_enum, enum_pass, enum_format_variance, enum_fail, enum_no_list,
                        numeric_format_flagged, total_macro, macro_valid, macro_invalid,
                        final_valid, final_invalid, final_blank, review_required, ingestion_mode
                    )
                    OUTPUT INSERTED.id
                    VALUES (
                        :filename, :loan_id, :user_id, SYSUTCDATETIME(), :total_fields, :matched, :unmatched, :type_pass, :type_fail, :blank_values,
                        :total_enum, :enum_pass, :enum_format_variance, :enum_fail, :enum_no_list,
                        :numeric_format_flagged, :total_macro, :macro_valid, :macro_invalid,
                        :final_valid, :final_invalid, :final_blank, :review_required, :ingestion_mode
                    )
                    """)
                    pkg_params = {**params, "ingestion_mode": stored_mode}
                else:
                    insert_package_sql = text("""
                    INSERT INTO loan_packages (
                        filename, loan_id, user_id, uploaded_at, total_fields, matched, unmatched, type_pass, type_fail, blank_values,
                        total_enum, enum_pass, enum_format_variance, enum_fail, enum_no_list,
                        numeric_format_flagged, total_macro, macro_valid, macro_invalid,
                        final_valid, final_invalid, final_blank, review_required
                    )
                    OUTPUT INSERTED.id
                    VALUES (
                        :filename, :loan_id, :user_id, SYSUTCDATETIME(), :total_fields, :matched, :unmatched, :type_pass, :type_fail, :blank_values,
                        :total_enum, :enum_pass, :enum_format_variance, :enum_fail, :enum_no_list,
                        :numeric_format_flagged, :total_macro, :macro_valid, :macro_invalid,
                        :final_valid, :final_invalid, :final_blank, :review_required
                    )
                    """)
                    pkg_params = params

                pkg_id = conn.execute(insert_package_sql, pkg_params).scalar()

                # Bulk insert pre-built params in chunks (CPU work already done above)
                chunk_size = 1000
                for rp in all_record_params:
                    rp["package_id"] = pkg_id
                for i in range(0, len(all_record_params), chunk_size):
                    conn.execute(insert_record_sql, all_record_params[i:i + chunk_size])
                return pkg_id

        package_id = _retry_on_deadlock(_do_save)

        create_activity_log(
            action_type="INGESTED",
            module="Loan Package",
            user_id=user_id,
            entity_id=package_id,
            loan_id=loan_id_val,
            filename=body.filename,
            ingestion_mode=stored_mode,
            record_count=len(body.records),
        )

        # Build response from request body — avoids a full re-SELECT of all inserted rows
        saved_records = []
        for r in body.records:
            raw_data_dict = r.raw_data if isinstance(r.raw_data, dict) else {}
            cond_text_val = r.condition_text
            if cond_text_val is None:
                cond_text_val = raw_data_dict.get("Condition Text") or raw_data_dict.get("condition_text")

            cond_outcome_val = r.condition_outcome
            if cond_outcome_val is None:
                cond_outcome_val = raw_data_dict.get("Condition Outcome") or raw_data_dict.get("condition_outcome")

            rd = {
                "package_id": package_id,
                "loan_id": str(r.loan_id) if r.loan_id is not None else None,
                "data_field": str(r.data_field) if r.data_field is not None else None,
                "data_label": str(r.data_label) if r.data_label is not None else None,
                "true_data": str(r.true_data) if r.true_data is not None else None,
                "dictionary_match_status": str(r.dictionary_match_status) if r.dictionary_match_status is not None else None,
                "data_type_validation": str(r.data_type_validation) if r.data_type_validation is not None else None,
                "data_type_remarks": str(r.data_type_remarks) if r.data_type_remarks is not None else None,
                "numeric_format_flag": str(r.numeric_format_flag) if r.numeric_format_flag is not None else None,
                "enum_validation": str(r.enum_validation) if r.enum_validation is not None else None,
                "enum_remarks": str(r.enum_remarks) if r.enum_remarks is not None else None,
                "macro_validation_result": str(r.macro_validation_result) if r.macro_validation_result is not None else None,
                "result": str(r.result) if r.result is not None else None,
                "final_result": str(r.final_result) if r.final_result is not None else (str(r.result) if r.result is not None else None),
                "final_remarks": str(r.final_remarks) if r.final_remarks is not None else None,
                "condition_validation": str(r.condition_validation) if r.condition_validation is not None else None,
                "condition_rule_type": str(r.condition_rule_type) if r.condition_rule_type is not None else None,
                "condition_remarks": str(r.condition_remarks) if r.condition_remarks is not None else None,
                "condition_text": str(cond_text_val) if cond_text_val is not None else None,
                "condition_outcome": str(cond_outcome_val) if cond_outcome_val is not None else None,
                "action": str(r.action) if r.action is not None else None,
                "remark": str(r.remark) if r.remark is not None else None,
                "raw_data": r.raw_data,
            }
            if isinstance(r.raw_data, dict):
                for k, v in r.raw_data.items():
                    if k not in rd:
                        rd[k] = v
            saved_records.append(rd)

        return {"status": "success", "package_id": package_id, "ingestion_mode": stored_mode, "records": saved_records}

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

_AGG_RECORD_SELECT = """
    SELECT
        package_id,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(final_result))) = 'valid' THEN 1 ELSE 0 END) AS fr_valid,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(final_result))) = 'invalid' THEN 1 ELSE 0 END) AS fr_invalid,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(final_result))) = 'review required' THEN 1 ELSE 0 END) AS fr_review_required,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(action))) = 'corrected' THEN 1 ELSE 0 END) AS action_corrected,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(action))) = 'incorrect status' THEN 1 ELSE 0 END) AS action_incorrect_status,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(action))) = 'not applicable' THEN 1 ELSE 0 END) AS action_not_applicable,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(action))) = 'need review' THEN 1 ELSE 0 END) AS action_need_review,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(action))) = 'review completed' THEN 1 ELSE 0 END) AS action_review_completed,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(action))) = 'out of scope' THEN 1 ELSE 0 END) AS action_out_of_scope,
        SUM(CASE WHEN LOWER(LTRIM(RTRIM(action))) = 'others' THEN 1 ELSE 0 END) AS action_others,
        SUM(CASE
            WHEN LOWER(LTRIM(RTRIM(final_result))) IN ('invalid', 'review required')
             AND (action IS NULL OR LTRIM(RTRIM(action)) = '' OR LOWER(LTRIM(RTRIM(action))) IN ('select', '-- select --', 'none'))
            THEN 1 ELSE 0
        END) AS yet_to_take_action
    FROM loan_package_records WITH (NOLOCK)
"""

_PKG_FILTER_COLS = {
    "filename": "lp.filename",
    "loan_id": "lp.loan_id",
    "uploaded_by": "u.username",
    "ingestion_mode": "lp.ingestion_mode",
    "uploaded_at": "CONVERT(VARCHAR(19), lp.uploaded_at, 120)",
    "total_fields": "lp.total_fields",
    "final_valid": "lp.final_valid",
    "final_invalid": "lp.final_invalid",
}

_AGG_FILTER_COLS = {
    "review_required": "COALESCE(agg.fr_review_required, 0)",
    "yet_to_take_action": "COALESCE(agg.yet_to_take_action, 0)",
    "action_corrected": "COALESCE(agg.action_corrected, 0)",
    "action_incorrect_status": "COALESCE(agg.action_incorrect_status, 0)",
    "action_not_applicable": "COALESCE(agg.action_not_applicable, 0)",
    "action_need_review": "COALESCE(agg.action_need_review, 0)",
    "action_review_completed": "COALESCE(agg.action_review_completed, 0)",
    "action_out_of_scope": "COALESCE(agg.action_out_of_scope, 0)",
    "action_others": "COALESCE(agg.action_others, 0)",
}

_AGG_FINAL_COLS = {
    "final_valid": "COALESCE(agg.fr_valid, lp.final_valid)",
    "final_invalid": "COALESCE(agg.fr_invalid, lp.final_invalid)",
}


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
        params[p2] = v2
        lo, hi = (v1, v2) if v1 <= v2 else (v2, v1)
        params[p1], params[p2] = lo, hi
        return f"CAST({expr} AS FLOAT) BETWEEN :{p1} AND :{p2}"
    return None


def _mode_expr(has_mode_col: bool) -> str:
    if has_mode_col:
        return (
            "CASE WHEN LOWER(COALESCE(lp.ingestion_mode, '')) LIKE '%junior%' "
            "OR LOWER(COALESCE(u.role, '')) LIKE '%junior%' "
            "THEN 'Junior-UW' ELSE 'Pre-UW' END"
        )
    raw_mode_subquery = (
        "(SELECT TOP 1 CASE WHEN ISJSON(r.raw_data) = 1 "
        "THEN JSON_VALUE(r.raw_data, '$.ingestion_mode') ELSE NULL END "
        "FROM loan_package_records r WITH (NOLOCK) "
        "WHERE r.package_id = lp.id ORDER BY r.id ASC)"
    )
    return (
        f"CASE WHEN LOWER(COALESCE({raw_mode_subquery}, '')) LIKE '%junior%' "
        "OR LOWER(COALESCE(u.role, '')) LIKE '%junior%' "
        "THEN 'Junior-UW' ELSE 'Pre-UW' END"
    )


def _normalize_mode_filter_value(val: str) -> str:
    return "Junior-UW" if "junior" in val.lower() else "Pre-UW"


def _build_column_filter_clauses(
    parsed_filters: dict,
    col_map: dict,
    params: dict,
    has_mode_col: bool,
    pkg_only_keys: Optional[set] = None,
) -> tuple[List[str], List[str]]:
    clauses: List[str] = []
    pkg_clauses: List[str] = []
    for idx, (col_key, fval) in enumerate(parsed_filters.items()):
        expr = col_map.get(col_key)
        if not expr or fval is None:
            continue
        prefix = f"cf_{idx}"
        built = None
        if isinstance(fval, dict) and fval.get("type") == "number":
            built = _build_numeric_clause(expr, fval, prefix, params)
        elif isinstance(fval, list) and len(fval) > 0:
            clean_vals = [str(v).strip() for v in fval if v is not None and str(v).strip() != ""]
            if col_key == "ingestion_mode" and clean_vals:
                clean_vals = list(dict.fromkeys(_normalize_mode_filter_value(v) for v in clean_vals))
            if clean_vals:
                placeholders = []
                for vi, v in enumerate(clean_vals):
                    pname = f"{prefix}_{vi}"
                    params[pname] = v
                    placeholders.append(f":{pname}")
                built = f"LTRIM(RTRIM(CAST({expr} AS NVARCHAR(500)))) IN ({', '.join(placeholders)})"
        elif isinstance(fval, str) and fval.strip():
            pname = f"{prefix}_s"
            params[pname] = f"%{fval.strip()}%"
            built = f"CAST({expr} AS NVARCHAR(500)) LIKE :{pname}"
        if built:
            clauses.append(built)
            if pkg_only_keys and col_key in pkg_only_keys:
                pkg_clauses.append(built)
    return clauses, pkg_clauses


def _apply_agg_defaults(pkg: dict, agg: Optional[dict]) -> None:
    if agg:
        pkg["final_valid"] = agg["fr_valid"] if agg.get("fr_valid") is not None else pkg.get("final_valid")
        pkg["final_invalid"] = agg["fr_invalid"] if agg.get("fr_invalid") is not None else pkg.get("final_invalid")
        pkg["review_required"] = agg.get("fr_review_required") or 0
        pkg["action_corrected"] = agg.get("action_corrected") or 0
        pkg["action_incorrect_status"] = agg.get("action_incorrect_status") or 0
        pkg["action_not_applicable"] = agg.get("action_not_applicable") or 0
        pkg["action_need_review"] = agg.get("action_need_review") or 0
        pkg["action_review_completed"] = agg.get("action_review_completed") or 0
        pkg["action_out_of_scope"] = agg.get("action_out_of_scope") or 0
        pkg["action_others"] = agg.get("action_others") or 0
        pkg["yet_to_take_action"] = agg.get("yet_to_take_action") or 0
    else:
        pkg.setdefault("review_required", 0)
        pkg.setdefault("action_corrected", 0)
        pkg.setdefault("action_incorrect_status", 0)
        pkg.setdefault("action_not_applicable", 0)
        pkg.setdefault("action_need_review", 0)
        pkg.setdefault("action_review_completed", 0)
        pkg.setdefault("action_out_of_scope", 0)
        pkg.setdefault("action_others", 0)
        pkg.setdefault("yet_to_take_action", 0)


def _build_role_and_base_clauses(
    user_id: int,
    role: str,
    has_mode_col: bool,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    search: Optional[str] = None,
) -> tuple[List[str], Dict[str, Any]]:
    """Build role, date-range, and global-search WHERE clauses for loan_packages queries."""
    base_clauses: List[str] = []
    params: Dict[str, Any] = {}

    if is_super_admin(role):
        pass
    elif is_admin_pre_underwriter(role):
        base_clauses.append("(lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('pre underwriter', 'pre underwrite'))")
        params["user_id"] = user_id
    elif is_admin_junior_underwriter(role):
        base_clauses.append("(lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('junior underwriter', 'junior underwrite'))")
        params["user_id"] = user_id
    else:
        base_clauses.append("lp.user_id = :user_id")
        params["user_id"] = user_id

    from_dt = _parse_utc_param(from_date)
    if from_dt is not None:
        base_clauses.append("lp.uploaded_at >= :from_dt")
        params["from_dt"] = from_dt

    to_dt = _parse_utc_param(to_date)
    if to_dt is not None:
        base_clauses.append("lp.uploaded_at <= :to_dt")
        params["to_dt"] = to_dt

    if search and search.strip():
        params["search"] = f"%{search.strip()}%"
        search_fields = [
            "lp.filename LIKE :search",
            "lp.loan_id LIKE :search",
            "u.username LIKE :search",
            "u.email LIKE :search",
            f"{_mode_expr(has_mode_col)} LIKE :search",
        ]
        if has_mode_col:
            search_fields.append("lp.ingestion_mode LIKE :search")
        base_clauses.append("(" + " OR ".join(search_fields) + ")")

    return base_clauses, params


def _prepare_package_query_clauses(
    user_id: int,
    role: str,
    has_mode_col: bool,
    search: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = None,
    filters: Optional[str] = None,
):
    # Base role / date / search WHERE clauses (only touch loan_packages + users)
    base_clauses, params = _build_role_and_base_clauses(
        user_id=user_id,
        role=role,
        has_mode_col=has_mode_col,
        from_date=from_date,
        to_date=to_date,
        search=search,
    )

    parsed_filters: Dict[str, Any] = {}
    if filters:
        try:
            raw_f = json.loads(filters)
            if isinstance(raw_f, dict):
                parsed_filters = raw_f
        except Exception:
            parsed_filters = {}

    needs_agg_for_query = any(k in _AGG_FILTER_COLS for k in parsed_filters.keys()) or (
        sort_by in _AGG_FILTER_COLS
    )

    pkg_filter_cols = {**_PKG_FILTER_COLS, "ingestion_mode": _mode_expr(has_mode_col)}
    sort_direction = "ASC" if (sort_dir or "").lower() == "asc" else "DESC"
    if needs_agg_for_query:
        all_col_map = {**pkg_filter_cols, **_AGG_FILTER_COLS, **_AGG_FINAL_COLS}
    else:
        all_col_map = pkg_filter_cols

    pkg_only_keys = set(pkg_filter_cols.keys()) - set(_AGG_FINAL_COLS.keys())
    filter_clauses, pkg_only_filter_clauses = _build_column_filter_clauses(
        parsed_filters, all_col_map, params, has_mode_col, pkg_only_keys=pkg_only_keys
    )
    all_clauses = base_clauses + filter_clauses
    where_sql = (" WHERE " + " AND ".join(all_clauses)) if all_clauses else ""
    pkg_only_where_sql = (
        " WHERE " + " AND ".join(base_clauses + pkg_only_filter_clauses)
        if (base_clauses or pkg_only_filter_clauses)
        else ""
    )

    order_expr = all_col_map.get(sort_by) if sort_by else None
    if sort_by == "uploaded_at" or not order_expr:
        order_sql = f"ORDER BY lp.uploaded_at {sort_direction if order_expr else 'DESC'}, lp.id DESC"
    else:
        order_sql = f"ORDER BY {order_expr} {sort_direction}, lp.uploaded_at DESC"

    return base_clauses, params, needs_agg_for_query, where_sql, pkg_only_where_sql, order_sql


def _query_saved_packages(
    conn,
    user_id: int,
    role: str,
    has_mode_col: bool,
    page: Optional[int] = None,
    limit: Optional[int] = None,
    search: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = None,
    filters: Optional[str] = None,
):
    base_clauses, params, needs_agg_for_query, where_sql, pkg_only_where_sql, order_sql = (
        _prepare_package_query_clauses(
            user_id=user_id,
            role=role,
            has_mode_col=has_mode_col,
            search=search,
            from_date=from_date,
            to_date=to_date,
            sort_by=sort_by,
            sort_dir=sort_dir,
            filters=filters,
        )
    )

    is_paginated = page is not None and limit is not None and limit > 0
    safe_page = max(1, page) if page is not None else 1
    safe_limit = min(max(1, limit), 500) if limit is not None else 50

    if is_paginated and not needs_agg_for_query:
        # Fast path: single query with COUNT(*) OVER() + OFFSET/FETCH, then aggregate records ONLY for the page's IDs.
        offset = (safe_page - 1) * safe_limit
        page_params = {**params, "offset": offset, "limit": safe_limit}
        rows = conn.execute(
            text(f"""
                SELECT
                    lp.*,
                    u.username AS uploaded_by,
                    u.email AS uploaded_email,
                    u.role AS uploader_role,
                    COUNT(*) OVER() AS _total_count
                FROM loan_packages lp
                LEFT JOIN users u ON lp.user_id = u.id
                {where_sql}
                {order_sql}
                OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY
            """),
            page_params,
        ).mappings().all()

        if rows:
            total = int(rows[0]["_total_count"] or 0)
        elif offset > 0:
            total = conn.execute(
                text(f"SELECT COUNT(*) FROM loan_packages lp LEFT JOIN users u ON lp.user_id = u.id {where_sql}"),
                params,
            ).scalar() or 0
        else:
            total = 0

        packages = []
        for row in rows:
            p = dict(row)
            p.pop("_total_count", None)
            if p.get("uploaded_at"):
                p["uploaded_at"] = _format_utc_iso(p["uploaded_at"])
            packages.append(p)

        if packages:
            page_id_list = ",".join(str(int(p["id"])) for p in packages)
            agg_rows = conn.execute(
                text(f"{_AGG_RECORD_SELECT} WHERE package_id IN ({page_id_list}) GROUP BY package_id")
            ).mappings().all()
            agg_map = {r["package_id"]: dict(r) for r in agg_rows}
            for p in packages:
                _apply_agg_defaults(p, agg_map.get(p["id"]))
    else:
        # Single-pass aggregation path (used for unpaginated export or when sorting/filtering by record-level counts)
        agg_subquery = f"""
            {_AGG_RECORD_SELECT}
            WHERE package_id IN (
                SELECT lp.id
                FROM loan_packages lp
                LEFT JOIN users u ON lp.user_id = u.id
                {pkg_only_where_sql}
            )
            GROUP BY package_id
        """
        select_cols = """
            lp.*,
            u.username AS uploaded_by,
            u.email AS uploaded_email,
            u.role AS uploader_role,
            COALESCE(agg.fr_valid, lp.final_valid) AS final_valid,
            COALESCE(agg.fr_invalid, lp.final_invalid) AS final_invalid,
            COALESCE(agg.fr_review_required, 0) AS review_required,
            COALESCE(agg.action_corrected, 0) AS action_corrected,
            COALESCE(agg.action_incorrect_status, 0) AS action_incorrect_status,
            COALESCE(agg.action_not_applicable, 0) AS action_not_applicable,
            COALESCE(agg.action_need_review, 0) AS action_need_review,
            COALESCE(agg.action_review_completed, 0) AS action_review_completed,
            COALESCE(agg.action_out_of_scope, 0) AS action_out_of_scope,
            COALESCE(agg.action_others, 0) AS action_others,
            COALESCE(agg.yet_to_take_action, 0) AS yet_to_take_action
        """
        from_join = f"""
            FROM loan_packages lp
            LEFT JOIN users u ON lp.user_id = u.id
            LEFT JOIN ({agg_subquery}) agg ON lp.id = agg.package_id
        """

        if is_paginated:
            offset = (safe_page - 1) * safe_limit
            page_params = {**params, "offset": offset, "limit": safe_limit}
            rows = conn.execute(
                text(f"""
                    SELECT {select_cols}, COUNT(*) OVER() AS _total_count
                    {from_join}
                    {where_sql}
                    {order_sql}
                    OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY
                """),
                page_params,
            ).mappings().all()

            if rows:
                total = int(rows[0]["_total_count"] or 0)
            elif offset > 0:
                total = conn.execute(
                    text(f"SELECT COUNT(*) {from_join} {where_sql}"),
                    params,
                ).scalar() or 0
            else:
                total = 0
        else:
            rows = conn.execute(
                text(f"SELECT {select_cols} {from_join} {where_sql} {order_sql}"),
                params,
            ).mappings().all()
            total = len(rows)

        packages = []
        for row in rows:
            p = dict(row)
            p.pop("_total_count", None)
            if p.get("uploaded_at"):
                p["uploaded_at"] = _format_utc_iso(p["uploaded_at"])
            packages.append(p)

    if not has_mode_col and packages:
        pkg_ids = [p["id"] for p in packages if not p.get("ingestion_mode")]
        if pkg_ids:
            id_list = ",".join(str(int(pid)) for pid in pkg_ids)
            sample_rows = conn.execute(
                text(f"""
                    SELECT package_id, raw_data
                    FROM loan_package_records WITH (NOLOCK)
                    WHERE id IN (
                        SELECT MIN(id)
                        FROM loan_package_records WITH (NOLOCK)
                        WHERE package_id IN ({id_list})
                        GROUP BY package_id
                    )
                """)
            ).fetchall()
            mode_map = {}
            for r_pkg_id, r_raw in sample_rows:
                if r_raw:
                    try:
                        rd = json.loads(r_raw)
                        if isinstance(rd, dict) and rd.get("ingestion_mode"):
                            mode_map[r_pkg_id] = rd.get("ingestion_mode")
                    except Exception:
                        pass
            for p in packages:
                if not p.get("ingestion_mode") and p["id"] in mode_map:
                    p["ingestion_mode"] = mode_map[p["id"]]

    return packages, total, is_paginated, safe_page, safe_limit, base_clauses


@router.get("/")
def get_saved_packages(
    user_id: int = Depends(get_current_user_id),
    page: Optional[int] = None,
    limit: Optional[int] = None,
    search: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = None,
    filters: Optional[str] = None,
    include_filter_options: bool = False,
):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    try:
        with engine.connect() as conn:
            user_row = conn.execute(
                text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
            ).fetchone()
            if not user_row:
                raise HTTPException(status_code=404, detail="User not found")
            role = user_row[0]
            has_mode_col = _check_has_ingestion_mode_col(conn)

            packages, total, is_paginated, safe_page, safe_limit, base_clauses = _query_saved_packages(
                conn=conn,
                user_id=user_id,
                role=role,
                has_mode_col=has_mode_col,
                page=page,
                limit=limit,
                search=search,
                from_date=from_date,
                to_date=to_date,
                sort_by=sort_by,
                sort_dir=sort_dir,
                filters=filters,
            )

            resp: Dict[str, Any] = {
                "status": "success",
                "packages": packages,
                "total": total,
            }
            if is_paginated:
                resp["page"] = safe_page
                resp["limit"] = safe_limit

            if include_filter_options:
                role_only_clauses = base_clauses[:1] if (not is_super_admin(role)) else []
                role_where = (" WHERE " + " AND ".join(role_only_clauses)) if role_only_clauses else ""
                role_params = {"user_id": user_id} if role_only_clauses else {}
                uploaders = conn.execute(
                    text(f"""
                        SELECT DISTINCT TOP 200 u.username
                        FROM loan_packages lp
                        LEFT JOIN users u ON lp.user_id = u.id
                        {role_where}
                        {"AND" if role_where else "WHERE"} u.username IS NOT NULL AND LTRIM(RTRIM(u.username)) <> ''
                        ORDER BY u.username
                    """),
                    role_params,
                ).scalars().all()
                filenames = conn.execute(
                    text(f"""
                        SELECT DISTINCT TOP 200 lp.filename
                        FROM loan_packages lp
                        LEFT JOIN users u ON lp.user_id = u.id
                        {role_where}
                        {"AND" if role_where else "WHERE"} lp.filename IS NOT NULL AND LTRIM(RTRIM(lp.filename)) <> ''
                        ORDER BY lp.filename
                    """),
                    role_params,
                ).scalars().all()
                loan_ids = conn.execute(
                    text(f"""
                        SELECT DISTINCT TOP 200 lp.loan_id
                        FROM loan_packages lp
                        LEFT JOIN users u ON lp.user_id = u.id
                        {role_where}
                        {"AND" if role_where else "WHERE"} lp.loan_id IS NOT NULL AND LTRIM(RTRIM(lp.loan_id)) <> ''
                        ORDER BY lp.loan_id
                    """),
                    role_params,
                ).scalars().all()
                filter_opts: Dict[str, Any] = {
                    "filename": list(filenames),
                    "loan_id": list(loan_ids),
                    "uploaded_by": list(uploaders),
                    "ingestion_mode": ["Pre-UW", "Junior-UW"],
                }
                resp["filter_options"] = filter_opts

        return resp
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/filter-options")
def get_package_filter_options(
    column: str,
    search: Optional[str] = None,
    global_search: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    filters: Optional[str] = None,
    limit: int = 200,
    user_id: int = Depends(get_current_user_id),
):
    """Return distinct filter option values for a dashboard column, optionally filtered by modal search."""
    if column == "ingestion_mode":
        static_options = ["Pre-UW", "Junior-UW"]
        if search and search.strip():
            q = search.strip().lower()
            static_options = [opt for opt in static_options if q in opt.lower()]
        return {"status": "success", "column": column, "options": static_options}

    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    safe_limit = min(max(1, limit), 200)

    try:
        with engine.connect() as conn:
            user_row = conn.execute(
                text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
            ).fetchone()
            if not user_row:
                raise HTTPException(status_code=404, detail="User not found")
            role = user_row[0]
            has_mode_col = _check_has_ingestion_mode_col(conn)

            pkg_filter_cols = {**_PKG_FILTER_COLS, "ingestion_mode": _mode_expr(has_mode_col)}
            all_col_map = {**pkg_filter_cols, **_AGG_FILTER_COLS, **_AGG_FINAL_COLS}
            target_expr = all_col_map.get(column)
            if not target_expr:
                return {"status": "success", "column": column, "options": []}

            base_clauses, params = _build_role_and_base_clauses(
                user_id=user_id,
                role=role,
                has_mode_col=has_mode_col,
                from_date=from_date,
                to_date=to_date,
                search=global_search,
            )

            parsed_filters: Dict[str, Any] = {}
            if filters:
                try:
                    raw_f = json.loads(filters)
                    if isinstance(raw_f, dict):
                        parsed_filters = {k: v for k, v in raw_f.items() if k != column}
                except Exception:
                    parsed_filters = {}

            needs_agg = (column in _AGG_FILTER_COLS or column in _AGG_FINAL_COLS) or any(
                k in _AGG_FILTER_COLS for k in parsed_filters.keys()
            )
            pkg_only_keys = set(pkg_filter_cols.keys()) - set(_AGG_FINAL_COLS.keys())
            filter_clauses, pkg_only_filter_clauses = _build_column_filter_clauses(
                parsed_filters, all_col_map, params, has_mode_col, pkg_only_keys=pkg_only_keys
            )

            all_clauses = list(base_clauses) + list(filter_clauses)
            all_clauses.append(
                f"{target_expr} IS NOT NULL AND LTRIM(RTRIM(CAST({target_expr} AS NVARCHAR(500)))) <> ''"
            )

            if search and search.strip():
                params["col_search"] = f"%{search.strip()}%"
                all_clauses.append(f"CAST({target_expr} AS NVARCHAR(500)) LIKE :col_search")

            where_sql = " WHERE " + " AND ".join(all_clauses)

            if needs_agg:
                pkg_only_where_sql = (
                    " WHERE " + " AND ".join(base_clauses + pkg_only_filter_clauses)
                    if (base_clauses or pkg_only_filter_clauses)
                    else ""
                )
                agg_subquery = f"""
                    {_AGG_RECORD_SELECT}
                    WHERE package_id IN (
                        SELECT lp.id
                        FROM loan_packages lp
                        LEFT JOIN users u ON lp.user_id = u.id
                        {pkg_only_where_sql}
                    )
                    GROUP BY package_id
                """
                from_sql = f"""
                    FROM loan_packages lp
                    LEFT JOIN users u ON lp.user_id = u.id
                    LEFT JOIN ({agg_subquery}) agg ON lp.id = agg.package_id
                """
            else:
                from_sql = """
                    FROM loan_packages lp
                    LEFT JOIN users u ON lp.user_id = u.id
                """

            order_dir = "DESC" if column == "uploaded_at" else "ASC"

            rows = conn.execute(
                text(f"""
                    SELECT DISTINCT TOP {safe_limit} {target_expr} AS opt_val
                    {from_sql}
                    {where_sql}
                    ORDER BY opt_val {order_dir}
                """),
                params,
            ).scalars().all()

            return {
                "status": "success",
                "column": column,
                "options": [str(v) for v in rows if v is not None],
            }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/all-ids")
def get_all_package_ids(
    user_id: int = Depends(get_current_user_id),
    search: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = None,
    filters: Optional[str] = None,
):
    """Return authorized package IDs and row counts matching active filters and sort order."""
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    try:
        with engine.connect() as conn:
            user_row = conn.execute(
                text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
            ).fetchone()
            if not user_row:
                raise HTTPException(status_code=404, detail="User not found")
            role = user_row[0]
            has_mode_col = _check_has_ingestion_mode_col(conn)

            _, params, needs_agg_for_query, where_sql, pkg_only_where_sql, order_sql = (
                _prepare_package_query_clauses(
                    user_id=user_id,
                    role=role,
                    has_mode_col=has_mode_col,
                    search=search,
                    from_date=from_date,
                    to_date=to_date,
                    sort_by=sort_by,
                    sort_dir=sort_dir,
                    filters=filters,
                )
            )

            if needs_agg_for_query:
                agg_subquery = f"""
                    {_AGG_RECORD_SELECT}
                    WHERE package_id IN (
                        SELECT lp.id
                        FROM loan_packages lp WITH (NOLOCK)
                        LEFT JOIN users u ON lp.user_id = u.id
                        {pkg_only_where_sql}
                    )
                    GROUP BY package_id
                """
                rows = conn.execute(
                    text(f"""
                        SELECT lp.id, lp.total_fields
                        FROM loan_packages lp WITH (NOLOCK)
                        LEFT JOIN users u ON lp.user_id = u.id
                        LEFT JOIN ({agg_subquery}) agg ON lp.id = agg.package_id
                        {where_sql}
                        {order_sql}
                    """),
                    params,
                ).fetchall()
            else:
                rows = conn.execute(
                    text(f"""
                        SELECT lp.id, lp.total_fields
                        FROM loan_packages lp WITH (NOLOCK)
                        LEFT JOIN users u ON lp.user_id = u.id
                        {where_sql}
                        {order_sql}
                    """),
                    params,
                ).fetchall()

        packages = [{"id": r[0], "total_fields": int(r[1] or 0)} for r in rows]
        return {
            "status": "success",
            "packages": packages,
            "total": len(packages),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/export-packages")
def export_saved_packages_excel(
    user_id: int = Depends(get_current_user_id),
    search: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = None,
    filters: Optional[str] = None,
):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    try:
        with engine.connect() as conn:
            user_row = conn.execute(
                text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
            ).fetchone()
            if not user_row:
                raise HTTPException(status_code=404, detail="User not found")
            role = user_row[0]
            has_mode_col = _check_has_ingestion_mode_col(conn)

            packages, _, _, _, _, _ = _query_saved_packages(
                conn=conn,
                user_id=user_id,
                role=role,
                has_mode_col=has_mode_col,
                page=None,
                limit=None,
                search=search,
                from_date=from_date,
                to_date=to_date,
                sort_by=sort_by,
                sort_dir=sort_dir,
                filters=filters,
            )

        if not packages:
            raise HTTPException(status_code=404, detail="No package data to export for the selected filter")

        wb = openpyxl.Workbook(write_only=True)
        ws = wb.create_sheet(title="Loan Packages")

        headers = [
            "S.No", "File Name", "Loan ID", "Uploaded By", "Ingestion Mode", "Date Uploaded",
            "Total Fields", "Final Valid", "Final Invalid", "Review Required", "Yet to Take Action",
            "Corrected", "Incorrect Status", "Not Applicable", "Need Review", "Review Completed",
            "Out of Scope", "Others",
        ]
        ws.append(headers)

        total_pkgs = len(packages)
        is_date_asc = (sort_by == "uploaded_at" and (sort_dir or "").lower() == "asc")
        for idx, pkg in enumerate(packages):
            sno = (idx + 1) if is_date_asc else (total_pkgs - idx)
            ws.append([
                sno,
                pkg.get("filename") or "",
                pkg.get("loan_id") or "",
                pkg.get("uploaded_by") or "System",
                pkg.get("ingestion_mode") or "",
                pkg.get("uploaded_at") or "",
                pkg.get("total_fields") or 0,
                pkg.get("final_valid") or 0,
                pkg.get("final_invalid") or 0,
                pkg.get("review_required") or 0,
                pkg.get("yet_to_take_action") or 0,
                pkg.get("action_corrected") or 0,
                pkg.get("action_incorrect_status") or 0,
                pkg.get("action_not_applicable") or 0,
                pkg.get("action_need_review") or 0,
                pkg.get("action_review_completed") or 0,
                pkg.get("action_out_of_scope") or 0,
                pkg.get("action_others") or 0,
            ])

        output = io.BytesIO()
        wb.save(output)
        content_bytes = output.getvalue()
        output.seek(0)

        date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        download_filename = f"Loan_Packages_{date_str}.xlsx"

        return StreamingResponse(
            output,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Content-Disposition": f'attachment; filename="{download_filename}"',
                "Content-Length": str(len(content_bytes)),
                "Access-Control-Expose-Headers": "Content-Disposition, Content-Length",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Packages export failed: {str(e)}")

class BulkExportRequest(BaseModel):
    package_ids: List[int]

def _cleanup_temp_file(path: str) -> None:
    try:
        if path and os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


def _chunked_ids(ids: List[int], chunk_size: int = 250):
    for i in range(0, len(ids), chunk_size):
        yield ids[i:i + chunk_size]


@router.post("/bulk-export")
def bulk_export_packages(
    req: BulkExportRequest,
    background_tasks: BackgroundTasks,
    user_id: int = Depends(get_current_user_id)
):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    if not req.package_ids:
        raise HTTPException(status_code=400, detail="Please select at least one package to export.")

    clean_ids = list(dict.fromkeys(int(pid) for pid in req.package_ids if pid is not None))
    if not clean_ids:
        raise HTTPException(status_code=400, detail="Invalid package IDs provided.")

    tmp_path = None
    try:
        with engine.connect() as conn:
            user_row = conn.execute(
                text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
            ).fetchone()
            if not user_row:
                raise HTTPException(status_code=404, detail="User not found")
            role = user_row[0]

            role_clause = ""
            params: Dict[str, Any] = {}
            if is_super_admin(role):
                pass
            elif is_admin_pre_underwriter(role):
                role_clause = " AND (lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('pre underwriter', 'pre underwrite'))"
                params["user_id"] = user_id
            elif is_admin_junior_underwriter(role):
                role_clause = " AND (lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('junior underwriter', 'junior underwrite'))"
                params["user_id"] = user_id
            else:
                role_clause = " AND lp.user_id = :user_id"
                params["user_id"] = user_id

            packages_rows = []
            for id_chunk in _chunked_ids(clean_ids, 500):
                id_clause = ",".join(str(pid) for pid in id_chunk)
                chunk_pkgs = conn.execute(text(f"""
                    SELECT lp.id, lp.filename, lp.loan_id, lp.user_id,
                           u.username AS uploaded_by, u.email AS uploaded_email, u.role AS uploader_role
                    FROM loan_packages lp
                    LEFT JOIN users u ON lp.user_id = u.id
                    WHERE lp.id IN ({id_clause}){role_clause}
                """), params).mappings().all()
                packages_rows.extend(chunk_pkgs)

            if not packages_rows:
                raise HTTPException(status_code=404, detail="No authorized packages found for export.")

            # Preserve global lp.id DESC ordering across chunks
            packages_rows.sort(key=lambda p: p["id"], reverse=True)
            sorted_pkg_ids = [p["id"] for p in packages_rows]

            # Pre-compute package metadata and fallback loan_id once per package
            loan_id_re_1 = re.compile(r"(?:loan\s*id|loanid)[^\d]*(\d+)", re.I)
            loan_id_re_2 = re.compile(r"\b(\d{7,12})\b")
            packages_dict: Dict[int, Dict[str, Any]] = {}
            for p in packages_rows:
                pkg_d = dict(p)
                pkg_filename = pkg_d.get("filename") or "Unknown"
                eff_loan_id = pkg_d.get("loan_id") or ""
                if not eff_loan_id and pkg_filename:
                    m = loan_id_re_1.search(pkg_filename) or loan_id_re_2.search(pkg_filename)
                    if m:
                        eff_loan_id = m.group(1)
                pkg_d["_filename"] = pkg_filename
                pkg_d["_effective_loan_id"] = eff_loan_id
                pkg_d["_uploaded_by"] = pkg_d.get("uploaded_by") or ""
                pkg_d["_uploaded_email"] = pkg_d.get("uploaded_email") or ""
                packages_dict[p["id"]] = pkg_d

            excel_max_data_rows = 1_048_575  # 1,048,576 total rows including 1 header row
            total_record_count = 0
            for id_chunk in _chunked_ids(sorted_pkg_ids, 500):
                valid_ids_clause = ",".join(str(pid) for pid in id_chunk)
                total_record_count += conn.execute(text(f"""
                    SELECT COUNT(*) FROM loan_package_records WITH (NOLOCK)
                    WHERE package_id IN ({valid_ids_clause})
                """)).scalar() or 0

            if total_record_count > excel_max_data_rows:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Selected packages contain {total_record_count:,} rows, which exceeds "
                        f"Excel's maximum limit of 1,048,576 rows per sheet. "
                        f"Please select fewer packages (approx. 1,747 packages max at ~600 rows each)."
                    )
                )

            standard_fixed_cols = {
                "File Name", "Data Field", "Data Label", "True Data",
                "Loan ID", "loan_id", "Loan Id", "Username", "Email",
                "Dict Match", "Type Check", "Type Remarks", "Numeric Format",
                "Enum Check", "Enum Remarks", "Macro Check", "Combined Result",
                "Condition Check", "Condition Remarks", "Condition Text", "Condition Outcome",
                "Final Result", "Final Remarks",
                "Action", "User Remark"
            }
            excluded_dynamic_cols = {"all source", "all sources"}
            norm_ws_re = re.compile(r"[\s_]+")

            # Pass 1: Lightweight streamed scan of raw_data only to discover dynamic columns
            dynamic_cols_set = set()
            dynamic_cols_order = []

            for id_chunk in _chunked_ids(sorted_pkg_ids, 250):
                valid_ids_clause = ",".join(str(pid) for pid in id_chunk)
                raw_stream = conn.execution_options(stream_results=True).execute(text(f"""
                    SELECT raw_data
                    FROM loan_package_records WITH (NOLOCK)
                    WHERE package_id IN ({valid_ids_clause}) AND raw_data IS NOT NULL
                    ORDER BY package_id DESC, id ASC
                """)).yield_per(5000)

                for (raw_str,) in raw_stream:
                    if not raw_str or not isinstance(raw_str, str):
                        continue
                    try:
                        raw_dict = json.loads(raw_str)
                    except Exception:
                        continue
                    if isinstance(raw_dict, dict):
                        for k in raw_dict.keys():
                            if k not in standard_fixed_cols and k not in dynamic_cols_set:
                                norm_k = norm_ws_re.sub(" ", str(k).strip().lower())
                                if norm_k in excluded_dynamic_cols:
                                    continue
                                dynamic_cols_set.add(k)
                                dynamic_cols_order.append(k)

            # Assemble final ordered headers
            final_headers = ["File Name"]
            for c in dynamic_cols_order:
                if c not in final_headers:
                    final_headers.append(c)

            for std_col in ["Data Field", "Data Label", "True Data", "Loan Id", "Username", "Email"]:
                if std_col not in final_headers:
                    final_headers.append(std_col)

            audit_cols = [
                "Dict Match", "Type Check", "Type Remarks", "Numeric Format",
                "Enum Check", "Enum Remarks", "Macro Check", "Combined Result",
                "Condition Check", "Condition Remarks", "Condition Text", "Condition Outcome",
                "Final Result", "Final Remarks",
                "Action", "User Remark"
            ]
            for ac in audit_cols:
                if ac not in final_headers:
                    final_headers.append(ac)

            # Build workbook in write_only mode for minimal memory footprint
            wb = openpyxl.Workbook(write_only=True)
            ws = wb.create_sheet(title="Result Sheet")

            # Column widths must be configured before appending rows in write_only mode
            for col_idx, h in enumerate(final_headers, 1):
                col_letter = openpyxl.utils.get_column_letter(col_idx)
                ws.column_dimensions[col_letter].width = max(min(len(str(h)) + 6, 45), 14)

            from openpyxl.cell import WriteOnlyCell
            from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
            header_font = Font(name="Calibri", size=11, bold=True, color="1E293B")
            header_fill = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
            thin_border = Border(
                left=Side(style="thin", color="CBD5E1"),
                right=Side(style="thin", color="CBD5E1"),
                top=Side(style="thin", color="CBD5E1"),
                bottom=Side(style="thin", color="94A3B8")
            )
            header_alignment = Alignment(horizontal="center", vertical="center", wrap_text=False)

            header_cells = []
            for h in final_headers:
                cell = WriteOnlyCell(ws, value=h)
                cell.font = header_font
                cell.fill = header_fill
                cell.border = thin_border
                cell.alignment = header_alignment
                header_cells.append(cell)
            ws.append(header_cells)

            # Pass 2: Stream records in batches and append directly to write_only sheet
            for id_chunk in _chunked_ids(sorted_pkg_ids, 250):
                valid_ids_clause = ",".join(str(pid) for pid in id_chunk)
                rec_stream = conn.execution_options(stream_results=True).execute(text(f"""
                    SELECT package_id, loan_id, data_field, data_label, true_data,
                           dictionary_match_status, data_type_validation, data_type_remarks,
                           numeric_format_flag, enum_validation, enum_remarks,
                           macro_validation_result, result,
                           final_result, final_remarks,
                           condition_validation, condition_remarks,
                           action, remark, raw_data
                    FROM loan_package_records WITH (NOLOCK)
                    WHERE package_id IN ({valid_ids_clause})
                    ORDER BY package_id DESC, id ASC
                """)).mappings().yield_per(5000)

                for rec in rec_stream:
                    pkg = packages_dict.get(rec["package_id"]) or {}
                    pkg_filename = pkg.get("_filename", "Unknown")

                    raw_dict = {}
                    raw_str = rec["raw_data"]
                    if raw_str and isinstance(raw_str, str):
                        try:
                            parsed_raw = json.loads(raw_str)
                            if isinstance(parsed_raw, dict):
                                raw_dict = parsed_raw
                        except Exception:
                            raw_dict = {}

                    row_obj = {"File Name": pkg_filename}
                    if raw_dict:
                        for k, v in raw_dict.items():
                            row_obj[k] = v if v is not None else ""

                    if not row_obj.get("Data Field"):
                        row_obj["Data Field"] = rec["data_field"] or ""
                    if not row_obj.get("Data Label"):
                        row_obj["Data Label"] = rec["data_label"] or ""
                    if not row_obj.get("True Data"):
                        row_obj["True Data"] = rec["true_data"] or ""

                    row_obj.pop("Loan ID", None)
                    row_obj.pop("loan_id", None)

                    rec_loan_id = rec["loan_id"]
                    row_loan_id = (
                        (str(rec_loan_id).strip() if rec_loan_id is not None and str(rec_loan_id).strip() != "" else None)
                        or (raw_dict.get("Loan ID") or raw_dict.get("loan_id") or raw_dict.get("Loan Id"))
                        or pkg.get("_effective_loan_id", "")
                        or ""
                    )

                    row_obj["Loan Id"] = str(row_loan_id) if row_loan_id is not None else ""
                    row_obj["Username"] = str(pkg.get("_uploaded_by", ""))
                    row_obj["Email"] = str(pkg.get("_uploaded_email", ""))

                    row_obj["Dict Match"] = rec["dictionary_match_status"] or ""
                    row_obj["Type Check"] = rec["data_type_validation"] or ""
                    row_obj["Type Remarks"] = rec["data_type_remarks"] or ""
                    row_obj["Numeric Format"] = rec["numeric_format_flag"] or ""
                    row_obj["Enum Check"] = rec["enum_validation"] or ""
                    row_obj["Enum Remarks"] = rec["enum_remarks"] or ""
                    row_obj["Macro Check"] = rec["macro_validation_result"] or ""
                    row_obj["Combined Result"] = rec["result"] or ""
                    row_obj["Condition Check"] = rec["condition_validation"] or ""
                    row_obj["Condition Remarks"] = rec["condition_remarks"] or ""
                    row_obj["Condition Text"] = raw_dict.get("Condition Text") or ""
                    row_obj["Condition Outcome"] = raw_dict.get("Condition Outcome") or ""
                    row_obj["Final Result"] = rec["final_result"] or rec["result"] or ""
                    row_obj["Final Remarks"] = rec["final_remarks"] or ""
                    row_obj["Action"] = rec["action"] or ""
                    row_obj["User Remark"] = rec["remark"] or ""

                    ws.append([row_obj.get(h, "") for h in final_headers])

        # Write workbook to a temp file so we don't duplicate bytes in RAM
        with tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False) as tmp_file:
            tmp_path = tmp_file.name
        wb.save(tmp_path)
        wb.close()

        date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        download_filename = f"Bulk_Audit_Export_{len(packages_rows)}_Packages_{date_str}.xlsx"

        background_tasks.add_task(_cleanup_temp_file, tmp_path)

        return FileResponse(
            path=tmp_path,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            filename=download_filename,
            headers={
                "Access-Control-Expose-Headers": "Content-Disposition, Content-Length"
            }
        )

    except HTTPException:
        _cleanup_temp_file(tmp_path)
        raise
    except Exception as e:
        _cleanup_temp_file(tmp_path)
        raise HTTPException(status_code=500, detail=f"Bulk export failed: {str(e)}")

@router.get("/{package_id}")
def get_package_details(package_id: int, user_id: int = Depends(get_current_user_id)):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    try:
        with engine.connect() as conn:
            user_row = conn.execute(
                text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
            ).fetchone()
            if not user_row:
                raise HTTPException(status_code=404, detail="User not found")
            role = user_row[0]

            # Get the package (with uploader info via JOIN)
            lp = conn.execute(
                text("""
                    SELECT lp.*, u.username AS uploaded_by, u.email AS uploaded_email, u.role AS uploader_role
                    FROM loan_packages lp
                    LEFT JOIN users u ON lp.user_id = u.id
                    WHERE lp.id = :id
                """),
                {"id": package_id}
            ).mappings().first()

            if not lp:
                raise HTTPException(status_code=404, detail="Package not found")

            # Check authorization
            if not is_super_admin(role) and not check_package_access(role, user_id, lp["user_id"], lp.get("uploader_role")):
                raise HTTPException(status_code=403, detail="Not authorized to access this package")

            # Get the records
            records_rows = conn.execute(
                text("SELECT * FROM loan_package_records WITH (NOLOCK) WHERE package_id = :package_id"),
                {"package_id": package_id}
            ).mappings().all()

            summary = {
                "Total Fields": lp["total_fields"],
                "Matched": lp["matched"],
                "Unmatched": lp["unmatched"],
                "Type Pass": lp["type_pass"],
                "Type Fail": lp["type_fail"],
                "Blank Values": lp["blank_values"],
                "Total Enum": lp["total_enum"],
                "Enum Pass": lp["enum_pass"],
                "Enum Format Variance": lp["enum_format_variance"],
                "Enum Fail": lp["enum_fail"],
                "Enum No List": lp["enum_no_list"],
                "Numeric Format Flagged": lp["numeric_format_flagged"],
                "Total Macro": lp["total_macro"],
                "Macro Valid": lp["macro_valid"],
                "Macro Invalid": lp["macro_invalid"],
                "Final Valid": lp["final_valid"],
                "Final Invalid": lp["final_invalid"],
                "Final Blank": lp["final_blank"]
            }

            records = []
            for r in records_rows:
                rd = dict(r)
                raw_str = rd.get("raw_data")
                if raw_str:
                    try:
                        raw_dict = json.loads(raw_str)
                        if isinstance(raw_dict, dict):
                            raw_dict.pop("condition_text", None)
                            raw_dict.pop("condition_outcome", None)
                            rd["raw_data"] = raw_dict
                            for k, v in raw_dict.items():
                                if k not in rd:
                                    rd[k] = v
                    except Exception:
                        pass
                raw_obj = rd.get("raw_data") if isinstance(rd.get("raw_data"), dict) else {}
                rd["condition_text"] = rd.get("condition_text") or rd.get("Condition Text") or raw_obj.get("Condition Text") or ""
                rd["condition_outcome"] = rd.get("condition_outcome") or rd.get("Condition Outcome") or raw_obj.get("Condition Outcome") or ""
                records.append(rd)

            # Calculate condition validation counts and overall statistics from records
            def _get_val(rec, key1, key2):
                v = rec.get(key1)
                if v is not None and str(v).strip() != "":
                    return str(v).strip()
                raw = rec.get("raw_data")
                if isinstance(raw, dict):
                    v2 = raw.get(key2) or raw.get(key1)
                    if v2 is not None and str(v2).strip() != "":
                        return str(v2).strip()
                return ""

            # Single pass over records for all condition + final_result counts
            cond_valid = cond_partial = cond_invalid = cond_not_auto = 0
            cond_no_rule = cond_not_met = cond_blank = cond_info = 0
            fr_valid = fr_invalid = fr_review = fr_not_validated = 0
            for r in records:
                cv = _get_val(r, "condition_validation", "Condition Validation")
                if cv == "Valid":                        cond_valid += 1
                elif cv == "Valid - partial":            cond_partial += 1
                elif cv == "Invalid":                   cond_invalid += 1
                elif cv == "Not Automated":             cond_not_auto += 1
                elif cv == "N/A - no condition rule":   cond_no_rule += 1
                elif cv == "N/A - condition not met":   cond_not_met += 1
                elif cv == "N/A - blank value":         cond_blank += 1
                elif cv == "N/A - informational":       cond_info += 1
                fr = _get_val(r, "final_result", "Final Result")
                if fr == "Valid":                fr_valid += 1
                elif fr == "Invalid":           fr_invalid += 1
                elif fr == "Review Required":   fr_review += 1
                elif fr == "Not Validated":     fr_not_validated += 1
            total_rec = len(records)
            cond_known = cond_valid + cond_partial + cond_invalid + cond_not_auto + cond_no_rule + cond_not_met + cond_blank + cond_info
            cond_unclass = total_rec - cond_known

            summary.update({
                "Total Fields": total_rec,
                "Final Valid": fr_valid,
                "Final Invalid": fr_invalid,
                "Review Required": fr_review,
                "Cond Valid": cond_valid,
                "Cond Valid - Partial": cond_partial,
                "Cond Invalid": cond_invalid,
                "Cond Not Automated": cond_not_auto,
                "Cond N/A - No Rule": cond_no_rule,
                "Cond N/A - Condition Not Met": cond_not_met,
                "Cond N/A - Blank Value": cond_blank,
                "Cond N/A - Informational": cond_info,
                "Cond Unclassified": cond_unclass,
                "Cond Rules Applied": cond_valid + cond_partial + cond_invalid + cond_not_auto,
                "Cond Total (reconciles)": total_rec,
                "Overall Valid": fr_valid,
                "Overall Invalid": fr_invalid,
                "Overall Review Required": fr_review,
                "Overall Not Validated": fr_not_validated,
            })

        # Determine loan_id for this package
        lp_dict = dict(lp)
        lp_dict["total_fields"] = total_rec
        lp_dict["final_valid"] = fr_valid
        lp_dict["final_invalid"] = fr_invalid
        lp_dict["review_required"] = fr_review
        loan_id_val = lp_dict.get("loan_id")
        if not loan_id_val:
            for r in records:
                f = str(r.get("data_field") or "").strip().lower()
                if f in ("loan id", "loan_id", "loanid") and r.get("true_data"):
                    loan_id_val = str(r["true_data"]).strip()
                    break

        return {
            "status": "success",
            "package": {
                "id": lp["id"],
                "filename": lp["filename"],
                "loan_id": loan_id_val,
                "uploaded_at": _format_utc_iso(lp["uploaded_at"]) if lp["uploaded_at"] else None,
                "uploaded_by_id": lp["user_id"],
                "uploaded_by": lp.get("uploaded_by"),
                "uploaded_email": lp.get("uploaded_email"),
                "ingestion_mode": lp.get("ingestion_mode"),
            },
            "loan_id": loan_id_val,
            "uploaded_by": lp.get("uploaded_by"),
            "uploaded_email": lp.get("uploaded_email"),
            "summary": summary,
            "records": records
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.delete("/clear-all")
def delete_all_packages(user_id: int = Depends(get_current_user_id)):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    with engine.connect() as conn:
        user_row = conn.execute(
            text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
        ).fetchone()
        if not user_row:
            raise HTTPException(status_code=404, detail="User not found")
        role = user_row[0]

    if not is_any_admin(role):
        raise HTTPException(status_code=403, detail="Only admins and super admins can delete all packages")

    def _do_delete_all():
        with engine.begin() as conn:
            if is_super_admin(role):
                # Acquire table-level exclusive lock on parent first — same order as INSERT
                conn.execute(text("SELECT TOP 0 id FROM loan_packages WITH (TABLOCKX, HOLDLOCK)"))
                deleted_count = conn.execute(text("SELECT COUNT(*) FROM loan_packages")).scalar() or 0
                conn.execute(text("DELETE FROM loan_package_records"))
                conn.execute(text("DELETE FROM loan_packages"))
                return deleted_count
            elif is_admin_pre_underwriter(role):
                deleted_count = conn.execute(
                    text("""
                        SELECT COUNT(*) FROM loan_packages lp
                        LEFT JOIN users u ON lp.user_id = u.id
                        WHERE lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('pre underwriter', 'pre underwrite')
                    """),
                    {"user_id": user_id}
                ).scalar() or 0
                conn.execute(
                    text("""
                        DELETE FROM loan_package_records WHERE package_id IN (
                            SELECT lp.id FROM loan_packages lp
                            LEFT JOIN users u ON lp.user_id = u.id
                            WHERE lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('pre underwriter', 'pre underwrite')
                        )
                    """),
                    {"user_id": user_id}
                )
                conn.execute(
                    text("""
                        DELETE FROM loan_packages WHERE id IN (
                            SELECT lp.id FROM loan_packages lp
                            LEFT JOIN users u ON lp.user_id = u.id
                            WHERE lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('pre underwriter', 'pre underwrite')
                        )
                    """),
                    {"user_id": user_id}
                )
                return deleted_count
            elif is_admin_junior_underwriter(role):
                deleted_count = conn.execute(
                    text("""
                        SELECT COUNT(*) FROM loan_packages lp
                        LEFT JOIN users u ON lp.user_id = u.id
                        WHERE lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('junior underwriter', 'junior underwrite')
                    """),
                    {"user_id": user_id}
                ).scalar() or 0
                conn.execute(
                    text("""
                        DELETE FROM loan_package_records WHERE package_id IN (
                            SELECT lp.id FROM loan_packages lp
                            LEFT JOIN users u ON lp.user_id = u.id
                            WHERE lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('junior underwriter', 'junior underwrite')
                        )
                    """),
                    {"user_id": user_id}
                )
                conn.execute(
                    text("""
                        DELETE FROM loan_packages WHERE id IN (
                            SELECT lp.id FROM loan_packages lp
                            LEFT JOIN users u ON lp.user_id = u.id
                            WHERE lp.user_id = :user_id OR LOWER(LTRIM(RTRIM(u.role))) IN ('junior underwriter', 'junior underwrite')
                        )
                    """),
                    {"user_id": user_id}
                )
                return deleted_count
            else:
                deleted_count = conn.execute(
                    text("SELECT COUNT(*) FROM loan_packages WHERE user_id = :user_id"),
                    {"user_id": user_id}
                ).scalar() or 0
                conn.execute(
                    text("DELETE FROM loan_package_records WHERE package_id IN (SELECT id FROM loan_packages WHERE user_id = :user_id)"),
                    {"user_id": user_id}
                )
                conn.execute(
                    text("DELETE FROM loan_packages WHERE user_id = :user_id"),
                    {"user_id": user_id}
                )
                return deleted_count

    try:
        deleted_count = _retry_on_deadlock(_do_delete_all)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    if deleted_count > 0:
        create_activity_log(
            action_type="DELETED",
            module="Loan Package",
            user_id=user_id,
            record_count=deleted_count,
        )

    return {"status": "success", "message": "All packages deleted successfully"}

@router.delete("/{package_id}")
def delete_package(package_id: int, user_id: int = Depends(get_current_user_id)):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    with engine.connect() as conn:
        user_row = conn.execute(
            text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
        ).fetchone()
        role = user_row[0]

    if not is_any_admin(role):
        raise HTTPException(status_code=403, detail="Only admins and super admins can delete packages")

    def _do_delete():
        with engine.begin() as conn:
            has_mode_col = _check_has_ingestion_mode_col(conn)
            mode_select = "lp.ingestion_mode" if has_mode_col else "NULL AS ingestion_mode"
            # UPDLOCK: auth check and delete are atomic — eliminates the TOCTOU gap
            lp = conn.execute(
                text(f"""
                    SELECT lp.user_id, lp.filename, lp.loan_id, lp.total_fields,
                           {mode_select}, u.role as uploader_role
                    FROM loan_packages lp WITH (UPDLOCK)
                    LEFT JOIN users u ON lp.user_id = u.id
                    WHERE lp.id = :id
                """),
                {"id": package_id}
            ).mappings().first()
            if not lp:
                raise HTTPException(status_code=404, detail="Package not found")
            if not is_super_admin(role) and not check_package_access(role, user_id, lp["user_id"], lp.get("uploader_role")):
                raise HTTPException(status_code=403, detail="Not authorized to delete this package")
            pkg_meta = dict(lp)
            conn.execute(
                text("DELETE FROM loan_package_records WHERE package_id = :package_id"),
                {"package_id": package_id}
            )
            conn.execute(
                text("DELETE FROM loan_packages WHERE id = :id"),
                {"id": package_id}
            )
            return pkg_meta

    try:
        deleted_meta = _retry_on_deadlock(_do_delete)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    create_activity_log(
        action_type="DELETED",
        module="Loan Package",
        user_id=user_id,
        entity_id=package_id,
        loan_id=deleted_meta.get("loan_id"),
        filename=deleted_meta.get("filename"),
        ingestion_mode=deleted_meta.get("ingestion_mode"),
        record_count=deleted_meta.get("total_fields"),
    )

    return {"status": "success", "message": "Package deleted successfully"}

class BulkDeletePackagesRequest(BaseModel):
    package_ids: List[int]

@router.post("/bulk-delete")
def bulk_delete_packages(req: BulkDeletePackagesRequest, user_id: int = Depends(get_current_user_id)):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    if not req.package_ids:
        return {"status": "success", "message": "No packages selected"}

    with engine.connect() as conn:
        user_row = conn.execute(
            text("SELECT role FROM users WHERE id = :id"), {"id": user_id}
        ).fetchone()
        role = user_row[0]

    if not is_any_admin(role):
        raise HTTPException(status_code=403, detail="Only admins and super admins can bulk delete packages")

    def _do_bulk_delete():
        with engine.begin() as conn:
            has_mode_col = _check_has_ingestion_mode_col(conn)
            mode_select = "lp.ingestion_mode" if has_mode_col else "NULL AS ingestion_mode"
            deleted_pkgs = []
            for pkg_id in req.package_ids:
                lp = conn.execute(
                    text(f"""
                        SELECT lp.id, lp.user_id, lp.filename, lp.loan_id, lp.total_fields,
                               {mode_select}, u.role as uploader_role
                        FROM loan_packages lp WITH (UPDLOCK)
                        LEFT JOIN users u ON lp.user_id = u.id
                        WHERE lp.id = :id
                    """),
                    {"id": pkg_id}
                ).mappings().first()
                if not lp:
                    continue
                if not is_super_admin(role) and not check_package_access(role, user_id, lp["user_id"], lp.get("uploader_role")):
                    raise HTTPException(status_code=403, detail=f"Not authorized to delete package ID {pkg_id}")
                deleted_pkgs.append(dict(lp))

            id_list = ", ".join(str(int(pid)) for pid in req.package_ids)
            conn.execute(text(f"DELETE FROM loan_package_records WHERE package_id IN ({id_list})"))
            conn.execute(text(f"DELETE FROM loan_packages WHERE id IN ({id_list})"))
            return deleted_pkgs

    try:
        deleted_pkgs = _retry_on_deadlock(_do_bulk_delete)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    if deleted_pkgs:
        create_activity_logs_batch([
            {
                "action_type": "DELETED",
                "module": "Loan Package",
                "user_id": user_id,
                "entity_id": pkg.get("id"),
                "loan_id": pkg.get("loan_id"),
                "filename": pkg.get("filename"),
                "ingestion_mode": pkg.get("ingestion_mode"),
                "record_count": pkg.get("total_fields"),
            }
            for pkg in deleted_pkgs
        ])

    return {"status": "success", "message": f"{len(req.package_ids)} package(s) deleted successfully"}

@router.put("/{package_id}/records")
def update_package_records(
    package_id: int,
    payload: Dict[str, Any],
    user_id: int = Depends(get_current_user_id)
):
    if not engine:
        raise HTTPException(status_code=500, detail="Database connection not initialized")

    records = payload.get("records", [])

    with engine.connect() as conn:
        has_mode_col = _check_has_ingestion_mode_col(conn)
        mode_select = "lp.ingestion_mode" if has_mode_col else "NULL AS ingestion_mode"
        lp = conn.execute(
            text(f"""
                SELECT lp.user_id, lp.filename, lp.loan_id, {mode_select}, u.role as uploader_role
                FROM loan_packages lp
                LEFT JOIN users u ON lp.user_id = u.id
                WHERE lp.id = :id
            """),
            {"id": package_id}
        ).mappings().first()
        if not lp:
            raise HTTPException(status_code=404, detail="Package not found")
        user_row = conn.execute(
            text("SELECT username, email, role FROM users WHERE id = :id"), {"id": user_id}
        ).mappings().first()
        if not user_row:
            raise HTTPException(status_code=404, detail="User not found")
        role = user_row["role"]

    if not is_super_admin(role) and not check_package_access(role, user_id, lp["user_id"], lp.get("uploader_role")):
        raise HTTPException(status_code=403, detail="Not authorized to update this package")

    def _do_update():
        with engine.begin() as conn:
            # UPDLOCK prevents S→X upgrade deadlock when concurrent saves are in flight
            lp_check = conn.execute(
                text("SELECT user_id FROM loan_packages WITH (UPDLOCK) WHERE id = :id"),
                {"id": package_id}
            ).mappings().first()
            if not lp_check:
                return False

            # Split OR predicate into 3 targeted index seeks — avoids full-table scan locking
            by_id: list = []
            by_field_with_loan: list = []
            by_field_null_loan: list = []
            for r in records:
                rec_id = r.get("id")
                try:
                    rec_id = int(rec_id) if rec_id is not None else None
                except (ValueError, TypeError):
                    rec_id = None
                base = {"package_id": package_id, "action": r.get("action"), "remark": r.get("remark")}
                if rec_id is not None:
                    by_id.append({**base, "record_id": rec_id})
                elif r.get("loan_id") is not None:
                    by_field_with_loan.append({**base, "data_field": r.get("data_field"), "loan_id": r.get("loan_id")})
                else:
                    by_field_null_loan.append({**base, "data_field": r.get("data_field")})

            if by_id:
                conn.execute(
                    text("UPDATE loan_package_records SET action=:action, remark=:remark WHERE package_id=:package_id AND id=:record_id"),
                    by_id
                )
            if by_field_with_loan:
                conn.execute(
                    text("UPDATE loan_package_records SET action=:action, remark=:remark WHERE package_id=:package_id AND data_field=:data_field AND loan_id=:loan_id"),
                    by_field_with_loan
                )
            if by_field_null_loan:
                conn.execute(
                    text("UPDATE loan_package_records SET action=:action, remark=:remark WHERE package_id=:package_id AND data_field=:data_field AND loan_id IS NULL"),
                    by_field_null_loan
                )
            return True
            # engine.begin() auto-commits here — UPDLOCK released

    try:
        updated = _retry_on_deadlock(_do_update)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    if updated and records:
        create_activity_log(
            action_type="UPDATED",
            module="Package Record",
            user_id=user_id,
            username=user_row.get("username"),
            email=user_row.get("email"),
            user_role=role,
            entity_id=package_id,
            loan_id=lp.get("loan_id"),
            filename=lp.get("filename"),
            ingestion_mode=lp.get("ingestion_mode"),
            record_count=len(records),
        )

    return {"status": "success", "message": "Package records updated successfully"}
