import { amountToCents, parseRecordDate } from "./finance.mjs";

const CASH_METHODS = new Set(["cash"]);
const NON_CASH_METHODS = new Set(["card", "transfer"]);

export function calculateAccountBalances({
  settings,
  incomes = [],
  expenses = [],
  withdrawals = [],
}) {
  const startedAt = parseRecordDate(settings?.startedAt)?.getTime();
  if (startedAt == null) return null;

  const inScope = (item) => {
    const createdAt = parseRecordDate(item.createdAt)?.getTime();
    return createdAt != null && createdAt >= startedAt;
  };
  const sumMethod = (rows, methods) => rows
    .filter((item) => inScope(item) && methods.has(item.paymentMethod))
    .reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const unknownCount = [...incomes, ...expenses, ...withdrawals]
    .filter((item) =>
      inScope(item) &&
      !CASH_METHODS.has(item.paymentMethod) &&
      !NON_CASH_METHODS.has(item.paymentMethod),
    ).length;

  return {
    cashCents:
      amountToCents(settings.openingCash) +
      sumMethod(incomes, CASH_METHODS) -
      sumMethod(expenses, CASH_METHODS) -
      sumMethod(withdrawals, CASH_METHODS),
    nonCashCents:
      amountToCents(settings.openingNonCash) +
      sumMethod(incomes, NON_CASH_METHODS) -
      sumMethod(expenses, NON_CASH_METHODS) -
      sumMethod(withdrawals, NON_CASH_METHODS),
    unknownCount,
  };
}

export function calculateOrderMaterialCost(order) {
  if (order?.stockUsageTracked !== true) {
    return { known: false, costCents: 0 };
  }

  let costCents = 0;
  for (const usage of order.stockUsage || []) {
    const quantity = Number(usage.qty);
    if (
      usage.unitCost == null ||
      String(usage.unitCost).trim() === "" ||
      !Number.isFinite(Number(usage.unitCost)) ||
      Number(usage.unitCost) < 0 ||
      !Number.isSafeInteger(quantity) ||
      quantity < 0
    ) {
      return { known: false, costCents: 0 };
    }
    costCents += amountToCents(usage.unitCost) * quantity;
  }
  return { known: true, costCents };
}
