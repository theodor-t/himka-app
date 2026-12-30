import test from "node:test";
import assert from "node:assert/strict";
import { matchesOrderDate } from "../app/lib/order-filters.mjs";

test("selected date overrides the Today tab's default date", () => {
  assert.equal(
    matchesOrderDate("2026-12-31T09:00:00", "today", "2026-12-31", "2026-12-30"),
    true,
  );
  assert.equal(
    matchesOrderDate("2026-12-30T09:00:00", "today", "2026-12-31", "2026-12-30"),
    false,
  );
});

test("Today defaults to today, while other order tabs remain unfiltered without a selected date", () => {
  assert.equal(
    matchesOrderDate("2026-12-30T09:00:00", "today", "", "2026-12-30"),
    true,
  );
  assert.equal(
    matchesOrderDate("2026-12-31T09:00:00", "today", "", "2026-12-30"),
    false,
  );
  assert.equal(
    matchesOrderDate("2026-12-31T09:00:00", "work", "", "2026-12-30"),
    true,
  );
});
