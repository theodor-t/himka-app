import test from "node:test";
import assert from "node:assert/strict";
import { buildFinanceResetOperations } from "../app/lib/finance-reset.mjs";

test("finance reset keeps customer and order history while zeroing and excluding old orders", () => {
  const operations = buildFinanceResetOperations({
    clients: [{
      id: "visit-1",
      customerId: "customer-1",
      servicePrice: 150,
      paidAmount: 50,
      paymentStatus: "partial",
      status: "Готово",
      revision: 3,
    }],
    customers: [{ id: "customer-1", name: "Алина" }],
    vehicles: [{ id: "vehicle-1", customerId: "customer-1" }],
    incomes: [{ id: "income-1", orderId: "visit-1", amount: 50 }],
    expenses: [{ id: "expense-1", amount: 20 }],
    withdrawals: [{ id: "withdrawal-1", amount: 5 }],
    debts: [{ id: "debt-1", orderId: "visit-1", amount: 100 }],
    financeSettings: [{ id: "cash-start", openingCash: 500 }],
  });

  const orderUpdate = operations.find((operation) => operation.collection === "clients");
  assert.equal(orderUpdate.id, "visit-1");
  assert.equal(orderUpdate.item.paidAmount, 0);
  assert.equal(orderUpdate.item.paymentStatus, "not_paid");
  assert.equal(orderUpdate.item.paymentExcluded, true);
  assert.equal(orderUpdate.item.financeExcluded, true);
  assert.equal(orderUpdate.item.servicePrice, 150);
  assert.equal(orderUpdate.item.status, "Готово");
  assert.equal(orderUpdate.expectedRevision, 3);
  assert.equal(operations.filter((operation) => operation.mode === "delete").length, 4);
  assert.equal(operations.some((operation) => operation.collection === "customers"), false);
  assert.equal(operations.some((operation) => operation.collection === "vehicles"), false);
});

test("finance reset rejects records without IDs before it can be applied", () => {
  assert.throws(
    () => buildFinanceResetOperations({
      clients: [{ servicePrice: 100 }],
      incomes: [{ id: "income-1", amount: 100 }],
    }),
    /без ID/,
  );
});
