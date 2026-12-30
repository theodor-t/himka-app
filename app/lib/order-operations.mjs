import { amountToCents, centsToAmount, parseRecordDate } from "./finance.mjs";

const isDone = (status) => ["Выполнено", "Готов", "Готово", "Выдан"].includes(status);

function expected(existing) {
  return {
    expectedRevision: existing?.revision,
    expectedUpdatedAt: existing?.updatedAt,
  };
}

function cleanQuantity(value, label) {
  const quantity = Number(value ?? 0);
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new Error(`Некорректное количество расходника: ${label}`);
  }
  return quantity;
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function buildOrderOperations({ item, editing, database, now = new Date() }) {
  const totalCents = amountToCents(item.servicePrice);
  const paidCents = amountToCents(item.paidAmount);
  const priorPayments = (database.incomes || []).filter((income) =>
    String(income.orderId || income.clientId || "") === String(item.id) && income.voided !== true,
  );
  const recordedCents = priorPayments.reduce((sum, income) => sum + amountToCents(income.amount), 0);
  if (paidCents > totalCents && paidCents !== recordedCents) {
    throw new Error("Оплаченная сумма не может быть больше стоимости заказа.");
  }

  const operations = [{
    collection: "clients",
    id: String(item.id),
    item,
    ...expected(editing),
  }];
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

  const oldUsage = new Map(
    (editing && isDone(editing.status) ? editing.stockUsage || [] : [])
      .map((row) => [String(row.id), cleanQuantity(row.qty, row.name || row.id)]),
  );
  const newUsage = new Map(
    (isDone(item.status) ? item.stockUsage || [] : [])
      .map((row) => [String(row.id), cleanQuantity(row.qty, row.name || row.id)]),
  );
  const warehouse = database.warehouse || [];
  for (const stockId of new Set([...oldUsage.keys(), ...newUsage.keys()])) {
    const stock = warehouse.find((row) => String(row.id) === stockId);
    if (!stock) {
      if ((newUsage.get(stockId) || 0) > (oldUsage.get(stockId) || 0)) {
        throw new Error("Расходник из заказа больше не найден на складе. Обновите заказ.");
      }
      continue;
    }
    const current = cleanQuantity(stock.qty, stock.name || stock.id);
    const delta = (newUsage.get(stockId) || 0) - (oldUsage.get(stockId) || 0);
    if (delta > current) {
      throw new Error(`Недостаточно остатка «${stock.name}»: доступно ${current}.`);
    }
    if (!delta) continue;
    operations.push({
      collection: "warehouse",
      id: String(stock.id),
      item: { ...stock, qty: current - delta },
      ...expected(stock),
    });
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
  if (isDone(order.status)) {
    for (const usage of order.stockUsage || []) {
      const stock = (database.warehouse || []).find((row) => String(row.id) === String(usage.id));
      if (!stock) continue;
      const current = cleanQuantity(stock.qty, stock.name || stock.id);
      const quantity = cleanQuantity(usage.qty, usage.name || usage.id);
      operations.push({
        collection: "warehouse",
        id: String(stock.id),
        item: { ...stock, qty: current + quantity },
        ...expected(stock),
      });
    }
  }
  return operations;
}
