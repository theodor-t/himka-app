import { amountToCents } from "./finance.mjs";

export function calculateCashFlow({ incomes = [], expenses = [], withdrawals = [] }) {
  const sum = (rows) => rows
    .filter((item) => item && item.voided !== true)
    .reduce((total, item) => total + amountToCents(item.amount), 0);
  const receivedCents = sum(incomes);
  const expenseCents = sum(expenses);
  const withdrawalCents = sum(withdrawals);

  return {
    receivedCents,
    expenseCents,
    withdrawalCents,
    cashCents: receivedCents - expenseCents - withdrawalCents,
  };
}

export function calculateNetProfitCents({
  orderRevenueCents,
  expenseCents,
  incompleteOrderCount = 0,
}) {
  if (incompleteOrderCount > 0) return null;
  return orderRevenueCents - expenseCents;
}

export function getOrderPrice(order) {
  for (const value of [order?.servicePrice, order?.price]) {
    if (
      value !== "" &&
      value != null &&
      Number.isFinite(Number(value)) &&
      Number(value) >= 0
    ) {
      return value;
    }
  }
  return null;
}
