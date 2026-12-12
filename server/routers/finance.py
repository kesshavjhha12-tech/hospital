from typing import Optional, Union

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from actions import (
    action_create_bill,
    action_finance_summary,
    action_pay_all_pending_salaries,
    action_pay_bill,
    action_pay_salary,
)
from database import get_db
from routers.auth import require_roles

router = APIRouter(prefix="/api/finance", tags=["Finance"])


class PaySalaryRequest(BaseModel):
    bonus_inr: Optional[int] = Field(default=None, ge=0)
    op_id: Optional[str] = None


class PayAllSalariesRequest(BaseModel):
    op_id: Optional[str] = None


class BillItemInput(BaseModel):
    label: str
    amount_inr: int = Field(ge=0)


class CreateBillRequest(BaseModel):
    patient_id: Union[int, str]
    visit_type: Optional[str] = None
    items: list[BillItemInput] = Field(default_factory=list)
    op_id: Optional[str] = None


class PayBillRequest(BaseModel):
    amount_inr: Optional[int] = Field(default=None, ge=0)
    payment_method: str = "UPI"
    op_id: Optional[str] = None


# Static routes declared strictly BEFORE dynamic /{id} routes
@router.get("/summary")
def get_finance_summary(db: Session = Depends(get_db)):
    return action_finance_summary(db)


@router.post("/salaries/pay-all-pending")
async def pay_all_pending_salaries(
    req: Optional[PayAllSalariesRequest] = None,
):
    if req is None:
        req = PayAllSalariesRequest()
    require_roles(("ADMIN", "FINANCE"))
    return await action_pay_all_pending_salaries(None, op_id=req.op_id)


@router.post("/bills/create")
async def create_patient_bill(req: CreateBillRequest):
    require_roles(("ADMIN", "FINANCE", "DOCTOR", "NURSE"))
    return await action_create_bill(
        None,
        patient_id=req.patient_id,
        items=[it.model_dump() for it in req.items],
        visit_type=req.visit_type,
        op_id=req.op_id,
    )


@router.post("/salaries/{salary_id}/pay")
async def pay_staff_salary(
    salary_id: int,
    req: Optional[PaySalaryRequest] = None,
):
    if req is None:
        req = PaySalaryRequest()
    require_roles(("ADMIN", "FINANCE"))
    return await action_pay_salary(
        None,
        salary_id=salary_id,
        bonus_inr=req.bonus_inr,
        op_id=req.op_id,
    )


@router.post("/bills/{bill_id}/pay")
async def pay_patient_bill(
    bill_id: str,
    req: Optional[PayBillRequest] = None,
):
    if req is None:
        req = PayBillRequest()
    require_roles(("ADMIN", "FINANCE", "PATIENT", "DOCTOR", "NURSE"))
    if not bill_id.strip():
        raise HTTPException(status_code=400, detail="bill_id is required")
    return await action_pay_bill(
        None,
        bill_id=bill_id,
        amount_inr=req.amount_inr,
        payment_method=req.payment_method,
        op_id=req.op_id,
    )
