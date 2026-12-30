import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

const code = await readFile(
  new URL("../google-apps-script/Code.gs", import.meta.url),
  "utf8",
);

function createMigrationContext({ legacyValue, initialCell = "" }) {
  const cells = new Map([["1,1", initialCell]]);
  const properties = { AUTOSPA_DB: legacyValue, API_KEY: "test-api-key" };
  const logs = [];
  let uuidSequence = 0;
  function getCoordinates(row, column, rowCount = 1, columnCount = 1) {
    if (typeof row === "string") {
      const match = row.match(/^([A-Z]+)(\d+)$/);
      if (!match) throw new Error(`Unsupported range: ${row}`);
      column = match[1].split("").reduce((value, letter) =>
        value * 26 + letter.charCodeAt(0) - 64, 0);
      row = Number(match[2]);
    }
    return { row, column, rowCount, columnCount };
  }
  const sheet = {
    getRange(row, column, rowCount = 1, columnCount = 1) {
      const coordinates = getCoordinates(row, column, rowCount, columnCount);
      const key = (rowIndex, columnIndex) => `${rowIndex},${columnIndex}`;
      return {
        getValue: () => cells.get(key(coordinates.row, coordinates.column)) || "",
        setValue(value) {
          if (typeof value === "string" && value.length > 50000) {
            throw new Error("Maximum cell content length (50000) exceeded");
          }
          cells.set(key(coordinates.row, coordinates.column), value);
        },
        getValues() {
          return Array.from({ length: coordinates.rowCount }, (_, rowOffset) =>
            Array.from({ length: coordinates.columnCount }, (_, columnOffset) =>
              cells.get(key(
                coordinates.row + rowOffset,
                coordinates.column + columnOffset,
              )) || "",
            ),
          );
        },
        setValues(values) {
          values.forEach((value, rowOffset) => {
            value.forEach((cellValue, columnOffset) => {
              if (typeof cellValue === "string" && cellValue.length > 50000) {
                throw new Error("Maximum cell content length (50000) exceeded");
              }
              cells.set(key(
                coordinates.row + rowOffset,
                coordinates.column + columnOffset,
              ), cellValue);
            });
          });
        },
        setNumberFormat() {},
        setWrapStrategy() {},
      };
    },
    getName: () => "Database",
    getLastRow: () => Math.max(1, ...Array.from(cells.keys(), (key) => Number(key.split(",")[0]))),
    setFrozenRows() {},
  };
  function makeArchiveSheet(name) {
    const rows = [];
    return {
      getName: () => name,
      getLastRow: () => rows.length,
      getRange(row, column, rowCount = 1, columnCount = 1) {
        return {
          getValues: () => Array.from({ length: rowCount }, (_, rowOffset) =>
            Array.from({ length: columnCount }, (_, columnOffset) =>
              rows[row + rowOffset - 1]?.[column + columnOffset - 1] ?? "",
            ),
          ),
          setValues(values) {
            values.forEach((value, rowOffset) => {
              rows[row + rowOffset - 1] = [...value];
            });
          },
        };
      },
      setFrozenRows() {},
      rows,
    };
  }
  const archiveSheets = new Map();
  const spreadsheet = {
    getSheetByName: (name) => name === "Database" ? sheet : archiveSheets.get(name) || null,
    insertSheet(name) {
      if (name === "Database") return sheet;
      const archiveSheet = makeArchiveSheet(name);
      archiveSheets.set(name, archiveSheet);
      return archiveSheet;
    },
    getSheets: () => [sheet, ...archiveSheets.values()],
  };
  const context = {
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (content) => ({
        content,
        setMimeType() { return this; },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock() {},
        hasLock: () => true,
        releaseLock() {},
      }),
    },
    Utilities: {
      formatDate: (date) => date.toISOString(),
      getUuid: () => `test-id-${++uuidSequence}`,
    },
    Session: { getScriptTimeZone: () => "UTC" },
    Logger: { log: (message) => logs.push(message) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => properties[key] || null,
      }),
    },
    SpreadsheetApp: {
      openById: () => spreadsheet,
      WrapStrategy: { CLIP: "CLIP" },
    },
  };

  vm.runInNewContext(code, context);
  return {
    migrate: () => context.migrateLegacyAutospaDb(),
    read: () => context.readDatabase(),
    write: (database) => context.writeDatabase(database),
    archive: () => context.archiveOldAuditLogs(),
    archiveYears: () => Array.from(context.getAuditArchiveYears()),
    archivedLogs: (year) => Array.from(context.getAuditArchiveLogs(year)),
    getArchiveYearsResponse: () => JSON.parse(context.doGet({
      parameter: { key: "test-api-key", action: "listAuditArchiveYears" },
    }).content),
    patchCollections: (request) =>
      JSON.parse(context.patchDatabaseCollections(JSON.stringify(request)).content),
    patchCollection: (request) =>
      JSON.parse(context.patchDatabaseCollection(JSON.stringify(request)).content),
    getCell: () => cells.get("1,1") || "",
    getCellAt: (row, column) => cells.get(`${row},${column}`) || "",
    getLegacyValue: () => properties.AUTOSPA_DB,
    logs,
  };
}

test("finance settings can be stored as a supported database collection", () => {
  const migration = createMigrationContext({
    legacyValue: "{}",
    initialCell: JSON.stringify({ schemaVersion: 5 }),
  });
  const response = migration.patchCollections({
    operations: [{
      collection: "financeSettings",
      id: "cash-start",
      item: {
        id: "cash-start",
        openingCash: 500,
        openingNonCash: 900,
        startedAt: "2026-06-01T10:00:00.000Z",
      },
    }],
  });

  assert.equal(response.status, 200);
  assert.equal(migration.read().financeSettings[0].openingCash, 500);
});

test("legacy AUTOSPA_DB is copied and retained as a backup", () => {
  const legacy = {
    schemaVersion: 4,
    clients: [{ id: "client-1" }],
    expenses: [],
    incomes: [],
    warehouse: [],
    withdrawals: [],
  };
  const serializedLegacy = JSON.stringify(legacy);
  const migration = createMigrationContext({ legacyValue: serializedLegacy });

  assert.equal(migration.migrate(), "Migration complete. AUTOSPA_DB remains as a backup.");
  const migrated = JSON.parse(migration.getCell());
  assert.deepEqual(migrated.clients, legacy.clients);
  assert.deepEqual(migrated.expenses, []);
  assert.deepEqual(migrated.notifications, []);
  assert.equal(migrated.schemaVersion, 4);
  assert.equal(migration.getLegacyValue(), serializedLegacy);
  assert.match(migration.logs[0], /original AUTOSPA_DB backup was kept/);
});

test("legacy migration refuses to overwrite an existing Database sheet", () => {
  const existing = JSON.stringify({ clients: [{ id: "existing-client" }] });
  const migration = createMigrationContext({
    legacyValue: JSON.stringify({
      clients: [],
      expenses: [],
      incomes: [],
      warehouse: [],
      withdrawals: [],
    }),
    initialCell: existing,
  });

  assert.throws(migration.migrate, /refusing to overwrite it/);
  assert.equal(migration.getCell(), existing);
});

test("single-record writes append immutable audit events with the authenticated actor", () => {
  const migration = createMigrationContext({
    legacyValue: "{}",
    initialCell: JSON.stringify({ schemaVersion: 6, services: [] }),
  });

  const created = migration.patchCollection({
    auditActor: "TUDOR",
    auditRole: "admin",
    collection: "services",
    id: "service-1",
    item: { id: "service-1", name: "Полировка", price: 400 },
  });
  assert.equal(created.status, 200);

  const updated = migration.patchCollection({
    auditActor: "DAN",
    auditRole: "manager",
    collection: "services",
    id: "service-1",
    expectedRevision: 1,
    item: { id: "service-1", name: "Полировка", price: 450 },
  });
  assert.equal(updated.status, 200);

  const deleted = migration.patchCollection({
    auditActor: "TUDOR",
    auditRole: "admin",
    collection: "services",
    id: "service-1",
    expectedRevision: 2,
    mode: "delete",
  });
  assert.equal(deleted.deleted, true);

  const events = migration.read().logs;
  assert.deepEqual(Array.from(events, (event) => event.actionType), ["deleted", "updated", "created"]);
  assert.deepEqual(Array.from(events, (event) => event.actor), ["TUDOR", "DAN", "TUDOR"]);
  assert.deepEqual(Array.from(events[1].changedFields), ["цена"]);
  assert.deepEqual(Array.from(events[1].changes, (change) => ({
    field: change.field,
    before: change.before,
    after: change.after,
  })), [{ field: "цена", before: "Скрыто", after: "Скрыто" }]);
  assert.equal(JSON.stringify(events).includes("450"), false);
  assert.equal(events[2].recordLabel, "Полировка");
});

test("expired logs archive by year, remain readable, and are not duplicated on stale writes", () => {
  const expired = {
    id: "audit-expired",
    type: "audit",
    createdAt: "2024-06-01T10:00:00.000Z",
    actor: "TUDOR",
    action: "Изменил запись",
  };
  const active = {
    id: "audit-active",
    type: "audit",
    createdAt: "2026-12-01T10:00:00.000Z",
    actor: "DAN",
  };
  const migration = createMigrationContext({
    legacyValue: "{}",
    initialCell: JSON.stringify({ schemaVersion: 6, logs: [active, expired] }),
  });

  assert.equal(migration.archive(), 1);
  assert.deepEqual(migration.archiveYears(), [2024]);
  assert.deepEqual(Array.from(migration.getArchiveYearsResponse().years), [2024]);
  assert.deepEqual(Array.from(migration.read().logs, (event) => event.id), ["audit-active"]);
  assert.deepEqual(Array.from(migration.archivedLogs(2024), (event) => event.id), ["audit-expired"]);
  assert.equal(migration.archive(), 0);

  migration.write({ ...migration.read(), logs: [expired, active] });
  assert.deepEqual(Array.from(migration.read().logs, (event) => event.id), ["audit-active"]);
  assert.deepEqual(Array.from(migration.archivedLogs(2024), (event) => event.id), ["audit-expired"]);
});

test("batch writes log every changed record and reject direct audit-log edits", () => {
  const migration = createMigrationContext({
    legacyValue: "{}",
    initialCell: JSON.stringify({
      schemaVersion: 6,
      clients: [{ id: "order-1", car: "BMW X5", servicePrice: 100 }],
      expenses: [],
      systemEvents: [],
    }),
  });

  const response = migration.patchCollections({
    auditActor: "TUDOR",
    auditRole: "admin",
    operations: [
      {
        collection: "clients",
        id: "order-1",
        item: { id: "order-1", car: "BMW X5", servicePrice: 150 },
      },
      {
        collection: "expenses",
        id: "expense-1",
        item: { id: "expense-1", category: "Материалы", amount: 50 },
      },
    ],
  });
  assert.equal(response.status, 200);
  assert.equal(migration.read().logs.length, 2);
  assert.ok(migration.read().logs.every((event) => event.actor === "TUDOR"));

  const forbidden = migration.patchCollections({
    auditActor: "TUDOR",
    auditRole: "admin",
    operations: [{
      collection: "systemEvents",
      id: "forged-event",
      item: { id: "forged-event", type: "audit" },
    }],
  });
  assert.equal(forbidden.status, 403);
  assert.equal(migration.read().logs.length, 2);

  const forbiddenLogs = migration.patchCollections({
    auditActor: "TUDOR",
    auditRole: "admin",
    operations: [{
      collection: "logs",
      id: "forged-log",
      item: { id: "forged-log", type: "audit" },
    }],
  });
  assert.equal(forbiddenLogs.status, 403);
  assert.equal(migration.read().logs.length, 2);

  const forbiddenSingleLog = migration.patchCollection({
    auditActor: "TUDOR",
    auditRole: "admin",
    collection: "logs",
    id: "forged-single-log",
    item: { id: "forged-single-log", type: "audit" },
  });
  assert.equal(forbiddenSingleLog.status, 403);
  assert.equal(migration.read().logs.length, 2);
});

test("database snapshots larger than a sheet cell are stored in chunks and remain readable", () => {
  const migration = createMigrationContext({
    legacyValue: "{}",
    initialCell: JSON.stringify({ schemaVersion: 5, customers: [] }),
  });

  test("multi-collection patch applies all changes in one revision-checked write", () => {
    const initial = {
      schemaVersion: 5,
      clients: [{ id: "visit-1", revision: 2, updatedAt: "order-v2" }],
      warehouse: [{ id: "soap", qty: 4, revision: 3, updatedAt: "stock-v3" }],
    };
    const migration = createMigrationContext({
      legacyValue: "{}",
      initialCell: JSON.stringify(initial),
    });

    const response = migration.patchCollections({
      operations: [
        {
          collection: "clients",
          id: "visit-1",
          item: { id: "visit-1", status: "Готово" },
          expectedRevision: 2,
          expectedUpdatedAt: "order-v2",
        },
        {
          collection: "warehouse",
          id: "soap",
          item: { id: "soap", qty: 2 },
          expectedRevision: 3,
          expectedUpdatedAt: "stock-v3",
        },
      ],
    });

    assert.equal(response.status, 200);
    assert.equal(migration.read().clients[0].revision, 3);
    assert.equal(migration.read().clients[0].status, "Готово");
    assert.equal(migration.read().warehouse[0].qty, 2);
    assert.equal(migration.read().warehouse[0].revision, 4);
  });

  test("multi-collection conflict leaves every collection unchanged", () => {
    const initial = {
      schemaVersion: 5,
      clients: [{ id: "visit-1", revision: 2 }],
      warehouse: [{ id: "soap", qty: 4, revision: 3 }],
    };
    const migration = createMigrationContext({
      legacyValue: "{}",
      initialCell: JSON.stringify(initial),
    });

    const response = migration.patchCollections({
      operations: [
        {
          collection: "clients",
          id: "visit-1",
          item: { id: "visit-1", status: "Готово" },
          expectedRevision: 2,
        },
        {
          collection: "warehouse",
          id: "soap",
          item: { id: "soap", qty: 2 },
          expectedRevision: 2,
        },
      ],
    });

    assert.equal(response.status, 409);
    assert.equal(migration.read().clients[0].status, undefined);
    assert.equal(migration.read().warehouse[0].qty, 4);
  });
  const database = migration.read();
  database.customers = [{ id: "customer-1", notes: "x".repeat(90_000) }];

  migration.write(database);
  assert.match(migration.getCell(), /^ANGEL_DB_CHUNKED_V1:[AB]:\d+$/);
  assert.equal(migration.read().customers[0].notes.length, 90_000);

  const updated = migration.read();
  updated.customers[0].notes = "y".repeat(100_000);
  migration.write(updated);
  assert.match(migration.getCell(), /^ANGEL_DB_CHUNKED_V1:[AB]:\d+$/);
  assert.equal(migration.read().customers[0].notes.length, 100_000);

  const compact = migration.read();
  compact.customers = [];
  migration.write(compact);
  assert.equal(JSON.parse(migration.getCell()).customers.length, 0);
});

test("AI chat attachment upload stores Gemini metadata and migrates the sheet without Drive", () => {
  function makeSheet(rows) {
    const data = rows.map((row) => [...row]);
    return {
      getLastRow: () => data.length,
      getLastColumn: () => Math.max(0, ...data.map((row) => row.length)),
      getRange(row, column, rowCount = 1, columnCount = 1) {
        return {
          getValues: () => Array.from({ length: rowCount }, (_, rowOffset) =>
            Array.from({ length: columnCount }, (_, columnOffset) =>
              data[row + rowOffset - 1]?.[column + columnOffset - 1] ?? "",
            ),
          ),
          setValue(value) {
            data[row - 1] ||= [];
            data[row - 1][column - 1] = value;
          },
          setValues(values) {
            values.forEach((value, rowOffset) => {
              data[row + rowOffset - 1] = [...value];
            });
          },
        };
      },
      appendRow(row) { data.push([...row]); },
      setFrozenRows() {},
      data,
    };
  }

  const conversations = makeSheet([
    ["id", "username", "mode", "title", "preview", "createdAt", "updatedAt"],
    ["conversation-1234567890", "TUDOR", "general", "Test", "", "", ""],
  ]);
  const attachments = makeSheet([
    ["id", "conversationId", "messageId", "username", "fileId", "name", "mimeType", "size", "createdAt", "status"],
  ]);
  const sheets = new Map([
    ["AI Chat Conversations", conversations],
    ["AI Chat Attachments", attachments],
  ]);
  const context = {
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (content) => ({
        content,
        setMimeType() { return this; },
      }),
    },
    LockService: {
      getScriptLock: () => ({ waitLock() {}, releaseLock() {} }),
    },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: (name) => sheets.get(name) || null,
        insertSheet: (name) => {
          const sheet = makeSheet([]);
          sheets.set(name, sheet);
          return sheet;
        },
      }),
    },
  };
  vm.runInNewContext(code, context);

  const now = new Date();
  const result = context.uploadAiChatAttachment("TUDOR", {
    conversationId: "conversation-1234567890",
    id: "attachment-1234567890",
    name: "photo.png",
    mimeType: "image/png",
    size: 1024,
    fileUri: "https://generativelanguage.googleapis.com/v1beta/files/gemini-file",
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  });

  const payload = JSON.parse(result.content);
  assert.equal(payload.attachment.id, "attachment-1234567890");
  assert.equal(attachments.data[0][10], "expiresAt");
  assert.equal(attachments.data[1][4], "https://generativelanguage.googleapis.com/v1beta/files/gemini-file");
  assert.equal(attachments.data[1][10], payload.attachment.expiresAt);
  assert.equal("base64" in payload.attachment, false);
});
