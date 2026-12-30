"use client";

import { useState } from "react";
import { Empty, PaginationControls } from "./record-ui";
import { usePagination } from "../hooks/use-pagination";
import { recordList } from "../lib/records.mjs";
import { amountToCents, centsToAmount, money } from "../lib/format.mjs";

export default function Services({ db, saving, canManage, upsert, createId }) {
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [formError, setFormError] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase("ru");
  const rows = recordList(db.services)
    .filter((service) =>
      (showArchived || service.archived !== true) &&
      String(service.name || "").toLocaleLowerCase("ru").includes(normalizedQuery),
    )
    .sort((first, second) =>
      String(first.name || "").localeCompare(String(second.name || ""), "ru"),
    );
  const pagination = usePagination(rows);

  const openEditor = (service = null) => {
    setEditing(service);
    setFormError("");
    setOpen(true);
  };

  const saveService = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") || "").trim();
    const priceText = String(data.get("price") || "").trim();
    const price = Number(priceText);
    const duration = Number(data.get("duration"));
    if (!name || !priceText || !Number.isFinite(price) || price < 0) {
      setFormError("Укажите название услуги и корректную цену.");
      return;
    }
    if (!Number.isSafeInteger(duration) || duration < 1) {
      setFormError("Укажите длительность услуги в целых минутах.");
      return;
    }
    const duplicate = recordList(db.services).find((service) =>
      service.archived !== true &&
      String(service.id) !== String(editing?.id || "") &&
      String(service.name || "").trim().toLocaleLowerCase("ru") === name.toLocaleLowerCase("ru"),
    );
    if (duplicate) {
      setFormError("Услуга с таким названием уже есть в каталоге.");
      return;
    }
    const service = {
      ...editing,
      id: editing?.id || createId(),
      name,
      price: centsToAmount(amountToCents(price)),
      duration,
      archived: false,
    };
    if (!(await upsert(service, editing))) return;
    setOpen(false);
    setEditing(null);
  };

  const toggleArchived = async (service) => {
    await upsert({ ...service, archived: service.archived !== true }, service);
  };

  return (
    <>
      <section className="section-head service-catalog-head">
        <div>
          <p className="eyebrow">Каталог</p>
          <h2>Типы услуг и цены</h2>
        </div>
        {canManage && (
          <button type="button" className="text-button" disabled={saving} onClick={() => openEditor()}>
            + Услуга
          </button>
        )}
      </section>
      <p className="service-catalog-help">
        Выбранная услуга подставляет цену по умолчанию в запись. Цену записи можно изменить отдельно — изменение каталога не переписывает старые заказы.
      </p>
      <div className="service-catalog-toolbar">
        <label className="search">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Найти услугу"
          />
        </label>
        {canManage && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => setShowArchived((current) => !current)}
          >
            {showArchived ? "Скрыть архив" : "Архив"}
          </button>
        )}
      </div>
      <div className="service-catalog-list">
        {pagination.items.map((service) => (
          <article className={`service-catalog-card${service.archived === true ? " archived" : ""}`} key={service.id}>
            <div>
              <strong>{service.name || "Услуга"}</strong>
              <small>{money(service.price || 0)} · {service.duration || 60} мин</small>
              {service.archived === true && <small>В архиве · не предлагается в новых записях</small>}
            </div>
            {canManage && (
              <div className="service-catalog-actions">
                <button type="button" onClick={() => openEditor(service)}>Изменить</button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => toggleArchived(service)}
                >
                  {service.archived === true ? "Вернуть" : "В архив"}
                </button>
              </div>
            )}
          </article>
        ))}
        {!rows.length && (
          <Empty
            title={showArchived ? "Услуг не найдено" : "Услуг пока нет"}
            text={canManage ? "Добавьте услугу с ценой и длительностью." : "Услуги появятся здесь после добавления в каталог."}
          />
        )}
      </div>
      <PaginationControls pagination={pagination} />
      {open && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => event.target === event.currentTarget && !saving && setOpen(false)}
        >
          <form className="sheet" onSubmit={saveService}>
            <div className="sheet-head">
              <div>
                <p className="eyebrow">Каталог услуг</p>
                <h2>{editing ? "Изменить услугу" : "Новая услуга"}</h2>
              </div>
              <button type="button" disabled={saving} onClick={() => setOpen(false)}>Закрыть</button>
            </div>
            <label>
              Название
              <input name="name" required defaultValue={editing?.name || ""} placeholder="Например, полировка кузова" />
            </label>
            <div className="form-grid">
              <label>
                Цена по умолчанию, MDL
                <input
                  name="price"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  required
                  defaultValue={editing?.price ?? ""}
                />
              </label>
              <label>
                Длительность, минут
                <input
                  name="duration"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  required
                  defaultValue={editing?.duration ?? 60}
                />
              </label>
            </div>
            {formError && <p className="notice error">{formError}</p>}
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Сохранить услугу"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
