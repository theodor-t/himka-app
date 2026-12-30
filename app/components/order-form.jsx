"use client";

import { useState } from "react";
import { recordList } from "../lib/records.mjs";
import { amountToCents, centsToAmount, localDateTimeValue, money, parseDate } from "../lib/format.mjs";
import { getOrderPrice } from "../lib/finance-report.mjs";
import DatetimeField from "./datetime-field";

const ORDER_STATUS_OPTIONS = ["В ожидании", "В работе", "Готово", "Выдан", "Отменен", "Не пришел"];
function orderStatusOptions(status) { return status && !ORDER_STATUS_OPTIONS.includes(status) ? [status, ...ORDER_STATUS_OPTIONS] : ORDER_STATUS_OPTIONS; }

export default function OrderForm({ db, item, saving, onClose, onSave, createId }) {
  const initial = item?.presetCustomer ? {
    car: item.presetCustomer?.car || "",
    customerName: item.presetCustomer?.name || "",
    phone: item.presetCustomer?.phone || "",
  } : item ? {
    ...item,
    servicePrice: getOrderPrice(item) ?? "",
  } : {};
  const services = recordList(db.services);
  const serviceOptions = services.filter((service) =>
    service.archived !== true || service.name === initial.service,
  );
  const ledgerPaid = item?.id
    ? (db.incomes || [])
      .filter((income) =>
        String(income.orderId || income.clientId || "") === String(item.id) && income.voided !== true,
      )
      .reduce((sum, income) => sum + amountToCents(income.amount), 0)
    : amountToCents(item?.paidAmount);
  const initialStatus = item?.id
    ? ledgerPaid >= amountToCents(item.servicePrice) && ledgerPaid > 0
      ? "paid"
      : ledgerPaid > 0
        ? "partial"
        : "not_paid"
    : item?.paymentStatus || "not_paid";
  const [statusPayment, setStatusPayment] = useState(initialStatus);
  const [paidAmount, setPaidAmount] = useState(
    item?.id ? centsToAmount(ledgerPaid) : item?.paidAmount || "",
  );
  const [servicePrice, setServicePrice] = useState(
    initial.servicePrice == null ? "" : String(initial.servicePrice),
  );
  const submit = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const now = new Date();
    const totalCents = amountToCents(data.get("amount"));
    const explicitPaidCents = statusPayment === "paid"
      ? item?.id ? Math.max(totalCents, ledgerPaid) : totalCents
      : statusPayment === "partial"
        ? amountToCents(paidAmount)
        : 0;
    if (explicitPaidCents > totalCents && explicitPaidCents !== ledgerPaid) {
      window.alert("Оплаченная сумма не может быть больше стоимости заказа.");
      return;
    }
    const selectedStatus = String(data.get("status"));
    const value = {
      ...initial,
      id: initial.id || createId(),
      customerName: String(data.get("customerName")).trim(),
      car: String(data.get("car")).trim(),
      phone: String(data.get("phone")).trim(),
      service: String(data.get("service")).trim(),
      datetime: String(data.get("datetime")),
      servicePrice: centsToAmount(amountToCents(data.get("amount"))),
      paymentStatus: statusPayment,
      paidAmount: centsToAmount(explicitPaidCents),
      paymentExcluded: explicitPaidCents > 0 ? false : initial.paymentExcluded,
      status: selectedStatus,
      comment: String(data.get("comment")).trim(),
      windowId: initial.windowId || "",
      customerId: initial.customerId || "",
      vehicleId: initial.vehicleId || "",
      author: initial.author || "",
      createdAt: initial.createdAt || now.toISOString(),
    };
    onSave(value);
  };
  const selectService = (event) => {
    const service = serviceOptions.find((row) => row.name === event.target.value);
    setServicePrice(service ? String(service.price ?? "") : "");
  };
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <form className="sheet order-form" onSubmit={submit}>
        <div className="sheet-head">
          <div><p className="eyebrow">{initial.id ? "Редактирование" : "Новая запись"}</p><h2>Заказ / запись</h2></div>
          <button type="button" disabled={saving} onClick={onClose}>Закрыть</button>
        </div>
        <div className="form-grid">
          <label>Имя клиента<input name="customerName" autoComplete="name" defaultValue={initial.customerName || ""} placeholder="Имя и фамилия" required /></label>
          <label>Автомобиль<input name="car" defaultValue={initial.car || ""} placeholder="BMW M5" required /></label>
          <label>Телефон<input name="phone" type="tel" defaultValue={initial.phone || ""} placeholder="+373" /></label>
          <label>
            Услуга
            <select name="service" defaultValue={initial.service || ""} onChange={selectService}>
              <option value="">Выберите услугу</option>
              {initial.service && !serviceOptions.some((service) => service.name === initial.service) && (
                <option value={initial.service}>{initial.service} · не в каталоге</option>
              )}
              {serviceOptions.map((service) => (
                <option key={service.id} value={service.name}>
                  {service.name} · {money(service.price || 0)}{service.archived === true ? " · архив" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>Дата и время<DatetimeField name="datetime" defaultValue={localDateTimeValue(initial.datetime || new Date())} required /></label>
          <label>
            Цена услуги, MDL
            <input
              name="amount"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={servicePrice}
              onChange={(event) => setServicePrice(event.target.value)}
            />
            <small>Подставляется из каталога. Для этого заказа цену можно изменить сейчас или позже.</small>
          </label>
          <label>
            Статус заказа
            <select name="status" defaultValue={initial.status || "В ожидании"}>
              {orderStatusOptions(initial.status).map((status) => <option key={status}>{status}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="payment-picker">
          <legend>Оплата</legend>
          <button type="button" className={statusPayment === "paid" ? "active" : ""} onClick={() => setStatusPayment("paid")}>Оплачено</button>
          <button type="button" className={statusPayment === "partial" ? "active" : ""} onClick={() => setStatusPayment("partial")}>Частично</button>
          <button type="button" className={statusPayment === "not_paid" ? "active" : ""} onClick={() => setStatusPayment("not_paid")}>Не оплачено</button>
        </fieldset>
        {statusPayment === "partial" && (
          <label>Оплачено сейчас<input type="number" inputMode="decimal" min="0" step="0.01" value={paidAmount} onChange={(event) => setPaidAmount(event.target.value)} placeholder="Сумма предоплаты" /></label>
        )}
        <label>Комментарий<textarea name="comment" rows="3" defaultValue={initial.comment || ""} placeholder="Особенности работы" /></label>
        <button className="primary-button sticky-save" type="submit" disabled={saving}>{saving ? "Сохранение" : "Сохранить"}</button>
      </form>
    </div>
  );
}
