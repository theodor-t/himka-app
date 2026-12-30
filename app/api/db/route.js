import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserRole, SESSION_COOKIE, verifySessionToken } from "../../lib/auth";
import {
  databaseForRoleWrite,
  readableDatabaseForRole,
} from "../../lib/access-control.mjs";
import {
  getLocalPreviewDatabase,
  isLocalPreviewRequest,
  setLocalPreviewDatabase,
} from "../../lib/local-preview.mjs";
import { normalizeDatabase } from "../../lib/database.mjs";
import { roleCanViewPage, roleCanWriteCollection } from "../../lib/access-control.mjs";
import {
  appendAuditEvents,
  createAuditEvent,
  createAuditEventsForSnapshot,
} from "../../lib/audit-log.mjs";

const getConfig = () => {
  const scriptUrl = process.env.GOOGLE_SCRIPT_URL;
  const apiKey = process.env.GOOGLE_SCRIPT_API_KEY;
  if (!scriptUrl || !apiKey) throw new Error("Google database is not configured");
  return { scriptUrl, apiKey };
};

async function recordInternalMonitoring(event) {
  try {
    const { scriptUrl, apiKey } = getConfig();
    const url = new URL(scriptUrl);
    url.searchParams.set("key", apiKey);
    url.searchParams.set("action", "recordMonitoringEvent");
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: `monitor:${randomUUID()}`,
        timestamp: new Date().toISOString(),
        ...event,
      }),
      cache: "no-store",
      redirect: "follow",
    });
  } catch (error) {
    console.error("Internal monitoring write failed", error);
  }
}

const forwardResponse = async (response) => {
  const body = await response.text();
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json(
      {
        error: `Google returned a non-JSON response (${response.status})`,
        details: body.slice(0, 300),
      },
      { status: 502 },
    );
  }
  const status = payload.status >= 400 || payload.error ? payload.status || 502 : 200;
  return NextResponse.json(payload, { status });
};

function auditEventForOperation(operation, before, after, username, role) {
  if (operation.mode === "delete" && !before) return null;
  return createAuditEvent({
    id: `audit:${randomUUID()}`,
    actor: username,
    actorRole: role,
    collection: operation.collection,
    recordId: operation.id || operation.item?.id,
    mode: operation.mode || "upsert",
    before,
    after,
    createdAt: new Date().toISOString(),
  });
}

async function appsScriptPointFallback({ scriptUrl, apiKey, incoming, role, username }) {
  const readUrl = new URL(scriptUrl);
  readUrl.searchParams.set("key", apiKey);
  const currentResponse = await fetch(readUrl, { cache: "no-store", redirect: "follow" });
  const currentBody = await currentResponse.text();
  let current;
  try {
    current = JSON.parse(currentBody);
  } catch {
    throw new Error("Google не вернул корректную базу");
  }
  if (current.status >= 400 || current.error) {
    throw new Error(current.error || "Google не доступен");
  }

  const collection = String(incoming.collection);
  const id = String(incoming.item?.id || incoming.id || "");
  if (!id) throw new Error("Record id is required");
  const rows = Array.isArray(current[collection]) ? current[collection].slice() : [];
  const index = rows.findIndex((item) => String(item.id) === id);
  const existing = index >= 0 ? rows[index] : null;
  let updatedItem = null;

  if (incoming.expectedRevision != null && existing) {
    if (Number(existing.revision || 0) !== Number(incoming.expectedRevision)) {
      return NextResponse.json({
        error: "Запись изменена другим сотрудником",
        conflict: { id, collection, current: existing },
      }, { status: 409 });
    }
  }
  if (incoming.expectedUpdatedAt && existing?.updatedAt &&
      String(existing.updatedAt) !== String(incoming.expectedUpdatedAt)) {
    return NextResponse.json({
      error: "Запись изменена другим сотрудником",
      conflict: { id, collection, current: existing },
    }, { status: 409 });
  }

  if (incoming.mode === "delete") {
    if (!existing) {
      return NextResponse.json({ ok: true, deleted: false, id });
    }
    if (index >= 0) rows.splice(index, 1);
  } else {
    const now = new Date().toISOString();
    updatedItem = {
      ...incoming.item,
      id,
      revision: Number(existing?.revision || 0) + 1,
      updatedAt: now,
    };
    if (index >= 0) rows[index] = updatedItem;
    else rows.unshift(updatedItem);
  }
  const merged = { ...current, [collection]: rows };
  const update = databaseForRoleWrite(current, merged, role, undefined, username);
  if (update.forbidden.length) {
    return NextResponse.json({
      error: `Недостаточно прав для изменения данных: ${update.forbidden.join(", ")}`,
    }, { status: 403 });
  }
  const auditEvent = auditEventForOperation(
    incoming,
    existing,
    updatedItem,
    username,
    role,
  );
  const auditedDatabase = appendAuditEvents(
    update.database,
    auditEvent ? [auditEvent] : [],
  );

  const writeUrl = new URL(scriptUrl);
  writeUrl.searchParams.set("key", apiKey);
  const writeResponse = await fetch(writeUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(auditedDatabase),
    cache: "no-store",
    redirect: "follow",
  });
  return forwardResponse(writeResponse);
}

export async function GET(request) {
  const startedAt = Date.now();
  try {
    const username = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
    if (!username) {
      await recordInternalMonitoring({
        severity: "warning",
        source: "nextjs",
        type: "auth_failure",
        message: "Database request without a valid session",
        path: "/api/db",
        status: 401,
      });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const role = getUserRole(username);
    const requestUrl = new URL(request.url);
    const archiveAction = requestUrl.searchParams.get("auditArchive");
    if (archiveAction) {
      if (!roleCanViewPage(role, "logs")) {
        return NextResponse.json({ error: "Недостаточно прав для просмотра журнала" }, { status: 403 });
      }
      if (!["years", "year"].includes(archiveAction)) {
        return NextResponse.json({ error: "Неизвестный запрос архива журнала" }, { status: 400 });
      }
      const year = requestUrl.searchParams.get("year") || "";
      if (archiveAction === "year" && !/^\d{4}$/.test(year)) {
        return NextResponse.json({ error: "Некорректный год архива" }, { status: 400 });
      }
      if (isLocalPreviewRequest(request)) {
        return NextResponse.json(archiveAction === "years"
          ? { years: [] }
          : { year, logs: [] });
      }
      const { scriptUrl, apiKey } = getConfig();
      const archiveUrl = new URL(scriptUrl);
      archiveUrl.searchParams.set("key", apiKey);
      archiveUrl.searchParams.set(
        "action",
        archiveAction === "years" ? "listAuditArchiveYears" : "listAuditArchive",
      );
      if (archiveAction === "year") archiveUrl.searchParams.set("year", year);
      const response = await fetch(archiveUrl, { cache: "no-store", redirect: "follow" });
      const body = await response.text();
      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        return NextResponse.json(
          { error: `Google returned a non-JSON response (${response.status})` },
          { status: 502 },
        );
      }
      if (payload.status >= 400 || payload.error) {
        return NextResponse.json(payload, { status: payload.status || 502 });
      }
      const expectedProperty = archiveAction === "years" ? "years" : "logs";
      if (!Array.isArray(payload[expectedProperty])) {
        return NextResponse.json(
          {
            error: "Ответ Apps Script не содержит архив. Проверьте, что приложение обращается к развертыванию с обработчиком архива.",
          },
          { status: 502 },
        );
      }
      return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
    }
    if (isLocalPreviewRequest(request)) {
      return NextResponse.json(
        readableDatabaseForRole(getLocalPreviewDatabase(), role, username),
        {
          headers: {
            "Cache-Control": "no-store",
            "X-Database-Mode": "local-preview",
          },
        },
      );
    }
    const { scriptUrl, apiKey } = getConfig();
    const url = new URL(scriptUrl);
    url.searchParams.set("key", apiKey);
    const response = await fetch(url, { cache: "no-store", redirect: "follow" });
    const body = await response.text();
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return NextResponse.json(
        { error: `Google returned a non-JSON response (${response.status})`, details: body.slice(0, 300) },
        { status: 502 },
      );
    }
    const status = payload.status >= 400 || payload.error ? payload.status || 502 : 200;
    const durationMs = Date.now() - startedAt;
    if (durationMs >= 3000) {
      await recordInternalMonitoring({
        severity: "warning",
        source: "nextjs",
        type: "slow_request",
        message: "Database request took longer than 3 seconds",
        path: "/api/db",
        status,
        durationMs,
        username,
      });
    }
    if (status === 401) {
      await recordInternalMonitoring({
        severity: "error",
        source: "apps_script",
        type: "apps_script_auth_failure",
        message: "Apps Script rejected API key",
        path: "/api/db",
        status: 401,
        durationMs,
        username,
      });
      return NextResponse.json(
        {
          error: "Google Apps Script отклонил API-ключ. URL GOOGLE_SCRIPT_URL ведёт на другое развертывание или проект.",
          code: "GOOGLE_SCRIPT_API_KEY_REJECTED",
        },
        { status: 502 },
      );
    }
    return status >= 400
      ? NextResponse.json(payload, { status })
      : NextResponse.json(readableDatabaseForRole(payload, role, username));
  } catch (error) {
    await recordInternalMonitoring({
      severity: "error",
      source: "nextjs",
      type: "api_db_error",
      message: error.message,
      path: "/api/db",
      status: 500,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  const startedAt = Date.now();
  try {
    const username = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
    if (!username) {
      await recordInternalMonitoring({
        severity: "warning",
        source: "nextjs",
        type: "auth_failure",
        message: "Write request without a valid session",
        path: "/api/db",
        status: 401,
      });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const role = getUserRole(username);
    let incoming;
    try {
      incoming = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid database payload" }, { status: 400 });
    }
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
      return NextResponse.json({ error: "Invalid database payload" }, { status: 400 });
    }

    if (Array.isArray(incoming.operations)) {
      if (!incoming.operations.length || incoming.operations.some((operation) =>
        !operation?.collection || !roleCanWriteCollection(role, operation.collection),
      )) {
        return NextResponse.json(
          { error: "Недостаточно прав для изменения одной или нескольких коллекций" },
          { status: 403 },
        );
      }
      const operationKeys = new Set();
      for (const operation of incoming.operations) {
        const id = String(operation.id || operation.item?.id || "");
        if (!id) return NextResponse.json({ error: "Record id is required" }, { status: 400 });
        const key = `${operation.collection}:${id}`;
        if (operationKeys.has(key)) {
          return NextResponse.json(
            { error: "Запись повторяется в одном пакете изменений" },
            { status: 400 },
          );
        }
        operationKeys.add(key);
      }
      if (isLocalPreviewRequest(request)) {
        const current = getLocalPreviewDatabase();
        const auditEvents = [];
        const collections = Object.fromEntries(
          [...new Set(incoming.operations.map((operation) => operation.collection))]
            .map((collection) => [collection, [...(current[collection] || [])]]),
        );
        for (const operation of incoming.operations) {
          const rows = collections[operation.collection];
          const id = String(operation.id || operation.item?.id || "");
          if (!id) return NextResponse.json({ error: "Record id is required" }, { status: 400 });
          const index = rows.findIndex((item) => String(item.id) === id);
          const existing = index >= 0 ? rows[index] : null;
          if (
            existing &&
            operation.expectedRevision != null &&
            Number(existing.revision || 0) !== Number(operation.expectedRevision)
          ) {
            return NextResponse.json({
              error: "Запись изменена другим сотрудником",
              conflict: { id, collection: operation.collection, current: existing },
            }, { status: 409 });
          }
          if (
            existing &&
            operation.expectedUpdatedAt &&
            existing.updatedAt &&
            String(existing.updatedAt) !== String(operation.expectedUpdatedAt)
          ) {
            return NextResponse.json({
              error: "Запись изменена другим сотрудником",
              conflict: { id, collection: operation.collection, current: existing },
            }, { status: 409 });
          }
          if (operation.mode === "delete") {
            if (index >= 0) {
              rows.splice(index, 1);
              auditEvents.push(auditEventForOperation(
                operation,
                existing,
                null,
                username,
                role,
              ));
            }
            continue;
          }
          if (!operation.item || typeof operation.item !== "object" || Array.isArray(operation.item)) {
            return NextResponse.json({ error: "Record item is required" }, { status: 400 });
          }
          const item = {
            ...operation.item,
            id,
            revision: Number(existing?.revision || 0) + 1,
            updatedAt: new Date().toISOString(),
          };
          if (index >= 0) rows[index] = item;
          else rows.unshift(item);
          auditEvents.push(auditEventForOperation(
            operation,
            existing,
            item,
            username,
            role,
          ));
        }
        const database = setLocalPreviewDatabase(appendAuditEvents(
          { ...current, ...collections },
          auditEvents,
        ));
        return NextResponse.json(readableDatabaseForRole(database, role, username));
      }

      const { scriptUrl, apiKey } = getConfig();
      const url = new URL(scriptUrl);
      url.searchParams.set("key", apiKey);
      url.searchParams.set("action", "patchCollections");
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...incoming,
          auditActor: username,
          auditRole: role,
        }),
        cache: "no-store",
        redirect: "follow",
      });
      let compatibilityPayload = null;
      try {
        compatibilityPayload = await response.clone().json();
      } catch {
        compatibilityPayload = null;
      }
      const needsPointFallback =
        String(compatibilityPayload?.error || "").includes("Invalid collection") ||
        String(compatibilityPayload?.error || "").includes("Unknown database collection") ||
        String(compatibilityPayload?.error || "").includes("Invalid database");
      if (!needsPointFallback) return forwardResponse(response);

      for (const operation of incoming.operations) {
        const pointIncoming = operation.mode === "delete"
          ? {
              collection: operation.collection,
              id: operation.id,
              mode: "delete",
              expectedRevision: operation.expectedRevision,
              expectedUpdatedAt: operation.expectedUpdatedAt,
            }
          : operation;
        const fallbackResponse = await appsScriptPointFallback({
          scriptUrl,
          apiKey,
          incoming: pointIncoming,
          role,
          username,
        });
        if (fallbackResponse.status >= 400) return fallbackResponse;
      }
      return NextResponse.json({ ok: true, compatibleFallback: true });
    }

    if (incoming.collection && incoming.item) {
      if (!roleCanWriteCollection(role, incoming.collection)) {
        return NextResponse.json({ error: "Недостаточно прав для изменения этой коллекции" }, { status: 403 });
      }
      if (isLocalPreviewRequest(request)) {
        const current = getLocalPreviewDatabase();
        const rows = Array.isArray(current[incoming.collection])
          ? current[incoming.collection].slice()
          : [];
        const id = String(incoming.item.id || "");
        if (!id) return NextResponse.json({ error: "Record id is required" }, { status: 400 });
        const index = rows.findIndex((item) => String(item.id) === id);
        const existing = index >= 0 ? rows[index] : null;
        if (
          existing &&
          incoming.expectedRevision != null &&
          Number(existing.revision || 0) !== Number(incoming.expectedRevision)
        ) {
          return NextResponse.json({
            error: "Запись изменена другим сотрудником",
            conflict: { id, collection: incoming.collection, current: existing },
          }, { status: 409 });
        }
        if (
          existing &&
          incoming.expectedUpdatedAt &&
          existing.updatedAt &&
          String(existing.updatedAt) !== String(incoming.expectedUpdatedAt)
        ) {
          return NextResponse.json({
            error: "Запись изменена другим сотрудником",
            conflict: { id, collection: incoming.collection, current: existing },
          }, { status: 409 });
        }
        const now = new Date().toISOString();
        const item = {
          ...incoming.item,
          id,
          revision: Number(existing?.revision || 0) + 1,
          updatedAt: now,
        };
        if (index >= 0) rows[index] = item;
        else rows.unshift(item);
        const auditEvent = auditEventForOperation(
          incoming,
          existing,
          item,
          username,
          role,
        );
        const database = setLocalPreviewDatabase(appendAuditEvents({
          ...current,
          [incoming.collection]: rows,
        }, auditEvent ? [auditEvent] : []));
        return NextResponse.json({
          ok: true,
          item,
          ...readableDatabaseForRole(database, role, username),
        });
      }
      const { scriptUrl, apiKey } = getConfig();
      const url = new URL(scriptUrl);
      url.searchParams.set("key", apiKey);
      url.searchParams.set("action", "patchCollection");
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...incoming,
          auditActor: username,
          auditRole: role,
        }),
        cache: "no-store",
        redirect: "follow",
      });
      let compatibilityPayload = null;
      try {
        compatibilityPayload = await response.clone().json();
      } catch {
        compatibilityPayload = null;
      }
      if (
        String(compatibilityPayload?.error || "").includes("Invalid collection")
      ) {
        return appsScriptPointFallback({ scriptUrl, apiKey, incoming, role, username });
      }
      return forwardResponse(response);
    }

    if (isLocalPreviewRequest(request)) {
      incoming = normalizeDatabase(incoming);
      const current = getLocalPreviewDatabase();
      incoming.logs = current.logs || [];
      incoming.systemEvents = current.systemEvents || [];
      const update = databaseForRoleWrite(current, incoming, role, undefined, username);
      if (update.forbidden.length) {
        return NextResponse.json(
          { error: `Недостаточно прав для изменения данных: ${update.forbidden.join(", ")}` },
          { status: 403 },
        );
      }
      const auditEvents = createAuditEventsForSnapshot({
        current,
        next: update.database,
        actor: username,
        actorRole: role,
        createId: () => `audit:${randomUUID()}`,
        createdAt: new Date().toISOString(),
      });
      const database = setLocalPreviewDatabase(
        appendAuditEvents(update.database, auditEvents),
      );
      return NextResponse.json(readableDatabaseForRole(database, role, username), {
        headers: {
          "Cache-Control": "no-store",
          "X-Database-Mode": "local-preview",
        },
      });
    }
    const { scriptUrl, apiKey } = getConfig();
    const url = new URL(scriptUrl);
    url.searchParams.set("key", apiKey);
    const currentResponse = await fetch(url, { cache: "no-store", redirect: "follow" });
    const currentBody = await currentResponse.text();
    let current;
    try {
      current = JSON.parse(currentBody);
    } catch {
      return NextResponse.json(
        { error: `Google returned a non-JSON response (${currentResponse.status})`, details: currentBody.slice(0, 300) },
        { status: 502 },
      );
    }
    const currentStatus = current.status >= 400 || current.error ? current.status || 502 : 200;
    if (currentStatus >= 400) return NextResponse.json(current, { status: currentStatus });

    incoming = normalizeDatabase(incoming);
    incoming.logs = current.logs || [];
    incoming.systemEvents = current.systemEvents || [];
    const update = databaseForRoleWrite(current, incoming, role, undefined, username);
    if (update.forbidden.length) {
      return NextResponse.json(
        { error: `Недостаточно прав для изменения данных: ${update.forbidden.join(", ")}` },
        { status: 403 },
      );
    }
    const auditEvents = createAuditEventsForSnapshot({
      current,
      next: update.database,
      actor: username,
      actorRole: role,
      createId: () => `audit:${randomUUID()}`,
      createdAt: new Date().toISOString(),
    });
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(appendAuditEvents(update.database, auditEvents)),
      redirect: "follow",
    });
    return forwardResponse(response);
  } catch (error) {
    await recordInternalMonitoring({
      severity: "error",
      source: "nextjs",
      type: "api_db_write_error",
      message: error.message,
      path: "/api/db",
      status: 500,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const username = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
    if (!username) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const role = getUserRole(username);
    let incoming;
    try {
      incoming = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid delete payload" }, { status: 400 });
    }
    if (
      !incoming ||
      typeof incoming !== "object" ||
      Array.isArray(incoming) ||
      !incoming.collection ||
      !incoming.id
    ) {
      return NextResponse.json({ error: "Invalid delete payload" }, { status: 400 });
    }
    if (!roleCanWriteCollection(role, incoming.collection)) {
      return NextResponse.json({ error: "Недостаточно прав для изменения этой коллекции" }, { status: 403 });
    }
    if (isLocalPreviewRequest(request)) {
      const current = getLocalPreviewDatabase();
      const sourceRows = Array.isArray(current[incoming.collection])
        ? current[incoming.collection]
        : [];
      const existing = sourceRows.find((item) => String(item.id) === String(incoming.id));
      if (
        existing &&
        incoming.expectedRevision != null &&
        Number(existing.revision || 0) !== Number(incoming.expectedRevision)
      ) {
        return NextResponse.json({
          error: "Запись изменена другим сотрудником",
          conflict: { id: incoming.id, collection: incoming.collection, current: existing },
        }, { status: 409 });
      }
      if (
        existing &&
        incoming.expectedUpdatedAt &&
        existing.updatedAt &&
        String(existing.updatedAt) !== String(incoming.expectedUpdatedAt)
      ) {
        return NextResponse.json({
          error: "Запись изменена другим сотрудником",
          conflict: { id: incoming.id, collection: incoming.collection, current: existing },
        }, { status: 409 });
      }
      const rows = sourceRows.filter((item) => String(item.id) !== String(incoming.id));
      const auditEvent = auditEventForOperation(
        { ...incoming, mode: "delete" },
        existing,
        null,
        username,
        role,
      );
      const database = setLocalPreviewDatabase(appendAuditEvents({
        ...current,
        [incoming.collection]: rows,
      }, auditEvent ? [auditEvent] : []));
      return NextResponse.json(readableDatabaseForRole(database, role, username));
    }
    const { scriptUrl, apiKey } = getConfig();
    const url = new URL(scriptUrl);
    url.searchParams.set("key", apiKey);
    url.searchParams.set("action", "patchCollection");
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        collection: incoming.collection,
        id: incoming.id,
        expectedUpdatedAt: incoming.expectedUpdatedAt,
        mode: "delete",
        auditActor: username,
        auditRole: role,
      }),
      cache: "no-store",
      redirect: "follow",
    });
    let compatibilityPayload = null;
    try {
      compatibilityPayload = await response.clone().json();
    } catch {
      compatibilityPayload = null;
    }
    if (
      String(compatibilityPayload?.error || "").includes("Invalid collection")
    ) {
      return appsScriptPointFallback({
        scriptUrl,
        apiKey,
        incoming: {
          collection: incoming.collection,
          id: incoming.id,
          mode: "delete",
          expectedUpdatedAt: incoming.expectedUpdatedAt,
        },
        role,
        username,
      });
    }
    return forwardResponse(response);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
