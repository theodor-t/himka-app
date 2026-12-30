import test from "node:test";
import assert from "node:assert/strict";
import {
  appendAuditEvents,
  createAuditEvent,
  createAuditEventsForSnapshot,
} from "../app/lib/audit-log.mjs";

test("audit events identify the user and changed fields without storing field values", () => {
  const event = createAuditEvent({
    id: "audit-1",
    actor: "TUDOR",
    actorRole: "admin",
    collection: "clients",
    recordId: "order-1",
    mode: "upsert",
    before: { id: "order-1", car: "BMW X5", servicePrice: 100, phone: "37360000000" },
    after: { id: "order-1", car: "BMW X5", servicePrice: 150, phone: "37360000000" },
    createdAt: "2026-12-30T10:00:00.000Z",
  });

  assert.equal(event.actionType, "updated");
  assert.equal(event.collectionLabel, "Заказы");
  assert.equal(event.recordLabel, "BMW X5");
  assert.match(event.action, /Изменил запись/);
  assert.deepEqual(event.changedFields, ["цена услуги"]);
  assert.equal(JSON.stringify(event).includes("150"), false);
  assert.equal(JSON.stringify(event).includes("37360000000"), false);
});

test("database snapshot audit captures additions, edits and deletions", () => {
  let nextId = 0;
  const events = createAuditEventsForSnapshot({
    current: {
      clients: [{ id: "order-1", car: "BMW X5", status: "Готово" }],
      expenses: [{ id: "expense-1", category: "Материалы", amount: 100 }],
    },
    next: {
      clients: [
        { id: "order-1", car: "BMW X5", status: "Выдан" },
        { id: "order-2", car: "BMW M5", status: "В работе" },
      ],
      expenses: [],
    },
    actor: "DAN",
    actorRole: "manager",
    createId: () => `audit-${++nextId}`,
    createdAt: "2026-12-30T10:00:00.000Z",
  });

  assert.deepEqual(events.map((event) => event.actionType).sort(), ["created", "deleted", "updated"]);
  assert.ok(events.every((event) => event.actor === "DAN"));
  assert.ok(events.every((event) => event.actorRole === "manager"));
  assert.equal(events.length, 3);
});

test("removing legacy stock links from an order does not expose stock in the audit log", () => {
  const events = createAuditEventsForSnapshot({
    current: { clients: [{ id: "visit-1", stockUsage: [{ id: "soap", qty: 1 }] }] },
    next: { clients: [{ id: "visit-1" }] },
    actor: "TUDOR",
    actorRole: "admin",
    createId: () => "audit-1",
    createdAt: "2026-06-01T08:00:00.000Z",
  });

  assert.deepEqual(events, []);
});

test("audit events are prepended without discarding previous history", () => {
  const previous = { id: "audit-old" };
  const next = { id: "audit-new" };

  assert.deepEqual(
    appendAuditEvents({ logs: [previous] }, [next]).logs,
    [next, previous],
  );
});
