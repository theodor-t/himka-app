"use client";

import { useEffect, useState } from "react";
import { apiGet } from "../lib/api-client.mjs";
import { parseDate } from "../lib/format.mjs";
import { ROLE_LABELS } from "../lib/access-control.mjs";
import { recordList } from "../lib/records.mjs";
import { usePagination } from "../hooks/use-pagination";
import { Empty, PaginationControls } from "./record-ui";

const AUDIT_ACTION_LABELS = {
  created: { label: "Добавлено", className: "created" },
  updated: { label: "Изменено", className: "updated" },
  deleted: { label: "Удалено", className: "deleted" },
};

function normalizeEvents(items) {
  return recordList(items)
    .map((item) => item.type === "audit"
      ? item
      : {
          ...item,
          type: "legacy",
          actor: item.user || "Система",
          createdAt: item.createdAt || item.datetime || "",
          recordLabel: item.action || "Историческая запись",
        })
    .sort((first, second) =>
      (parseDate(second.createdAt)?.getTime() || 0) -
      (parseDate(first.createdAt)?.getTime() || 0),
    );
}

export default function AuditLog({ items, employeeProfiles }) {
  const [query, setQuery] = useState("");
  const [archiveYear, setArchiveYear] = useState("");
  const [archiveYears, setArchiveYears] = useState([]);
  const [archiveEvents, setArchiveEvents] = useState([]);
  const [archiveError, setArchiveError] = useState("");
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveYearsError, setArchiveYearsError] = useState("");
  const profilesByUsername = new Map(recordList(employeeProfiles).map((profile) => [
    String(profile.username || profile.id || ""),
    profile,
  ]));

  useEffect(() => {
    let active = true;
    apiGet("/api/db?auditArchive=years")
      .then((result) => {
        if (active) setArchiveYears(Array.isArray(result.years) ? result.years : []);
      })
      .catch((error) => {
        if (active) setArchiveYearsError(error.message);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!archiveYear) {
      setArchiveEvents([]);
      setArchiveError("");
      return undefined;
    }
    let active = true;
    setArchiveLoading(true);
    setArchiveError("");
    apiGet(`/api/db?auditArchive=year&year=${encodeURIComponent(archiveYear)}`)
      .then((result) => {
        if (active) setArchiveEvents(recordList(result.logs));
      })
      .catch((error) => {
        if (active) setArchiveError(error.message);
      })
      .finally(() => {
        if (active) setArchiveLoading(false);
      });
    return () => { active = false; };
  }, [archiveYear]);

  const events = normalizeEvents(archiveYear ? archiveEvents : items);
  const normalizedQuery = query.trim().toLowerCase();
  const visible = events.filter((event) => {
    if (!normalizedQuery) return true;
    const actorName = profilesByUsername.get(String(event.actor))?.name || event.actor || "";
    const fields = Array.isArray(event.changedFields) ? event.changedFields.join(" ") : "";
    const changes = Array.isArray(event.changes)
      ? event.changes.map((change) => `${change.field} ${change.before} ${change.after}`).join(" ")
      : "";
    return [
      actorName,
      event.actor,
      event.collectionLabel,
      event.recordLabel,
      event.action,
      fields,
      changes,
    ].join(" ").toLowerCase().includes(normalizedQuery);
  });
  const pagination = usePagination(visible);

  return (
    <>
      <div className="audit-toolbar">
        <label className="search">
          <span className="search-icon">⌕</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Найти действие, запись или пользователя"
          />
        </label>
        <label className="audit-year-select">
          <span>Период журнала</span>
          <select value={archiveYear} onChange={(event) => setArchiveYear(event.target.value)}>
            <option value="">Активный журнал</option>
            {archiveYears.map((year) => <option key={year} value={year}>{year} · архив</option>)}
          </select>
        </label>
        <small>Найдено: {visible.length}</small>
      </div>
      {archiveYearsError && <p className="audit-error">Не удалось загрузить список архивов: {archiveYearsError}</p>}
      {archiveError && <p className="audit-error">Не удалось открыть архив: {archiveError}</p>}
      {archiveLoading && <p className="audit-loading">Загружаем архив за {archiveYear}…</p>}
      <div className="audit-list">
        {!archiveLoading && pagination.items.map((event) => {
          const action = AUDIT_ACTION_LABELS[event.actionType] || {
            label: event.type === "audit" ? "Действие" : "Старый лог",
            className: "",
          };
          const actor = profilesByUsername.get(String(event.actor));
          const actorName = actor?.name || event.actor || "Пользователь неизвестен";
          const actorRole = ROLE_LABELS[event.actorRole] || event.actorRole;
          const timestamp = parseDate(event.createdAt);
          const changedFields = Array.isArray(event.changedFields)
            ? event.changedFields.filter((field) => typeof field === "string")
            : [];
          const changes = Array.isArray(event.changes)
            ? event.changes.filter((change) => change && typeof change.field === "string")
            : [];
          return (
            <article className="audit-card" key={event.id}>
              <div className="audit-card-heading">
                <div className="audit-card-title">
                  <span className={`audit-action ${action.className}`}>{action.label}</span>
                  <strong>{event.collectionLabel || event.collection || "История"}</strong>
                  <small>{event.recordLabel || `ID ${event.recordId || "—"}`}</small>
                </div>
                <time dateTime={event.createdAt || undefined}>
                  {timestamp
                    ? timestamp.toLocaleString("ru-RU", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "Время не указано"}
                </time>
              </div>
              <small className="audit-actor">
                {actorName}
                {actorRole
                  ? ` · ${actorRole}`
                  : event.type === "audit" ? " · Роль не указана" : ""}
              </small>
              {event.type !== "audit" ? (
                <small className="audit-fields">Сохранённая запись старого журнала</small>
              ) : changes.length ? (
                <ul className="audit-diff">
                  {changes.map((change, index) => (
                    <li key={`${change.field}-${index}`}>
                      <strong>{change.field}:</strong> {change.before || "—"} → {change.after || "—"}
                    </li>
                  ))}
                </ul>
              ) : (
                <small className="audit-fields">
                  {changedFields.length
                    ? `Изменённые поля: ${changedFields.join(", ")}`
                    : event.actionType === "deleted" ? "Запись удалена" : "Добавлена запись"}
                </small>
              )}
            </article>
          );
        })}
        {!archiveLoading && !visible.length && (
          <Empty
            title={events.length ? "Ничего не найдено" : archiveYear ? `Архив за ${archiveYear} пуст` : "Журнал пока пуст"}
            text={events.length
              ? "Попробуйте изменить поисковый запрос."
              : "Добавления, изменения и удаления появятся здесь."}
          />
        )}
      </div>
      <PaginationControls pagination={pagination} />
    </>
  );
}
