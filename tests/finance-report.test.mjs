import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateCashFlow,
  calculateNetProfitCents,
  getOrderPrice,
} from "../app/lib/finance-report.mjs";

test("cash flow reports receipts less expenses and owner withdrawals, ignoring voided records", () => {
  assert.deepEqual(calculateCashFlow({
    incomes: [{ amount: 250 }, { amount: 30, voided: true }],
    expenses: [{ amount: 60 }],
    withdrawals: [{ amount: 40 }],
  }), {
    receivedCents: 25000,
    expenseCents: 6000,
    withdrawalCents: 4000,
    cashCents: 15000,
  });
});

test("order price reads legacy price values without treating missing values as zero", () => {
  assert.equal(getOrderPrice({ servicePrice: "", price: 120 }), 120);
  assert.equal(getOrderPrice({ servicePrice: 0, price: 120 }), 0);
  assert.equal(getOrderPrice({ servicePrice: null }), null);
});

test("net profit is withheld while completed orders are missing financial data", () => {
  assert.equal(calculateNetProfitCents({
    orderRevenueCents: 0,
    expenseCents: 32000,
    incompleteOrderCount: 20,
  }), null);
});

test("net profit subtracts recorded expenses without calculating stock consumption", () => {
  assert.equal(calculateNetProfitCents({
    orderRevenueCents: 1492000,
    expenseCents: 32000,
  }), 1460000);
});
