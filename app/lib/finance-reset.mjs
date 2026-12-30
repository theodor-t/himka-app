const FINANCIAL_COLLECTIONS = [
  "incomes",
  "expenses",
  "withdrawals",
  "debts",
];

const isRecord = (item) =>
  item !== null && typeof item === "object" && !Array.isArray(item);

export function buildFinanceResetOperations(database) {
  const operations = [];
  const keys = new Set();
  const addOperation = (operation) => {
    const key = `${operation.collection}:${operation.id}`;
    if (keys.has(key)) {
      throw new Error(`Повторяется запись ${key}. Сброс отменён.`);
    }
    keys.add(key);
    operations.push(operation);
  };
  const identity = (collection, item) => {
    const id = String(item.id ?? "").trim();
    if (!id) throw new Error(`В разделе «${collection}» есть запись без ID. Сброс отменён.`);
    return {
      collection,
      id,
      expectedRevision: item.revision,
      expectedUpdatedAt: item.updatedAt,
    };
  };

  for (const order of (database.clients || []).filter(isRecord)) {
    if (
      order.paidAmount === 0 &&
      order.paymentStatus === "not_paid" &&
      order.paymentExcluded === true &&
      order.financeExcluded === true
    ) {
      continue;
    }
    const base = identity("clients", order);
    addOperation({
      ...base,
      item: {
        ...order,
        paidAmount: 0,
        paymentStatus: "not_paid",
        paymentExcluded: true,
        financeExcluded: true,
      },
    });
  }

  for (const collection of FINANCIAL_COLLECTIONS) {
    for (const item of (database[collection] || []).filter(isRecord)) {
      addOperation({
        ...identity(collection, item),
        mode: "delete",
      });
    }
  }

  return operations;
}
