from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from actions import (
    action_add_stock_item,
    action_adjust_stock,
    action_inventory_list,
)
from database import get_db
from routers.auth import require_roles

router = APIRouter(prefix="/api/inventory", tags=["Inventory"])


class AddStockItemRequest(BaseModel):
    sku: Optional[str] = None
    name: str
    category: str = "Pharmacy"
    quantity_left: int = Field(default=10, ge=0)
    unit: str = "packs"
    min_threshold: int = Field(default=10, ge=1)
    location: str = "Central Pharmacy"
    op_id: Optional[str] = None


class AdjustStockRequest(BaseModel):
    delta: int
    reason: Optional[str] = None
    op_id: Optional[str] = None


# Static routes declared strictly BEFORE dynamic /{item_id} routes
@router.get("/items")
def list_inventory_items(db: Session = Depends(get_db)):
    return action_inventory_list(db)


@router.post("/items")
async def add_inventory_item(req: AddStockItemRequest):
    require_roles(("ADMIN", "STOCK", "NURSE"))
    return await action_add_stock_item(
        None,
        name=req.name,
        category=req.category,
        quantity_left=req.quantity_left,
        unit=req.unit,
        min_threshold=req.min_threshold,
        location=req.location,
        sku=req.sku,
        op_id=req.op_id,
    )


@router.post("/items/{item_id}/adjust")
async def adjust_inventory_item(item_id: int, req: AdjustStockRequest):
    require_roles(("ADMIN", "STOCK", "NURSE", "DOCTOR"))
    return await action_adjust_stock(
        None,
        item_id=item_id,
        delta=req.delta,
        reason=req.reason,
        op_id=req.op_id,
    )
