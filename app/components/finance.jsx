"use client";

import { useState } from "react";
import { Empty, PaginationControls } from "./record-ui";
import { usePagination } from "../hooks/use-pagination";
import { recordList } from "../lib/records.mjs";
import { amountToCents, centsToAmount, dateTimeText, money, parseDate } from "../lib/format.mjs";
import { calculateCashFlow, calculateNetProfitCents, getOrderPrice } from "../lib/finance-report.mjs";
import { normalizePhoneForMessaging } from "../lib/messages.mjs";

export default function Finance({
  db,
  upsert,
  remove,
  saving,
  openOrder,
  canReset,
  onReset,
  createId,
  isDoneStatus,
  MetricComponent,
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [period, setPeriod] = useState("all");
  const incomeRows = recordList(db.incomes);
  const expenseRows = recordList(db.expenses);
  const withdrawalRows = recordList(db.withdrawals);
  const orders = recordList(db.clients);
  const debts = recordList(db.debts);
  const customers = recordList(db.customers);
  const customersById = new Map(customers.map((item) => [String(item.id), item]));
  const customersByPhone = new Map(customers
    .map((item) => [normalizePhoneForMessaging(item.phone), item])
    .filter(([phone]) => phone));
  const ordersById = new Map(orders.map((item) => [String(item.id), item]));
  const periodFilter = (item) => {
    if (period === "all") return true;
    const date = parseDate(item.date || item.datetime);
    if (!date) return String(item.periodKey || "").startsWith(period);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    return key === period;
  };
  const incomes = incomeRows.filter((item) => item.voided !== true && periodFilter(item));
  const expenses = expenseRows.filter((item) => item.voided !== true && periodFilter(item));
  const withdrawals = withdrawalRows.filter((item) => item.voided !== true && periodFilter(item));
  const cashFlow = calculateCashFlow({ incomes, expenses, withdrawals });
  const debt = debts
    .filter((item) => !item.paid && item.voided !== true)
    .reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const completedOrders = orders
    .filter((item) => item.financeExcluded !== true && isDoneStatus(item.status) && periodFilter(item))
    .sort((first, second) =>
      (parseDate(second.datetime)?.getTime() || 0) - (parseDate(first.datetime)?.getTime() || 0),
    )
    .map((item) => {
      const orderPrice = getOrderPrice(item);
      return {
        ...item,
        reportPrice: orderPrice,
        priceKnown: orderPrice !== null,
      };
    });
  const completedPagination = usePagination(completedOrders);
  const calculatedOrders = completedOrders.filter((item) => item.priceKnown);
  const uncalculatedOrders = completedOrders.length - calculatedOrders.length;
  const orderRevenueCents = calculatedOrders.reduce(
    (sum, item) => sum + amountToCents(item.reportPrice),
    0,
  );
  const netProfitCents = calculateNetProfitCents({
    orderRevenueCents,
    expenseCents: cashFlow.expenseCents,
    incompleteOrderCount: uncalculatedOrders,
  });
  const periodKeys = [...new Set([
    ...[...incomeRows, ...expenseRows, ...withdrawalRows, ...orders
      .filter((item) => item.financeExcluded !== true)].map((item) => {
      const date = parseDate(item.date || item.datetime);
      return date
        ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
        : String(item.periodKey || "");
    }).filter(Boolean),
  ])].sort((first, second) => second.localeCompare(first));
  const saveTransaction = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const collection = editing?.collection || String(data.get("collection"));
    if (!["expenses", "withdrawals"].includes(collection)) return;
    const amount = amountToCents(data.get("amount"));
    if (amount <= 0) return;
    const selectedDate = String(data.get("date") || "");
    const transactionDate = selectedDate
      ? new Date(`${selectedDate}T12:00:00`).toISOString()
      : new Date().toISOString();
    const createdAt = editing?.id ? editing.createdAt : new Date().toISOString();
    const item = {
      ...editing,
      id: editing?.id || createId(),
      amount: centsToAmount(amount),
      date: transactionDate,
      periodKey: selectedDate.slice(0, 7),
      category: String(data.get("category") || ""),
      comment: String(data.get("comment") || ""),
      paymentMethod: "cash",
      ...(createdAt ? { createdAt } : {}),
    };
    upsert(collection, item, editing).then((saved) => {
      if (!saved) return;
      setOpen(false);
      setEditing(null);
    });
  };
  const operations = [
    ...incomes.map((item) => {
      const linkedDebt = debts.find((debtItem) =>
        String(debtItem.id) === String(item.debtId),
      );
      const orderId = item.orderId || linkedDebt?.orderId || item.clientId || linkedDebt?.clientId;
      const order = ordersById.get(String(orderId || "")) || null;
      const customer = customersById.get(String(order?.customerId || item.customerId || item.clientId || "")) ||
        customersByPhone.get(normalizePhoneForMessaging(item.phone || item.clientPhone)) ||
        null;
      const person = customer?.name || order?.customerName || "";
      const details = order
        ? [
            `Клиент: ${person || "имя не указано"}`,
            order.car && order.car !== person ? `Авто: ${order.car}` : "",
            order.service || "",
            order.phone ? `Телефон: ${order.phone}` : "",
          ].filter(Boolean).join(" · ")
        : [
            person ? `Клиент: ${person}` : "",
            item.phone || item.clientPhone ? `Телефон: ${item.phone || item.clientPhone}` : "",
            "Заказ не привязан",
          ].filter(Boolean).join(" · ");
      return {
        ...item,
        collection: "incomes",
        type: amountToCents(item.amount) < 0
          ? "Возврат / корректировка оплаты"
          : order
            ? "Оплата за заказ"
            : "Поступление",
        details,
        linkedOrder: order,
      };
    }),
    ...expenses.map((item) => ({ ...item, collection: "expenses", type: "Расход" })),
    ...withdrawals.map((item) => ({ ...item, collection: "withdrawals", type: "Изъятие владельцем" })),
  ].sort((first, second) =>
    (parseDate(second.date || second.datetime)?.getTime() || 0) -
      (parseDate(first.date || first.datetime)?.getTime() || 0),
  );
  const operationPagination = usePagination(operations);
  const dateInputValue = (value) => {
    const date = parseDate(value);
    if (!date) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const selectedPeriodLabel = period === "all"
    ? "за всё время"
    : new Date(`${period}-01T12:00:00`).toLocaleDateString("ru-RU", {
        month: "long",
        year: "numeric",
      });
  return (
    <>
      <label className="finance-period">
        Отчёт за период
        <select value={period} onChange={(event) => setPeriod(event.target.value)}>
          <option value="all">Всё время</option>
          {periodKeys.map((key) => (
            <option key={key} value={key}>
              {new Date(`${key}-01T12:00:00`).toLocaleDateString("ru-RU", { month: "long", year: "numeric" })}
            </option>
          ))}
        </select>
      </label>
      <section className="finance-section">
        <div className="finance-section-heading">
          <h2>Движение денег</h2>
          <small>Касса = получено − расходы − снятия владельца</small>
        </div>
        <div className="metric finance-balance">
          <span>Остаток кассы</span>
          <strong>{money(centsToAmount(cashFlow.cashCents))}</strong>
          <small>Период: {selectedPeriodLabel}; долги клиентов в кассу не входят.</small>
        </div>
        <div className="metrics finance-support-metrics">
          <MetricComponent
            label="Получено от клиентов"
            value={money(centsToAmount(cashFlow.receivedCents))}
            description={`Оплаты ${selectedPeriodLabel}`}
          />
          <MetricComponent
            label="Расходы"
            value={money(centsToAmount(cashFlow.expenseCents))}
            description={`Записанные расходы ${selectedPeriodLabel}`}
          />
          <MetricComponent
            label="Снято владельцем"
            value={money(centsToAmount(cashFlow.withdrawalCents))}
            description="Снятие не уменьшает прибыль"
          />
          <MetricComponent
            label="Долги сейчас"
            value={money(centsToAmount(debt))}
            description="Все открытые долги клиентов"
          />
        </div>
      </section>
      <section className="finance-section">
        <div className="finance-section-heading">
          <h2>Выручка с завершённых заказов</h2>
          <small>Закупки расходников добавляйте отдельно в раздел «Расходы».</small>
        </div>
        <div className="finance-profit-grid">
          <section className="profit-card">
            <span>Стоимость завершённых услуг</span>
            <strong>
              {completedOrders.length === 0
                ? money(0)
                : uncalculatedOrders > 0
                  ? calculatedOrders.length > 0 ? "Частично" : "Не рассчитана"
                  : money(centsToAmount(orderRevenueCents))}
            </strong>
            <small>Сумма цен услуг по завершённым заказам. Складские расходники здесь не учитываются.</small>
            <small>
              Учтено {calculatedOrders.length} из {completedOrders.length} заказов за период.
              Это записи заказов, а не количество разных машин.
              {calculatedOrders.length > 0 && uncalculatedOrders > 0
                ? ` Частичная сумма: ${money(centsToAmount(orderRevenueCents))}.`
                : ""}
            </small>
            {uncalculatedOrders > 0 && (
              <small className="finance-warning">
                Ещё {uncalculatedOrders} заказов не учтены: укажи цену услуги в заказе.
              </small>
            )}
          </section>
          <section className="profit-card net-profit-card">
            <span>Чистая прибыль</span>
            <strong>
              {netProfitCents === null ? "Не рассчитана" : money(centsToAmount(netProfitCents))}
            </strong>
            <small>
              Прибыль с заказов минус общие расходы {selectedPeriodLabel}. Снятия владельца прибыль не уменьшают.
            </small>
            {uncalculatedOrders > 0 && (
              <small className="finance-warning">
                Итог пока не показан: {uncalculatedOrders} из {completedOrders.length} заказов требуют данных.
                Поэтому расходы не вычитаются из нулевой суммы и не отображаются как ложный убыток.
              </small>
            )}
          </section>
        </div>
      </section>
      <div className="finance-actions">
        <button className="primary-button" type="button" onClick={() => { setEditing({ collection: "expenses" }); setOpen(true); }}>+ Добавить расход</button>
        <button className="secondary-button" type="button" onClick={() => { setEditing({ collection: "withdrawals" }); setOpen(true); }}>+ Изъятие владельцем</button>
      </div>
      {canReset && (
        <section className="finance-reset">
          <button type="button" className="danger-button" disabled={saving} onClick={onReset}>
            {saving ? "Обнуляю..." : "Начать учёт с нуля"}
          </button>
          <small>Клиенты и история заказов сохранятся. Финансовые записи будут очищены.</small>
        </section>
      )}
      <section className="machine-profit-list">
        <div className="finance-list-head">
          <h2>Завершённые заказы</h2>
          <small>{completedOrders.length} за выбранный период</small>
        </div>
        {completedPagination.items.map((order) => {
          return (
            <article key={order.id}>
              <div>
                <strong>{order.car || "Автомобиль"}</strong>
                <small>{order.service || "Услуга не указана"} · {dateTimeText(order.datetime)}</small>
                {!order.priceKnown && <small>Нужно указать цену услуги</small>}
              </div>
              <div className="machine-profit-values">
                <small>{order.priceKnown ? `Цена: ${money(order.reportPrice)}` : "Цена не указана"}</small>
                <strong>
                  {order.priceKnown ? money(order.reportPrice) : "Выручка не рассчитана"}
                </strong>
                <button type="button" className="text-button" onClick={() => openOrder(order)}>Открыть заказ</button>
              </div>
            </article>
          );
        })}
        {!completedOrders.length && <p className="finance-empty">Нет выполненных заказов за выбранный период.</p>}
      </section>
      <PaginationControls pagination={completedPagination} />
      <div className="finance-history">
        <h2>Все операции</h2>
        <section className="operation-list">
          {operationPagination.items.map((item) => (
            <article key={item.id}>
              <div>
                <strong>{item.type}</strong>
                <small>{parseDate(item.date || item.datetime)?.toLocaleDateString("ru-RU") || "Дата не указана"}</small>
                {item.details && <small>{item.details}</small>}
                {item.collection !== "incomes" && <small>Категория: {item.category || "не указана"}</small>}
                {item.comment && <small>{item.comment}</small>}
              </div>
              <strong className={
                item.collection === "incomes"
                  ? amountToCents(item.amount) < 0 ? "operation-negative" : "operation-income"
                  : "operation-negative"
              }>
                {item.collection === "incomes" && amountToCents(item.amount) >= 0 ? "+" : "−"}
                {money(Math.abs(Number(item.amount) || 0))}
              </strong>
              {item.linkedOrder && (
                <button type="button" className="text-button finance-open-order" onClick={() => openOrder(item.linkedOrder)}>
                  Открыть заказ
                </button>
              )}
              {item.collection !== "incomes" && (
                <div className="operation-actions">
                  <button type="button" onClick={() => { setEditing({ ...item }); setOpen(true); }}>Изменить</button>
                  <button type="button" className="order-delete" onClick={() => remove(item.collection, item)}>Удалить</button>
                </div>
              )}
            </article>
          ))}
          {!operations.length && <Empty title="Нет операций" text="Оплаты, расходы и изъятия появятся здесь." />}
        </section>
        <PaginationControls pagination={operationPagination} />
      </div>
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
          <form className="sheet" onSubmit={saveTransaction}>
            <div className="sheet-head">
              <h2>{editing?.id ? "Редактировать операцию" : editing?.collection === "withdrawals" ? "Новое изъятие владельцем" : "Новый расход"}</h2>
              <button type="button" onClick={() => { setOpen(false); setEditing(null); }}>Закрыть</button>
            </div>
            {!editing?.id && (
              <label>Тип<select name="collection" defaultValue={editing?.collection || "expenses"}>
                <option value="expenses">Расход</option>
                <option value="withdrawals">Изъятие владельца</option>
              </select></label>
            )}
            <label>Дата<input name="date" type="date" defaultValue={dateInputValue(editing?.date) || dateInputValue(new Date())} required /></label>
            <label>Сумма<input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" defaultValue={editing?.amount ?? ""} required /></label>
            <label>Категория<input name="category" defaultValue={editing?.category || ""} /></label>
            <label>Комментарий<textarea name="comment" rows="3" defaultValue={editing?.comment || ""} /></label>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : editing?.id ? "Сохранить изменения" : "Сохранить"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
