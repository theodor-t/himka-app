import test from "node:test";
import assert from "node:assert/strict";
import {
  amountToCents,
  centsToAmount,
  localDateTimeValue,
  parseDate,
} from "../app/lib/format.mjs";

test("amount conversion stays integer-safe", () => {
  assert.equal(amountToCents("12.34"), 1234);
  assert.equal(centsToAmount(1234), 12.34);
});

test("record date parser supports EU and ISO formats", () => {
  assert.equal(parseDate("25.12.2026 18:30")?.getFullYear(), 2026);
  assert.equal(parseDate("2026-12-25T18:30")?.getMonth(), 11);
  assert.equal(parseDate("invalid"), null);
});

test("datetime input value uses local date components", () => {
  const date = new Date(2026, 11, 25, 18, 30);
  assert.equal(localDateTimeValue(date), "2026-12-25T18:30");
});
