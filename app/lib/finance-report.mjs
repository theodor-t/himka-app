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
  vehicleProfitCents,
  expenseCents,
  incompleteOrderCount = 0,
}) {
  if (incompleteOrderCount > 0) return null;
  return vehicleProfitCents - expenseCents;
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
