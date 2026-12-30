import test from "node:test";
import assert from "node:assert/strict";
import {
  appointmentReminderMessage,
  buildWinbackRecipients,
  findLastVisit,
  findNextAppointment,
  getReminderTemplates,
  normalizePhoneForMessaging,
  REMINDER_TEMPLATE_DEFAULTS,
  reminderChannelLinks,
  renderReminderTemplate,
} from "../app/lib/messages.mjs";

const appointment = {
  car: "BMW X5",
  service: "Химчистка",
  datetime: "2026-10-12T14:30",
};

test("Russian reminder includes the appointment date, time, car, and service", () => {
  const message = appointmentReminderMessage(appointment, "ru");
  assert.match(message, /BMW X5/);
  assert.match(message, /12 октября 2026 г\./);
  assert.match(message, /14:30/);
  assert.match(message, /Химчистка/);
});

test("Romanian reminder is localized and includes the appointment details", () => {
  const message = appointmentReminderMessage(appointment, "ro");
  assert.match(message, /Bună ziua/);
  assert.match(message, /BMW X5/);
  assert.match(message, /12 octombrie 2026/);
  assert.match(message, /14:30/);
  assert.match(message, /Химчистка/);
});

test("all four reminder channels receive a prepared message", () => {
  const message = appointmentReminderMessage(appointment, "ru");
  const channels = reminderChannelLinks("+373 69 123 456", message);
  assert.deepEqual(channels.map(({ id }) => id), ["sms", "whatsapp", "viber", "telegram"]);
  assert.match(channels[0].href, /^sms:\+37369123456\?body=/);
  assert.match(channels[1].href, /^https:\/\/wa\.me\/37369123456\?text=/);
  assert.equal(channels[2].href, "viber://chat?number=%2B37369123456");
  assert.equal(channels[3].href, `https://t.me/+37369123456?text=${encodeURIComponent(message)}`);
  assert.equal(channels[2].copyBeforeOpen, true);
  assert.equal(channels[3].copyBeforeOpen, undefined);
  assert.ok(channels[0].href.includes("BMW%20X5"));
  assert.ok(channels[1].href.includes("BMW%20X5"));
});

test("normalizes Moldovan mobile numbers and rejects malformed local numbers", () => {
  for (const phone of ["069 123 456", "0 (69) 123-456", "69 123 456", "+373 69 123 456", "00373 69 123 456"]) {
    assert.equal(normalizePhoneForMessaging(phone), "37369123456");
  }
  assert.equal(normalizePhoneForMessaging("+40 721 234 567"), "40721234567");
  assert.equal(normalizePhoneForMessaging("069 123 45"), "");
  assert.ok(reminderChannelLinks("069 123 45", "Text").every(({ href }) => !href));
});

test("custom reminders replace documented variables and leave unknown tokens visible", () => {
  const message = appointmentReminderMessage(
    { ...appointment, phone: "+37369123456", servicePrice: 1500 },
    "ru",
    "{{client}}|{{phone}}|{{service}}|{{date}}|{{time}}|{{price}}|{{business}}|{{unknown}}",
  );
  assert.match(message, /^BMW X5\|\+37369123456\|Химчистка\|12 октября 2026 г\.\|14:30\|1\s?500 MDL\|ANGEL DETAILING\|\{\{unknown\}\}$/);
});

test("custom campaign templates render customer, last visit, and discount variables", () => {
  const message = renderReminderTemplate(
    "{{name}}|{{vehicle}}|{{last_visit}}|{{discount}}",
    {
      name: "Алина",
      car: "BMW X5",
      lastVisit: "2025-08-04T10:00:00",
      discount: "15%",
    },
    "ru",
  );

  assert.equal(message, "Алина|BMW X5|4 августа 2025 г.|15%");
});

test("reminder templates include legacy saved entries and keep default appointment templates visible", () => {
  const templates = getReminderTemplates([
    { id: "custom-appointment", name: "Своя запись", body: "Текст", module: null },
    { id: "default-appointment-ru", archived: true },
  ]);

  assert.ok(templates.some((item) => item.id === "custom-appointment"));
  assert.ok(templates.some((item) => item.id === "default-appointment-ru"));
  assert.ok(templates.some((item) => item.id === "default-appointment-ro"));
  assert.equal(
    getReminderTemplates([], "appointment").length,
    REMINDER_TEMPLATE_DEFAULTS.filter((item) => item.kind === "appointment").length,
  );
});

test("customer reminder uses the nearest future appointment and skips completed or cancelled visits", () => {
  const now = new Date("2026-12-30T12:00:00");
  const next = findNextAppointment([
    { id: "later", datetime: "2027-01-03T10:00:00", status: "В ожидании" },
    { id: "tomorrow", datetime: "2026-12-31T09:00:00", status: "В ожидании" },
    { id: "done", datetime: "2026-12-31T08:00:00", status: "Готово" },
    { id: "cancelled", datetime: "2026-12-31T07:00:00", status: "Отменен" },
    { id: "past", datetime: "2026-12-29T10:00:00", status: "В ожидании" },
  ], now);

  assert.equal(next.id, "tomorrow");
});

test("last visit uses the latest completed past order and excludes cancelled or future records", () => {
  const now = new Date("2026-12-30T12:00:00");
  const last = findLastVisit([
    { id: "latest-done", datetime: "2026-12-29T10:00:00", status: "Выдан" },
    { id: "past-pending", datetime: "2026-12-30T10:00:00", status: "В ожидании" },
    { id: "cancelled", datetime: "2026-12-30T11:00:00", status: "Отменен" },
    { id: "future-done", datetime: "2026-12-31T10:00:00", status: "Готово" },
  ], now);

  assert.equal(last.id, "latest-done");
  assert.equal(
    findLastVisit(
      [{ id: "legacy-visit", datetime: "2026-12-29T10:00:00", status: "В ожидании" }],
      now,
    ).id,
    "legacy-visit",
  );
});

test("winback recipients use each customer's latest completed past visit", () => {
  const recipients = buildWinbackRecipients(
    [{ id: "customer-1", name: "Алина", phone: "+37369123456" }],
    [
      {
        id: "visit-old",
        customerId: "customer-1",
        car: "BMW X5",
        phone: "+37369123456",
        datetime: "2025-02-01T10:00:00",
        status: "Готово",
      },
      {
        id: "visit-new",
        customerId: "customer-1",
        car: "BMW X5",
        phone: "+37369123456",
        datetime: "2025-04-01T10:00:00",
        status: "Выдан",
      },
      {
        id: "visit-cancelled",
        customerId: "customer-1",
        phone: "+37369123456",
        datetime: "2025-05-01T10:00:00",
        status: "Отменен",
      },
      {
        id: "visit-future",
        customerId: "customer-1",
        phone: "+37369123456",
        datetime: "2027-05-01T10:00:00",
        status: "Готово",
      },
    ],
    new Date("2026-01-01T12:00:00"),
  );

  assert.equal(recipients.length, 1);
  assert.equal(recipients[0].id, "customer:customer-1");
  assert.equal(recipients[0].name, "Алина");
  assert.equal(recipients[0].car, "BMW X5");
  assert.equal(recipients[0].lastVisit, "2025-04-01T10:00:00");
});

test("winback recipient building ignores malformed customer and visit rows", () => {
  const recipients = buildWinbackRecipients(
    [null, { id: "customer-1", phone: "+37369123456" }],
    [null, {
      id: "visit-1",
      customerId: "customer-1",
      phone: "+37369123456",
      datetime: "2025-04-01T10:00:00",
      status: "Готово",
    }],
    new Date("2026-01-01T12:00:00"),
  );

  assert.equal(recipients.length, 1);
  assert.equal(recipients[0].id, "customer:customer-1");
});
