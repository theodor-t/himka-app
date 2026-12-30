"use client";

import { useMemo, useState } from "react";
import { Empty, PaginationControls } from "./record-ui";
import { usePagination } from "../hooks/use-pagination";
import { recordList } from "../lib/records.mjs";
import { amountToCents, centsToAmount, dateTimeText, money, parseDate } from "../lib/format.mjs";
import { getOrderPrice } from "../lib/finance-report.mjs";
import { buildWinbackRecipients, findLastVisit, findNextAppointment, normalizePhoneForMessaging } from "../lib/messages.mjs";

export default function Customers({
  db,
  query,
  setQuery,
  openForm,
  openReminder,
  saveProfile,
  saving,
  OrderPhoneComponent,
}) {
  const clients = recordList(db.clients);
  const customers = recordList(db.customers);
  const winbackRecipients = useMemo(
    () => buildWinbackRecipients(customers, clients),
    [clients, customers],
  );
  const [sort, setSort] = useState("recent");
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const normalized = query.trim().toLowerCase();
  const legacyCustomers = clients
    .filter((item) => item.customerId && !customers.some((customer) => String(customer.id) === String(item.customerId)))
    .map((item) => ({ id: item.customerId, name: item.customerName || "", phone: item.phone || "", car: item.car || "", legacy: true }));
  const legacyWithoutId = clients
    .filter((item) => !item.customerId)
    .map((item) => ({ id: `legacy:${item.phone || item.id}`, name: item.customerName || "", phone: item.phone || "", car: item.car || "", legacy: true }));
  const allCustomers = [...customers, ...legacyCustomers, ...legacyWithoutId]
    .filter((customer, index, rows) => rows.findIndex((row) => String(row.id) === String(customer.id)) === index);
  const customerMetrics = (customer) => {
    const history = clients.filter((item) =>
      (customer.id && String(item.customerId || "") === String(customer.id)) ||
      (customer.phone &&
        normalizePhoneForMessaging(item.phone) === normalizePhoneForMessaging(customer.phone)) ||
      (customer.legacy && item.id === String(customer.id).replace("legacy:", "")),
    );
    const historyIds = new Set(history.map((item) => String(item.id)));
    const paidCents = recordList(db.incomes)
      .filter((income) => {
        if (income.voided === true) return false;
        if (String(income.clientId) === String(customer.id)) return true;
        if (historyIds.has(String(income.clientId))) return true;
        if (customer.phone && String(income.clientPhone || "") === customer.phone) return true;
        if (income.orderId && historyIds.has(String(income.orderId))) return true;
        if (income.debtId) {
          const debt = recordList(db.debts).find((row) => String(row.id) === String(income.debtId));
          return debt &&
            (String(debt.clientId) === String(customer.id) ||
              historyIds.has(String(debt.clientId)));
        }
        return false;
      })
      .reduce((sum, income) => sum + amountToCents(income.amount), 0);
    const incomes = recordList(db.incomes);
    const debts = recordList(db.debts);
    const debtCents = history.reduce((sum, visit) => {
      if (visit.paymentExcluded === true) return sum;
      const visitPaid = incomes
        .filter((income) =>
          income.voided !== true &&
          (String(income.orderId || "") === String(visit.id) ||
            String(income.clientId || "") === String(visit.id)),
        )
        .reduce((total, income) => total + amountToCents(income.amount), 0);
      const quotedBalance = Math.max(0, amountToCents(visit.servicePrice) - visitPaid);
      const recordedBalance = debts
        .filter((debt) =>
          !debt.paid && debt.voided !== true &&
          String(debt.orderId || debt.clientId || "") === String(visit.id),
        )
        .reduce((total, debt) => total + amountToCents(debt.amount), 0);
      return sum + Math.max(quotedBalance, recordedBalance);
    }, 0);
    const linkedVisitIds = new Set(history.map((visit) => String(visit.id)));
    const customerDebt = debts
      .filter((debt) =>
        !debt.paid && debt.voided !== true &&
        String(debt.clientId || "") === String(customer.id) &&
        !linkedVisitIds.has(String(debt.orderId || debt.clientId || "")),
      )
      .reduce((sum, debt) => sum + amountToCents(debt.amount), 0);
    const lastVisitRecord = findLastVisit(history);
    const lastVisit = lastVisitRecord ? parseDate(lastVisitRecord.datetime) : null;
    const vehicles = [...new Set([
      ...history.map((item) => item.car).filter(Boolean),
      ...(recordList(db.vehicles).filter((vehicle) =>
        String(vehicle.customerId) === String(customer.id),
      ).map((vehicle) => vehicle.makeModel || vehicle.name).filter(Boolean)),
    ])];
    const historyName = history.find((visit) => String(visit.customerName || "").trim())?.customerName || "";
    return {
      history,
      paidCents,
      debtCents: debtCents + customerDebt,
      lastVisit,
      vehicles,
      displayName: customer.name || historyName,
    };
  };
  const matching = allCustomers.filter((customer) =>
    !normalized ||
    `${customer.name || ""} ${customer.phone || ""} ${customerMetrics(customer).vehicles.join(" ")}`
      .toLowerCase()
      .includes(normalized),
  );
  const openCustomerReminder = (customer) => {
    const metrics = customerMetrics(customer);
    const now = new Date();
    const upcomingVisit = findNextAppointment(metrics.history, now);

    setSelectedCustomer(null);
    if (upcomingVisit) {
      openReminder("appointment", {
        ...upcomingVisit,
        reminderId: upcomingVisit.id,
        name: metrics.displayName || upcomingVisit.customerName || "",
        phone: customer.phone || upcomingVisit.phone || "",
      });
      return;
    }

    const lastVisit = findLastVisit(metrics.history, now);
    const hasCustomerRecord = customers.some((item) => String(item.id) === String(customer.id));
    const hasLinkedVisits = metrics.history.some((item) => String(item.customerId || "") === String(customer.id));
    const phoneKey = normalizePhoneForMessaging(customer.phone);
    const winbackId = hasCustomerRecord || hasLinkedVisits
      ? `customer:${customer.id}`
      : phoneKey
        ? `phone:${phoneKey}`
        : "";
    const winbackRecipient = winbackRecipients.find((item) => item.id === winbackId);
    const recipientId = winbackRecipient?.id || winbackId || String(customer.id);
    openReminder("winback", {
      ...winbackRecipient,
      id: recipientId,
      reminderId: recipientId,
      customerId: customer.id,
      name: metrics.displayName || "",
      car: lastVisit?.car || metrics.vehicles[0] || "",
      phone: customer.phone || lastVisit?.phone || "",
      lastVisit: winbackRecipient?.lastVisit || lastVisit?.datetime || "",
    });
  };
  const visible = [...matching].sort((first, second) => {
    const firstMetrics = customerMetrics(first);
    const secondMetrics = customerMetrics(second);
    if (sort === "earned") return secondMetrics.paidCents - firstMetrics.paidCents;
    if (sort === "debt") return secondMetrics.debtCents - firstMetrics.debtCents;
    return (secondMetrics.lastVisit?.getTime() || 0) - (firstMetrics.lastVisit?.getTime() || 0);
  });
  const pagination = usePagination(visible);

  return (
    <>
      <div className="customer-toolbar">
        <label className="search">
          <span className="search-icon">⌕</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по имени, телефону или авто" />
        </label>
        <select className="customer-sort" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Сортировка клиентов">
          <option value="recent">Недавние</option>
          <option value="earned">Больше заработано</option>
          <option value="debt">Должники</option>
        </select>
      </div>
      <div className="card-list customer-list">
        {pagination.items.map((customer) => {
          const metrics = customerMetrics(customer);
          const { history, paidCents, debtCents, lastVisit, vehicles, displayName } = metrics;
          const lastVisitText = lastVisit
            ? lastVisit.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" })
            : "Нет визитов";
          const last = history
            .slice()
            .sort((first, second) =>
              (parseDate(second.datetime)?.getTime() || 0) - (parseDate(first.datetime)?.getTime() || 0),
            )[0];
          const hasCustomerRecord = customers.some((item) => String(item.id) === String(customer.id));
          const hasLinkedVisits = history.some((item) => String(item.customerId || "") === String(customer.id));
          const phoneKey = normalizePhoneForMessaging(customer.phone);
          const winbackId = hasCustomerRecord || hasLinkedVisits
            ? `customer:${customer.id}`
            : phoneKey
              ? `phone:${phoneKey}`
              : "";
          const winbackRecipient = winbackRecipients.find((item) => item.id === winbackId);
          const contactRecipient = winbackRecipient || {
            id: winbackId || String(customer.id),
            name: displayName || "",
            car: last?.car || vehicles[0] || "",
            phone: customer.phone || last?.phone || "",
            lastVisit: "",
          };
          const contactPhone = customer.phone || contactRecipient.phone || last?.phone || "";
          return (
            <article className="customer-card" key={customer.id}>
              <button
                type="button"
                className="customer-open"
                aria-label={`Карточка клиента: ${displayName || customer.phone || ""}`}
                aria-haspopup="dialog"
                aria-expanded={String(selectedCustomer?.id) === String(customer.id)}
                onClick={() => setSelectedCustomer(customer)}
              >
                <div className="customer-main">
                  <div className="customer-avatar">{(displayName || customer.phone || "К").slice(0, 1).toUpperCase()}</div>
                  <div>
                    <h3>{displayName || "Имя не указано"}</h3>
                    {contactPhone
                      ? <span className="customer-phone">{contactPhone}</span>
                      : <span className="customer-phone">Телефон не указан</span>}
                    {vehicles.length > 0 && <p className="customer-cars">{vehicles.join(" · ")}</p>}
                  </div>
                </div>
                <div className="customer-meta">
                  <strong>{money(centsToAmount(paidCents))}</strong>
                  <small>{history.length} визитов · {lastVisitText}</small>
                  {debtCents > 0 && <strong className="debt">Долг {money(centsToAmount(debtCents))}</strong>}
                </div>
              </button>
              <OrderPhoneComponent
                phone={contactPhone}
                car={last?.car || vehicles[0] || customer.name || ""}
                showPhone={false}
                onReminder={() => openCustomerReminder(customer)}
              />
            </article>
          );
        })}
        {!visible.length && <Empty title="Клиентов нет" text="Измените запрос или добавьте запись." />}
      </div>
      <PaginationControls pagination={pagination} />
      {selectedCustomer && (
        <CustomerDialog
          key={String(selectedCustomer.id)}
          customer={selectedCustomer}
          metrics={customerMetrics(selectedCustomer)}
          saving={saving}
          onClose={() => setSelectedCustomer(null)}
          onSave={(name, phone) => saveProfile(selectedCustomer, name, phone)}
          onSaved={(id, name, phone) => setSelectedCustomer((current) => ({
            ...current,
            id,
            name,
            phone,
            legacy: false,
          }))}
          onOpenOrder={(visit) => {
            setSelectedCustomer(null);
            openForm(visit);
          }}
          onRepeat={(draft) => {
            setSelectedCustomer(null);
            openForm(draft);
          }}
          onReminder={() => openCustomerReminder(selectedCustomer)}
        />
      )}
    </>
  );
}

function CustomerDialog({ customer, metrics, saving, onClose, onSave, onSaved, onOpenOrder, onRepeat, onReminder }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(metrics.displayName || customer.name || "");
  const [phone, setPhone] = useState(customer.phone || "");
  const history = metrics.history.slice().sort((first, second) =>
    (parseDate(second.datetime)?.getTime() || 0) - (parseDate(first.datetime)?.getTime() || 0),
  );
  const pagination = usePagination(history);
  const lastVisit = findLastVisit(history);

  const submit = async (event) => {
    event.preventDefault();
    const customerId = await onSave(name, phone);
    if (!customerId) return;
    setEditing(false);
    onSaved(customerId, name.trim(), phone.trim());
  };

  return (
    <div
      className="modal-backdrop customer-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}
    >
      <section className="sheet customer-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-dialog-title">
        <div className="sheet-head">
          <div>
            <p className="eyebrow">Карточка клиента</p>
            <h2 id="customer-dialog-title">{name.trim() || "Новый клиент"}</h2>
          </div>
          <button type="button" disabled={saving} onClick={onClose}>Закрыть</button>
        </div>
        <div className="customer-dialog-summary">
          <div><span>Телефон</span><strong>{customer.phone || "Не указан"}</strong></div>
          <div><span>Автомобили</span><strong>{metrics.vehicles.join(" · ") || "Пока не указаны"}</strong></div>
          <div><span>Оплачено</span><strong>{money(centsToAmount(metrics.paidCents))}</strong></div>
          <div><span>Долг</span><strong>{money(centsToAmount(metrics.debtCents))}</strong></div>
        </div>
        <div className="customer-dialog-actions">
          <button type="button" className="secondary-button" disabled={saving} onClick={() => setEditing((current) => !current)}>
            {editing ? "Отменить изменение" : "Изменить карточку"}
          </button>
          <button type="button" className="secondary-button" onClick={onReminder}>Напомнить</button>
        </div>
        {editing && (
          <form className="customer-edit-form" onSubmit={submit}>
            <label>
              Имя клиента
              <input value={name} onChange={(event) => setName(event.target.value)} required autoComplete="name" />
            </label>
            <label>
              Телефон
              <input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" />
            </label>
            <button className="primary-button" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Сохранить карточку"}
            </button>
          </form>
        )}
        <section className="customer-history">
          <div className="customer-history-heading">
            <div>
              <h3>История визитов</h3>
              <small>{metrics.history.length} визитов · последний: {lastVisit ? dateTimeText(lastVisit.datetime) : "нет"}</small>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() => onRepeat({
                customerId: customer.id,
                customerName: customer.name || "",
                car: lastVisit?.car || metrics.vehicles[0] || "",
                phone: customer.phone || lastVisit?.phone || "",
                service: lastVisit?.service || "",
                servicePrice: lastVisit?.servicePrice || "",
                comment: lastVisit?.comment || "",
              })}
            >
              Повторная запись
            </button>
          </div>
          {pagination.items.map((visit) => (
            <button className="customer-visit" type="button" key={visit.id} onClick={() => onOpenOrder(visit)}>
              <strong>{visit.car || "Автомобиль"}</strong>
              <span>{dateTimeText(visit.datetime)} · {visit.service || "Услуга"}</span>
              <small>{money(getOrderPrice(visit) ?? 0)}</small>
            </button>
          ))}
          {!history.length && <p>Визитов пока нет</p>}
          <PaginationControls pagination={pagination} />
        </section>
      </section>
    </div>
  );
}
