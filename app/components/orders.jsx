"use client";

import { useMemo, useState } from "react";
import { Empty, PaginationControls } from "./record-ui";
import { usePagination } from "../hooks/use-pagination";
import { dateTimeText, parseDate } from "../lib/format.mjs";
import { matchesOrderDate } from "../lib/order-filters.mjs";
import { buildWinbackRecipients, normalizePhoneForMessaging } from "../lib/messages.mjs";
import { money } from "../lib/format.mjs";

const ORDER_TABS = [
  ["today", "Сегодня"],
  ["work", "В работе"],
  ["done", "Готово"],
  ["debts", "Долги"],
  ["cancelled", "Отменены"],
];
const ORDER_STATUS_OPTIONS = [
  "В ожидании",
  "В работе",
  "Готово",
  "Выдан",
  "Отменен",
  "Не пришел",
];

function orderStatusOptions(status) {
  return status && !ORDER_STATUS_OPTIONS.includes(status)
    ? [status, ...ORDER_STATUS_OPTIONS]
    : ORDER_STATUS_OPTIONS;
}

function isDone(status) {
  return ["Выполнено", "Готов", "Готово", "Выдан"].includes(status);
}

function isWork(status) {
  return ["В работе", "Выполняется", "Принят"].includes(status);
}

function localDateKey(dateValue) {
  const date = parseDate(dateValue);
  if (!date) return "";
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export default function Orders({
  db,
  allOrders,
  appointments,
  orderTab,
  setOrderTab,
  openForm,
  openReminder,
  changeStatus,
  remove,
  markDebtPaid,
  saving,
  StatusDotComponent,
  OrderPhoneComponent,
}) {
  const [searchText, setSearchText] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [sortOrder, setSortOrder] = useState("asc");
  const todayDateKey = localDateKey(new Date());

  const rows = useMemo(() => {
    let sourceRows;
    if (orderTab === "today") sourceRows = appointments;
    else if (orderTab === "work") sourceRows = appointments.filter((item) => isWork(item.status));
    else if (orderTab === "done") sourceRows = appointments.filter((item) => isDone(item.status));
    else if (orderTab === "cancelled") {
      sourceRows = allOrders.filter((item) => ["Отменен", "Не пришел"].includes(item.status));
    } else {
      sourceRows = (db.debts || [])
        .filter((item) => !item.paid && item.voided !== true)
        .map((debt) => {
          const linkedOrder = allOrders.find((item) =>
            String(item.id) === String(debt.orderId || debt.clientId),
          ) || null;
          return {
            ...debt,
            car: linkedOrder?.car || "Клиент",
            phone: linkedOrder?.phone || "",
            service: linkedOrder?.service || "",
            datetime: linkedOrder?.datetime || "",
            linkedOrder,
          };
        });
    }

    const normalizedSearch = searchText.trim().toLocaleLowerCase("ru");
    const filteredRows = sourceRows.filter((item) => {
      const matchesSearch = !normalizedSearch || [
        item.customerName,
        item.car,
        item.phone,
        item.service,
        item.comment,
      ].some((value) => String(value || "").toLocaleLowerCase("ru").includes(normalizedSearch));
      const rowDate = orderTab === "debts" ? item.date : item.datetime || item.date;
      return matchesSearch && matchesOrderDate(rowDate, orderTab, filterDate, todayDateKey);
    });
    const direction = sortOrder === "asc" ? 1 : -1;
    return filteredRows.sort((first, second) => {
      const firstDate = parseDate(orderTab === "debts" ? first.date : first.datetime)?.getTime() || 0;
      const secondDate = parseDate(orderTab === "debts" ? second.date : second.datetime)?.getTime() || 0;
      return (firstDate - secondDate) * direction;
    });
  }, [allOrders, appointments, db.debts, filterDate, orderTab, searchText, sortOrder, todayDateKey]);
  const pagination = usePagination(rows);
  const winbackRecipients = useMemo(
    () => buildWinbackRecipients(db.customers || [], allOrders),
    [allOrders, db.customers],
  );
  const dateFilterLabel = filterDate
    ? new Date(`${filterDate}T12:00:00`).toLocaleDateString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "Любая дата";

  return (
    <>
      <div className="segments order-segments">
        {ORDER_TABS.map(([id, label]) => (
          <button key={id} type="button" className={orderTab === id ? "active" : ""} onClick={() => setOrderTab(id)}>{label}</button>
        ))}
      </div>
      <div className="order-filters">
        <label className="search">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input type="search" aria-label="Поиск заказов" placeholder="Имя, автомобиль, телефон, услуга" value={searchText} onChange={(event) => setSearchText(event.target.value)} />
        </label>
        <label className="order-filter-field">
          <span>Дата</span>
          <span className="order-date-control">
            <span>{dateFilterLabel}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2.5" /><path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" /></svg>
            <input type="date" aria-label="Фильтр заказов по дате" value={filterDate} onChange={(event) => setFilterDate(event.target.value)} />
          </span>
        </label>
        <label className="order-filter-field">
          <span>Порядок</span>
          <select aria-label="Порядок сортировки" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}>
            <option value="asc">Сначала ранние</option>
            <option value="desc">Сначала поздние</option>
          </select>
        </label>
      </div>
      <div className="card-list">
        {pagination.items.map((item) => {
          const reminderSource = item.linkedOrder || item;
          const appointmentDate = parseDate(reminderSource.datetime);
          const reminderKind = isDone(reminderSource.status) ||
            ["Отменен", "Не пришел"].includes(reminderSource.status) ||
            !appointmentDate ||
            appointmentDate.getTime() < Date.now()
            ? "winback"
            : "appointment";
          const matchingWinback = reminderKind === "winback"
            ? winbackRecipients.find((recipient) =>
                (reminderSource.customerId && String(recipient.customerId) === String(reminderSource.customerId)) ||
                (reminderSource.phone && normalizePhoneForMessaging(recipient.phone) === normalizePhoneForMessaging(reminderSource.phone)),
              )
            : null;
          const contactRecipient = reminderKind === "winback"
            ? matchingWinback || { ...reminderSource, name: reminderSource.customerName || "", lastVisit: "" }
            : { ...reminderSource, name: reminderSource.customerName || "" };
          return (
            <article className="order-card" key={item.id}>
              <div className="card-main" onClick={() => orderTab === "debts" ? item.linkedOrder && openForm(item.linkedOrder) : openForm(item)}>
                <StatusDotComponent status={item.status} />
                <div className="order-details">
                  <h3>{item.car || "Клиент"}</h3>
                  <p>{item.service || item.comment || (orderTab === "debts" ? "Долг" : "Услуга не указана")}{" · "}{dateTimeText(item.datetime || item.date)}</p>
                  <OrderPhoneComponent phone={item.phone} car={item.car} onReminder={() => openReminder(reminderKind, {
                    ...contactRecipient,
                    reminderId: contactRecipient.id,
                    phone: item.phone || contactRecipient.phone,
                  })} />
                </div>
              </div>
              <div className="card-side">
                <strong>{money(orderTab === "debts" ? item.amount : item.servicePrice || 0)}</strong>
                {orderTab === "debts"
                  ? <button type="button" className="small-button" disabled={saving} onClick={() => markDebtPaid(item)}>{saving ? "Сохранение..." : "Оплачен"}</button>
                  : <>
                      <select className="status-select" disabled={saving} value={item.status || "В ожидании"} onChange={(event) => changeStatus(item, event.target.value)}>
                        {orderStatusOptions(item.status).map((status) => <option key={status}>{status}</option>)}
                      </select>
                      <button type="button" className="order-delete" disabled={saving} onClick={() => remove(item)}>Удалить</button>
                    </>}
              </div>
            </article>
          );
        })}
        {!rows.length && <Empty title="Нет записей" text="Измените фильтр или выберите другой раздел." />}
      </div>
      <PaginationControls pagination={pagination} />
    </>
  );
}
