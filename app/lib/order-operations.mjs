import { amountToCents, centsToAmount, parseRecordDate } from "./finance.mjs";
import { buildCustomerVisitOperations } from "./customer-operations.mjs";

function expected(existing) {
  return {
    expectedRevision: existing?.revision,
    expectedUpdatedAt: existing?.updatedAt,
  };
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function buildOrderOperations({ item, editing, database, now = new Date() }) {
  const customerLink = buildCustomerVisitOperations({ item, database, now });
  const totalCents = amountToCents(item.servicePrice);
  const paidCents = amountToCents(item.paidAmount);
  const priorPayments = (database.incomes || []).filter((income) =>
    String(income.orderId || income.clientId || "") === String(item.id) && income.voided !== true,
  );
  const recordedCents = priorPayments.reduce((sum, income) => sum + amountToCents(income.amount), 0);
  if (paidCents > totalCents && paidCents !== recordedCents) {
    throw new Error("Оплаченная сумма не может быть больше стоимости заказа.");
  }

  const order = { ...customerLink.item };
  delete order.stockUsage;
  delete order.stockUsageTracked;
  const operations = [{
    collection: "clients",
    id: String(item.id),
    item: order,
    ...expected(editing),
  }, ...customerLink.operations];
  if (item.paymentExcluded !== true) {
    const paymentDelta = paidCents - recordedCents;
    if (paymentDelta !== 0) {
      const paymentId = newId();
      const recordedAt = now.toISOString();
      operations.push({
        collection: "incomes",
        id: paymentId,
        item: {
          id: paymentId,
          clientId: item.id,
          orderId: item.id,
          amount: centsToAmount(paymentDelta),
          paymentMethod: "cash",
          source: "order-adjustment",
          date: recordedAt,
          createdAt: recordedAt,
        },
      });
    }

    const debts = (database.debts || []).filter((debt) =>
      String(debt.orderId || debt.clientId || "") === String(item.id) && debt.voided !== true,
    );
    const debt = debts[0];
    if (debt && (debt.id === undefined || debt.id === null || debt.id === "")) {
      throw new Error("У связанного долга нет ID. Обновите запись долга перед редактированием заказа.");
    }
    const balanceCents = Math.max(0, totalCents - paidCents);
    if (balanceCents > 0 || debt) {
      const debtItem = {
        ...(debt || {}),
        id: debt?.id || `order-debt-${item.id}`,
        clientId: item.id,
        orderId: item.id,
        amount: centsToAmount(balanceCents),
        paid: balanceCents === 0,
        date: debt?.date || now.toISOString(),
      };
      operations.push({
        collection: "debts",
        id: debtItem.id,
        item: debtItem,
        ...expected(debt),
      });
      for (const duplicate of debts.slice(1)) {
        operations.push({
          collection: "debts",
          id: String(duplicate.id),
          item: { ...duplicate, amount: 0, paid: true },
          ...expected(duplicate),
        });
      }
    }
  }

  if (!editing && item.windowId) {
    const window = (database.windows || []).find((row) => String(row.id) === String(item.windowId));
    const windowTime = parseRecordDate(window?.datetime)?.getTime();
    const orderTime = parseRecordDate(item.datetime)?.getTime();
    if (window && windowTime === orderTime) {
      operations.push({
        collection: "windows",
        id: String(window.id),
        mode: "delete",
        ...expected(window),
      });
    }
  }
  return operations;
}

export function buildDeleteOrderOperations({ order, database }) {
  const operations = [{
    collection: "clients",
    id: String(order.id),
    mode: "delete",
    ...expected(order),
  }];
  const linkedDebts = (database.debts || []).filter((debt) =>
    String(debt.orderId || debt.clientId || "") === String(order.id),
  );
  const debtIds = new Set(linkedDebts.map((debt) => String(debt.id)));
  for (const income of database.incomes || []) {
    const linked = String(income.orderId || income.clientId || "") === String(order.id) ||
      debtIds.has(String(income.debtId || "")) ||
      (income.debtAllocations || []).some((allocation) => debtIds.has(String(allocation.debtId)));
    if (!linked || income.voided === true) continue;
    if (income.id === undefined || income.id === null || income.id === "") {
      throw new Error("Нельзя безопасно удалить заказ: у связанной оплаты отсутствует ID.");
    }
    operations.push({
      collection: "incomes",
      id: String(income.id),
      item: { ...income, voided: true },
      ...expected(income),
    });
  }
  for (const debt of linkedDebts) {
    if (debt.voided === true) continue;
    if (debt.id === undefined || debt.id === null || debt.id === "") {
      throw new Error("Нельзя безопасно удалить заказ: у связанного долга отсутствует ID.");
    }
    operations.push({
      collection: "debts",
      id: String(debt.id),
      item: { ...debt, amount: 0, paid: true, voided: true },
      ...expected(debt),
    });
  }
  return operations;
}
