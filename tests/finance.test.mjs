import test from "node:test";
import assert from "node:assert/strict";
import {
  amountToCents,
  applyPaymentToDebts,
  centsToAmount,
  formatMoney,
  getUnpaidClients,
  outstandingForClient,
  parseRecordDate,
  periodKeyFor,
  removeClientHistory,
  reversePaymentFromDebts,
  sumAmounts,
} from "../app/lib/finance.mjs";

test("money arithmetic rounds to cents and avoids floating point drift", () => {
  assert.equal(amountToCents(0.1 + 0.2), 30);
  assert.equal(sumAmounts([{ amount: 0.1 }, { amount: 0.2 }]), 0.3);
  assert.equal(centsToAmount(129999), 1299.99);
});

test("invalid and non-finite amounts are treated as zero", () => {
  assert.equal(amountToCents("not money"), 0);
  assert.equal(amountToCents(Infinity), 0);
  assert.equal(sumAmounts([{ amount: -12.34 }]), -12.34);
});

test("formats whole and fractional MDL amounts consistently", () => {
  assert.equal(formatMoney(1200), "1 200 MDL");
  assert.equal(formatMoney(1200.5), "1 200,50 MDL");
});

test("parses legacy date strings and keeps month/year separate", () => {
  const date = parseRecordDate("04.03.2024 09:05");
  assert.equal(date?.getFullYear(), 2024);
  assert.equal(periodKeyFor({ date: "04.03.2024 09:05", month: "Март" }), "2024-03");
  assert.equal(periodKeyFor({ month: "Март", year: 2025 }), "2025-03");
});

test("fully paid clients disappear, while clients with an open debt remain selectable", () => {
  const db = {
    clients: [{ id: 1 }, { id: 2 }, { id: 3, status: "Отменен" }],
    incomes: [{ clientId: 1, amount: 100 }],
    debts: [{ clientId: 1, amount: 20, paid: false }],
  };
  assert.deepEqual(getUnpaidClients(db).map((client) => client.id), [1, 2]);
  db.debts[0].paid = true;
  assert.deepEqual(getUnpaidClients(db).map((client) => client.id), [2]);
});

test("payments reduce debts by exact cents and can be reversed", () => {
  const debts = [{ id: "d1", clientId: 7, amount: 30.1, paid: false }];
  const payment = applyPaymentToDebts(debts, "7", amountToCents(10.1));
  assert.equal(payment.debts[0].amount, 20);
  assert.equal(payment.debts[0].paid, false);
  assert.deepEqual(payment.allocations, [{ debtId: "d1", amountCents: 1010 }]);
  assert.equal(reversePaymentFromDebts(payment.debts, payment.allocations)[0].amount, 30.1);

  const finalPayment = applyPaymentToDebts(payment.debts, 7, amountToCents(20));
  assert.equal(finalPayment.debts[0].amount, 0);
  assert.equal(finalPayment.debts[0].paid, true);
});

test("priced client remains selectable for partial payments and disappears when fully paid", () => {
  const db = {
    clients: [{ id: "visit-1", servicePrice: 1500, status: "Выполнено" }],
    incomes: [],
    debts: [],
  };
  assert.equal(outstandingForClient(db, db.clients[0]), 1500);
  db.incomes.push({ clientId: "visit-1", amount: 500 });
  assert.equal(outstandingForClient(db, db.clients[0]), 1000);
  assert.equal(getUnpaidClients(db).length, 1);
  db.incomes.push({ clientId: "visit-1", amount: 1000 });
  assert.equal(outstandingForClient(db, db.clients[0]), 0);
  assert.equal(getUnpaidClients(db).length, 0);
});

test("separate open debt remains payable after the quoted service price is covered", () => {
  const db = {
    clients: [{ id: 1, servicePrice: 100, status: "Выполнено" }],
    incomes: [{ clientId: 1, amount: 100 }],
    debts: [{ id: "d1", clientId: 1, amount: 25, paid: false }],
  };
  assert.equal(outstandingForClient(db, db.clients[0]), 25);
  assert.equal(getUnpaidClients(db).length, 1);
});

test("payment allocation does not count one payment against both service and debt", () => {
  const db = {
    clients: [{ id: "visit-2", servicePrice: 1000, status: "Выполнено" }],
    incomes: [],
    debts: [{ id: "debt-1", clientId: "visit-2", amount: 500, paid: false }],
  };
  const firstPayment = applyPaymentToDebts(db.debts, "visit-2", amountToCents(700));
  db.debts = firstPayment.debts;
  db.incomes.push({
    clientId: "visit-2",
    amount: 700,
    debtAllocations: firstPayment.allocations,
    serviceAmountCents: firstPayment.serviceAmountCents,
  });
  assert.equal(firstPayment.serviceAmountCents, 20000);
  assert.equal(outstandingForClient(db, db.clients[0]), 800);

  const finalPayment = applyPaymentToDebts(db.debts, "visit-2", amountToCents(800));
  db.incomes.push({
    clientId: "visit-2",
    amount: 800,
    debtAllocations: finalPayment.allocations,
    serviceAmountCents: finalPayment.serviceAmountCents,
  });
  db.debts = finalPayment.debts;
  assert.equal(outstandingForClient(db, db.clients[0]), 0);
  assert.equal(getUnpaidClients(db).length, 0);
});

test("manual payment exclusion hides a client without inventing income", () => {
  const db = {
    clients: [{ id: 1, servicePrice: 400, paymentExcluded: true }],
    incomes: [],
    debts: [],
  };
  assert.equal(outstandingForClient(db, db.clients[0]), 400);
  assert.deepEqual(getUnpaidClients(db), []);
  assert.deepEqual(db.incomes, []);
});

test("reset historical orders do not create balances or appear in unpaid clients", () => {
  const db = {
    clients: [{
      id: "old-visit",
      servicePrice: 400,
      paymentExcluded: true,
      financeExcluded: true,
    }],
    incomes: [],
    debts: [],
  };
  assert.equal(outstandingForClient(db, db.clients[0]), 0);
  assert.deepEqual(getUnpaidClients(db), []);
});

test("removing a client group cascades visits, payments, debts, and debt allocations", () => {
  const db = {
    clients: [{ id: "visit-1" }, { id: "visit-2" }, { id: "other" }],
    incomes: [
      { id: "payment-1", clientId: "visit-1" },
      { id: "debt-payment", clientId: "other", debtId: "debt-1" },
      { id: "allocated-payment", clientId: "other", debtAllocations: [{ debtId: "debt-1" }] },
      { id: "payment-other", clientId: "other" },
    ],
    debts: [
      { id: "debt-1", clientId: "visit-2" },
      { id: "debt-other", clientId: "other" },
    ],
    logs: [{ id: "log-1", action: "previous audit entry" }],
  };

  const result = removeClientHistory(db, ["visit-1", "visit-2"]);

  assert.deepEqual(result.clients.map(({ id }) => id), ["other"]);
  assert.deepEqual(result.incomes.map(({ id }) => id), ["payment-other"]);
  assert.deepEqual(result.debts.map(({ id }) => id), ["debt-other"]);
  assert.deepEqual(result.logs, db.logs);
});