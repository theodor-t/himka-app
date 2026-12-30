import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDeleteOrderOperations,
  buildOrderOperations,
} from "../app/lib/order-operations.mjs";

test("saving a completed booking atomically links payment, remaining debt, stock and booked window", () => {
  const order = {
    id: "visit-1",
    servicePrice: 100,
    paidAmount: 40,
    status: "Готово",
    datetime: "2026-06-08T10:00",
    windowId: "window-1",
    stockUsage: [{ id: "soap", name: "Шампунь", qty: 2 }],
  };
  const operations = buildOrderOperations({
    item: order,
    database: {
      incomes: [],
      debts: [],
      warehouse: [{ id: "soap", name: "Шампунь", qty: 3, revision: 2 }],
      windows: [{ id: "window-1", datetime: "2026-06-08T10:00", revision: 1 }],
    },
    now: new Date("2026-06-01T08:00:00.000Z"),
  });

  assert.equal(operations.find((row) => row.collection === "clients").id, "visit-1");
  assert.equal(operations.find((row) => row.collection === "incomes").item.amount, 40);
  assert.equal(operations.find((row) => row.collection === "incomes").item.paymentMethod, "cash");
  assert.equal(
    operations.find((row) => row.collection === "incomes").item.createdAt,
    "2026-06-01T08:00:00.000Z",
  );
  assert.equal(operations.find((row) => row.collection === "debts").item.amount, 60);
  assert.equal(operations.find((row) => row.collection === "warehouse").item.qty, 1);
  assert.equal(operations.find((row) => row.collection === "windows").mode, "delete");
});

test("new order payments use the cash ledger and receive a timestamp", () => {
  const operations = buildOrderOperations({
    item: {
      id: "visit-method",
      servicePrice: 250,
      paidAmount: 250,
      paymentMethod: "card",
      status: "Готово",
    },
    database: { incomes: [], debts: [], warehouse: [], windows: [] },
    now: new Date("2026-06-01T08:00:00.000Z"),
  });
  const payment = operations.find((row) => row.collection === "incomes").item;

  assert.equal(payment.paymentMethod, "cash");
  assert.equal(payment.createdAt, "2026-06-01T08:00:00.000Z");
});

test("reset historical orders do not recreate payments or debts when edited", () => {
  const operations = buildOrderOperations({
    item: {
      id: "legacy-visit",
      servicePrice: 250,
      paidAmount: 0,
      paymentExcluded: true,
      financeExcluded: true,
      status: "Готово",
    },
    database: { incomes: [], debts: [], warehouse: [], windows: [] },
  });

  assert.equal(operations.length, 1);
  assert.equal(operations[0].collection, "clients");
});

test("editing changes only the payment delta and reuses the existing debt record", () => {
  const existing = { id: "visit-2", revision: 4, updatedAt: "old", status: "В ожидании" };
  const debt = { id: "debt-2", clientId: "visit-2", orderId: "visit-2", amount: 50, revision: 3 };
  const operations = buildOrderOperations({
    item: { ...existing, servicePrice: 100, paidAmount: 70, status: "В работе" },
    editing: existing,
    database: {
      incomes: [{ id: "payment-old", clientId: "visit-2", orderId: "visit-2", amount: 50 }],
      debts: [debt],
      warehouse: [{ id: "soap", name: "Шампунь", qty: 1 }],
      windows: [],
    },
  });

  const payment = operations.find((row) => row.collection === "incomes");
  const changedDebt = operations.find((row) => row.collection === "debts");
  assert.equal(payment.item.amount, 20);
  assert.equal(payment.item.source, "order-adjustment");
  assert.equal(changedDebt.id, "debt-2");
  assert.equal(changedDebt.item.amount, 30);
  assert.equal(changedDebt.expectedRevision, 3);
  assert.equal(operations.some((row) => row.collection === "warehouse"), false);
});

test("insufficient inventory rejects the order plan before it can be saved", () => {
  assert.throws(() => buildOrderOperations({
    item: {
      id: "visit-3",
      servicePrice: 10,
      paidAmount: 0,
      status: "Готово",
      stockUsage: [{ id: "soap", name: "Шампунь", qty: 2 }],
    },
    database: {
      incomes: [],
      debts: [],
      warehouse: [{ id: "soap", name: "Шампунь", qty: 1 }],
      windows: [],
    },
  }), /Недостаточно остатка/);
});

test("deleting an order voids linked ledger records and returns its completed stock", () => {
  const order = {
    id: "visit-4",
    status: "Готово",
    stockUsage: [{ id: "soap", qty: 2 }],
    revision: 1,
  };
  const operations = buildDeleteOrderOperations({
    order,
    database: {
      incomes: [{ id: "income-1", orderId: "visit-4", amount: 20, revision: 2 }],
      debts: [{ id: "debt-1", orderId: "visit-4", clientId: "visit-4", amount: 80, revision: 1 }],
      warehouse: [{ id: "soap", name: "Шампунь", qty: 1, revision: 3 }],
    },
  });

  assert.equal(operations.find((row) => row.collection === "clients").mode, "delete");
  assert.equal(operations.find((row) => row.collection === "incomes").item.voided, true);
  assert.equal(operations.find((row) => row.collection === "debts").item.voided, true);
  assert.equal(operations.find((row) => row.collection === "warehouse").item.qty, 3);
});
