"use client";

import { useState } from "react";
import { Empty, PaginationControls } from "./record-ui";
import { usePagination } from "../hooks/use-pagination";
import { recordList } from "../lib/records.mjs";
import { amountToCents, centsToAmount, money } from "../lib/format.mjs";

export default function Stock({ db, upsert, remove, saving, createId }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const rows = (db.warehouse || []).filter((item) => item.name?.toLowerCase().includes(query.toLowerCase()));
  const pagination = usePagination(rows);
  const saveItem = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const saved = await upsert({
      ...editing,
      id: editing?.id || createId(),
      name: String(data.get("name")).trim(),
      qty: Number(data.get("qty") || 0),
      minQty: Number(data.get("minQty") || 0),
      unitCost: String(data.get("unitCost") || "").trim() === ""
        ? null
        : centsToAmount(amountToCents(data.get("unitCost"))),
    }, editing);
    if (!saved) return;
    setOpen(false);
    setEditing(null);
  };
  const editItem = (item) => {
    setEditing(item);
    setOpen(true);
  };
  return (
    <>
      <p className="stock-help">
        Здесь ведётся только складской остаток. Покупку расходника добавляй отдельно в «Финансы» → «Добавить расход».
      </p>
      <div className="stock-toolbar">
        <label className="search">
          <span className="search-icon">⌕</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Расходник" />
        </label>
        <button className="icon-add" type="button" onClick={() => { setEditing(null); setOpen(true); }} aria-label="Добавить расходник">+</button>
      </div>
      <div className="card-list">
        {pagination.items.map((item) => (
          <article className={`stock-card ${Number(item.qty || 0) <= Number(item.minQty || 0) ? "low-stock" : ""}`} key={item.id} onClick={() => editItem(item)}>
            <div>
              <h3>{item.name}</h3>
              <p>Остаток: {item.qty || 0} · Минимум: {item.minQty || 0}</p>
              <small>{item.unitCost == null ? "Себестоимость не указана" : `${money(item.unitCost)} за единицу`}</small>
            </div>
            <div className="stepper">
              <button type="button" onClick={(event) => { event.stopPropagation(); upsert({ ...item, qty: Math.max(0, Number(item.qty || 0) - 1) }); }}>−</button>
              <strong>{item.qty || 0}</strong>
              <button type="button" onClick={(event) => { event.stopPropagation(); upsert({ ...item, qty: Number(item.qty || 0) + 1 }); }}>+</button>
            </div>
          </article>
        ))}
        {!rows.length && <Empty title="Склад пуст" text="Позиции расходников появятся здесь." />}
      </div>
      <PaginationControls pagination={pagination} />
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
          <form className="sheet" onSubmit={saveItem}>
            <div className="sheet-head"><h2>{editing ? "Редактировать расходник" : "Новый расходник"}</h2><button type="button" onClick={() => setOpen(false)}>Закрыть</button></div>
            <label>Название<input name="name" required placeholder="Например: Пена APC" defaultValue={editing?.name || ""} /></label>
            <div className="form-grid">
              <label>Количество<input name="qty" type="number" inputMode="numeric" min="0" step="1" defaultValue={editing?.qty ?? 0} required /></label>
              <label>Минимум<input name="minQty" type="number" inputMode="numeric" min="0" step="1" defaultValue={editing?.minQty ?? 2} required /></label>
              <label>Закупочная цена за единицу, MDL<input name="unitCost" type="number" inputMode="decimal" min="0" step="0.01" defaultValue={editing?.unitCost ?? ""} placeholder="Не указана" /></label>
            </div>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : editing ? "Сохранить расходник" : "Добавить расходник"}
            </button>
            {editing && (
              <button type="button" className="danger-button" disabled={saving} onClick={async () => {
                const removed = await remove(editing);
                if (removed) { setOpen(false); setEditing(null); }
              }}>Удалить расходник</button>
            )}
          </form>
        </div>
      )}
    </>
  );
}
