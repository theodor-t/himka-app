import test from "node:test";
import assert from "node:assert/strict";
import { paginateRecords, RECORDS_PER_PAGE } from "../app/lib/pagination.mjs";

test("pagination never returns more than 20 records and includes the remaining last-page records", () => {
  const rows = Array.from({ length: 41 }, (_, index) => ({ id: `row-${index}` }));
  const firstPage = paginateRecords(rows);
  const secondPage = paginateRecords(rows, 2);
  const lastPage = paginateRecords(rows, 3);

  assert.equal(RECORDS_PER_PAGE, 20);
  assert.equal(firstPage.items.length, 20);
  assert.equal(secondPage.items.length, 20);
  assert.equal(lastPage.items.length, 1);
  assert.equal(lastPage.items[0].id, "row-40");
});

test("pagination clamps invalid page numbers and handles an empty list", () => {
  assert.equal(paginateRecords([{ id: "one" }], 10).page, 1);
  assert.deepEqual(paginateRecords([], 3), {
    items: [],
    page: 1,
    pageCount: 1,
    total: 0,
  });
});
