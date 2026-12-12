"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Package, Plus, Search } from "lucide-react";
import { makeOpId, saathiServerApi } from "@/lib/api";
import type {
  InventorySummary,
  SemanticStatus,
  Snapshot,
} from "@/types/saathi";

interface StockManagerPanelProps {
  inventoryRevision: number;
  allowAdd?: boolean;
  onApplySnapshot: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}

const FILTERS = [
  "All",
  "Low / Out Only",
  "Pharmacy",
  "Consumables",
  "ER & ICU",
  "Ward Supplies",
] as const;

export default function StockManagerPanel({
  inventoryRevision,
  allowAdd = true,
  onApplySnapshot,
  onNotice,
}: StockManagerPanelProps) {
  const [inventory, setInventory] = useState<InventorySummary | null>(null);
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] =
    useState<(typeof FILTERS)[number]>("All");
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("Pharmacy");
  const [newQty, setNewQty] = useState("20");
  const [newUnit, setNewUnit] = useState("packs");
  const [newThreshold, setNewThreshold] = useState("10");
  const [newLocation, setNewLocation] = useState("Central Pharmacy");
  const [localBusy, setLocalBusy] = useState(false);

  const loadInventory = useCallback(async () => {
    try {
      const data = await saathiServerApi.getInventoryItems();
      setInventory(data);
    } catch (err) {
      onNotice?.(
        "WARN",
        err instanceof Error ? err.message : "Failed to load stock inventory"
      );
    }
  }, [onNotice]);

  useEffect(() => {
    loadInventory();
  }, [loadInventory, inventoryRevision]);

  const visibleItems = useMemo(() => {
    const items = inventory?.items || [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (activeFilter === "Low / Out Only") {
        if (item.stock_status === "IN_STOCK") return false;
      } else if (activeFilter !== "All") {
        if (item.category !== activeFilter) return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q)
      );
    });
  }, [inventory, search, activeFilter]);

  const handleAdjust = async (itemId: number, delta: number, label: string) => {
    setLocalBusy(true);
    try {
      const res = await saathiServerApi.adjustInventoryItem(itemId, {
        delta,
        reason: delta > 0 ? "Restocked via Stock Manager" : "Issued to Ward/OPD",
        op_id: makeOpId("stk"),
      });
      setInventory(res);
      if (res.snapshot) onApplySnapshot(res.snapshot);
      onNotice?.(
        delta > 0 ? "OK" : "INFO",
        `${delta > 0 ? "Restocked" : "Issued"} ${Math.abs(delta)} · ${label}`
      );
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Stock update failed"
      );
    } finally {
      setLocalBusy(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setLocalBusy(true);
    try {
      const res = await saathiServerApi.addInventoryItem({
        name: newName.trim(),
        category: newCategory,
        quantity_left: Math.max(0, Number(newQty) || 0),
        unit: newUnit.trim() || "packs",
        min_threshold: Math.max(1, Number(newThreshold) || 10),
        location: newLocation.trim() || "Central Pharmacy",
        op_id: makeOpId("stkadd"),
      });
      setInventory(res);
      if (res.snapshot) onApplySnapshot(res.snapshot);
      setNewName("");
      setShowAdd(false);
      onNotice?.("OK", `Added SKU: ${newName.trim()}`);
    } catch (err) {
      onNotice?.(
        "CRIT",
        err instanceof Error ? err.message : "Failed to add stock SKU"
      );
    } finally {
      setLocalBusy(false);
    }
  };

  return (
    <div className="animate-fade-up flex w-full flex-col space-y-8">
      {/* Top 4 Stock Health Bento Cards */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--text-2)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Total Items
          </div>
          <div className="saathi-kpi-num mt-2 text-3xl text-[var(--text-1)]">
            {inventory?.total_skus ?? "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            Tracked hospital SKUs
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--brand)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            In Stock
          </div>
          <div className="saathi-kpi-num mt-2 text-3xl text-[var(--brand)]">
            {inventory?.in_stock_count ?? "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            Above safety threshold
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--accent-amber)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Low Stock (Alert)
          </div>
          <div className="saathi-kpi-num mt-2 text-3xl text-[var(--warn)]">
            {inventory?.low_stock_count ?? "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            At or below minimum
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--danger)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Out of Stock (Critical)
          </div>
          <div className="saathi-kpi-num mt-2 text-3xl text-[var(--danger)]">
            {inventory?.out_of_stock_count ?? "—"}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-3)]">
            Immediate replenishment
          </div>
        </div>
      </div>

      {((inventory?.out_of_stock_count ?? 0) > 0 ||
        (inventory?.low_stock_count ?? 0) > 0) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--crit-border)] bg-[var(--crit-bg)] px-4 py-2.5 text-xs text-[var(--danger)]">
          <div className="flex items-center gap-2 font-semibold">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[var(--danger)]" />
            <AlertTriangle className="h-4 w-4" />
            <span>
              Critical Reorder Alert: {inventory?.out_of_stock_count ?? 0} out-of-stock
              and {inventory?.low_stock_count ?? 0} low-stock SKU(s) require pharmacy restock.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveFilter("Low / Out Only")}
            className="rounded-full border border-[var(--crit-border)] bg-[var(--bg-1)] px-3 py-1 text-[11px] font-semibold text-[var(--danger)] transition hover:opacity-90"
          >
            Show Alerts Only
          </button>
        </div>
      )}

      {/* Main Inventory Table Bento */}
      <section className="saathi-bento flex w-full flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-6 py-4">
          <div>
            <h2 className="font-editorial text-xl font-semibold text-[var(--text-1)]">
              In-House Stock Manager
            </h2>
            <p className="text-xs text-[var(--text-2)]">
              Pharmacy, Ward 2, ER &amp; OPD consumables with live low-stock alerts
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-3)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search SKU, supply, location..."
                className="h-9 w-56 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] pl-8 pr-3 text-xs text-[var(--text-1)] placeholder:text-[var(--text-3)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
              />
            </div>

            {allowAdd && (
              <button
                type="button"
                onClick={() => setShowAdd((v) => !v)}
                className="saathi-btn-primary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Item</span>
              </button>
            )}
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] bg-[var(--bg-2)] px-5 py-2.5">
          {FILTERS.map((f) => {
            const active = activeFilter === f;
            return (
              <button
                key={f}
                type="button"
                onClick={() => setActiveFilter(f)}
                className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                  active
                    ? "border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]"
                    : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] hover:text-[var(--text-1)]"
                }`}
              >
                {f}
              </button>
            );
          })}
        </div>

        {showAdd && allowAdd && (
          <form
            onSubmit={handleAddItem}
            className="flex flex-wrap items-end gap-2.5 border-b border-[var(--line)] bg-[var(--bg-2)] px-5 py-3 text-xs"
          >
            <div className="min-w-[180px] flex-1">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Item Name
              </label>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Heparin 5000 IU Vials"
                className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Category
              </label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 text-xs"
              >
                <option value="Pharmacy">Pharmacy</option>
                <option value="Consumables">Consumables</option>
                <option value="ER & ICU">ER &amp; ICU</option>
                <option value="Ward Supplies">Ward Supplies</option>
              </select>
            </div>
            <div className="w-20">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Qty
              </label>
              <input
                type="number"
                min={0}
                value={newQty}
                onChange={(e) => setNewQty(e.target.value)}
                className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 num text-xs"
              />
            </div>
            <div className="w-24">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Unit
              </label>
              <input
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 text-xs"
              />
            </div>
            <div className="w-20">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Min Alert
              </label>
              <input
                type="number"
                min={1}
                value={newThreshold}
                onChange={(e) => setNewThreshold(e.target.value)}
                className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 num text-xs"
              />
            </div>
            <div className="w-36">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Store Location
              </label>
              <input
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={localBusy}
              className="h-8 rounded-full bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)]"
            >
              Create SKU
            </button>
          </form>
        )}

        <div className="w-full overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--bg-2)]">
              <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                <th className="px-5 py-3">Supply &amp; SKU</th>
                <th className="px-3 py-3">Location &amp; Category</th>
                <th className="px-3 py-3">Stock Level</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-5 py-3 text-right">Quick Issue / Restock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {visibleItems.map((item) => {
                const ratio = Math.min(
                  100,
                  Math.round(
                    (item.quantity_left / Math.max(1, item.min_threshold * 2)) * 100
                  )
                );
                const statusBadge =
                  item.stock_status === "OUT_OF_STOCK"
                    ? {
                        cls: "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--danger)]",
                        label: "Out of Stock",
                        bar: "bg-[var(--danger)]",
                      }
                    : item.stock_status === "LOW_STOCK"
                      ? {
                          cls: "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]",
                          label: "Low Stock",
                          bar: "bg-[var(--accent-amber)]",
                        }
                      : {
                          cls: "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--brand)]",
                          label: "In Stock",
                          bar: "bg-[var(--brand)]",
                        };

                return (
                  <tr
                    key={item.id}
                    className="transition hover:bg-[var(--bg-2)]/70"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2 font-semibold text-[var(--text-1)]">
                        <Package className="h-3.5 w-3.5 text-[var(--brand)]" />
                        <span>{item.name}</span>
                      </div>
                      <div className="pl-5 num text-[11px] text-[var(--text-3)]">
                        {item.sku}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-[var(--text-1)]">
                        {item.location}
                      </div>
                      <div className="text-[11px] text-[var(--text-3)]">
                        {item.category}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2 num text-xs font-semibold text-[var(--text-1)]">
                        <span>
                          {item.quantity_left} / {item.min_threshold}
                        </span>
                        <span className="font-sans text-[11px] font-normal text-[var(--text-2)]">
                          {item.unit}
                        </span>
                      </div>
                        <div className="mt-1.5 h-2 w-40 overflow-hidden rounded-full bg-[var(--bg-3)]">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${statusBadge.bar}`}
                            style={{ width: `${ratio}%` }}
                          />
                        </div>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}
                      >
                        {statusBadge.label}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={localBusy || item.quantity_left === 0}
                          onClick={() => handleAdjust(item.id, -1, item.name)}
                          className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 num text-[11px] font-semibold text-[var(--text-1)] transition hover:border-[var(--danger)] hover:text-[var(--danger)] disabled:opacity-40"
                        >
                          -1
                        </button>
                        <button
                          type="button"
                          disabled={localBusy || item.quantity_left === 0}
                          onClick={() => handleAdjust(item.id, -5, item.name)}
                          className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 num text-[11px] font-semibold text-[var(--text-1)] transition hover:border-[var(--danger)] hover:text-[var(--danger)] disabled:opacity-40"
                        >
                          -5
                        </button>
                        <button
                          type="button"
                          disabled={localBusy}
                          onClick={() => handleAdjust(item.id, 10, item.name)}
                          className="h-8 rounded-full bg-[var(--brand)] px-3 num text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
                        >
                          +10 Restock
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
