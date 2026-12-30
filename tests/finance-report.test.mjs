import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateAccountBalances,
  calculateOrderMaterialCost,
} from "../app/lib/finance-report.mjs";

test("account balances start from the entered snapshot and include only newer classified movements", () => {
  const balances = calculateAccountBalances({
    settings: {
      openingCash: 100,
      openingNonCash: 300,
      startedAt: "2026-06-01T10:00:00.000Z",
    },
    incomes: [
      { amount: 50, paymentMethod: "cash", createdAt: "2026-06-01T09:59:00.000Z" },
      { amount: 40, paymentMethod: "cash", createdAt: "2026-06-01T10:01:00.000Z" },
      { amount: 70, paymentMethod: "card", createdAt: "2026-06-01T10:02:00.000Z" },
      { amount: 20, createdAt: "2026-06-01T10:03:00.000Z" },
    ],
    expenses: [
      { amount: 10, paymentMethod: "cash", createdAt: "2026-06-01T10:04:00.000Z" },
    ],
    withdrawals: [
      { amount: 5, paymentMethod: "transfer", createdAt: "2026-06-01T10:05:00.000Z" },
    ],
  });

  assert.deepEqual(balances, {
    cashCents: 13000,
    nonCashCents: 36500,
    unknownCount: 1,
  });
});

test("account balance stays unset until a starting snapshot is saved", () => {
  assert.equal(calculateAccountBalances({ settings: null, incomes: [{ amount: 100 }] }), null);
});

test("order material cost requires reviewed usage and a unit cost for every consumed item", () => {
  assert.deepEqual(calculateOrderMaterialCost({
    stockUsageTracked: true,
    stockUsage: [
      { qty: 2, unitCost: 3.5 },
      { qty: 1, unitCost: 4 },
    ],
  }), { known: true, costCents: 1100 });
  assert.deepEqual(calculateOrderMaterialCost({
    stockUsageTracked: false,
    stockUsage: [],
  }), { known: false, costCents: 0 });
  assert.deepEqual(calculateOrderMaterialCost({
    stockUsageTracked: true,
    stockUsage: [{ qty: 1, unitCost: null }],
  }), { known: false, costCents: 0 });
});
