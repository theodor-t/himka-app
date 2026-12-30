/**
 * ANGEL DETAILING database API.
 * Store API_KEY in Project Settings > Script properties.
 */
const SPREADSHEET_ID = "1oeCmLQMyshlypcv0oZ_xy0v_jouelNv8pG71_BuoA1o";
const DATABASE_SHEET = "Database";
const DATABASE_CHUNK_HEADER = "ANGEL_DB_CHUNKED_V1";
const DATABASE_CHUNK_SIZE = 40000;
const DB_SCHEMA_VERSION = 6;
const REQUIRED_COLLECTIONS = [
  "clients",
  "expenses",
  "incomes",
  "warehouse",
  "withdrawals",
  "debts",
  "windows",
  "logs",
  "stockMovements",
  "services",
  "videoDescriptions",
  "messageTemplates",
];
const EXTENDED_COLLECTIONS = [
  "customers",
  "vehicles",
  "orders",
  "inspections",
  "waitlistEntries",
  "servicePackages",
  "loyaltyTransactions",
  "reminders",
  "notifications",
  "notificationPreferences",
  "suppliers",
  "supplierPayments",
  "workPosts",
  "financialGoals",
  "financeSettings",
  "employeeProfiles",
  "systemEvents",
  "advisorRecommendations",
];

function doGet(e) {
  if (!isAuthorized(e)) return jsonResponse({ error: "Unauthorized" }, 401);

  if (String(e?.parameter?.action || "").indexOf("aiChat") === 0) {
    try {
      return handleAiChatGet(e);
    } catch (error) {
      return jsonResponse({ error: error.message }, 500);
    }
  }

  if (e?.parameter?.action === "getInspectionFile") {
    try {
      return getInspectionFile(e.parameter.id);
    } catch (error) {
      return jsonResponse({ error: error.message }, 500);
    }
  }

  if (e?.parameter?.action === "listMonitoringEvents") {
    try {
      return jsonResponse({ events: listMonitoringEvents() });
    } catch (error) {
      return jsonResponse({ error: error.message }, 500);
    }
  }

  if (e?.parameter?.action === "listAuditArchiveYears" ||
      e?.parameter?.action === "listAuditArchive") {
    const archiveLock = LockService.getScriptLock();
    try {
      archiveLock.waitLock(30000);
      if (e.parameter.action === "listAuditArchiveYears") {
        return jsonResponse({ years: getAuditArchiveYears() });
      }
      return jsonResponse({
        year: String(e.parameter.year || ""),
        logs: getAuditArchiveLogs(e.parameter.year),
      });
    } catch (error) {
      return jsonResponse({ error: error.message }, 500);
    } finally {
      if (archiveLock.hasLock()) archiveLock.releaseLock();
    }
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    const result = removeExpiredWindowsFromDatabase(readDatabase(), new Date());
    if (result.expired.length) writeDatabase(result.database);
    return jsonResponse(result.database);
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function doPost(e) {
  if (!isAuthorized(e)) return jsonResponse({ error: "Unauthorized" }, 401);

  try {
    if (!e?.postData?.contents) throw new Error("Request body is empty");
    if (e?.parameter?.action === "recordMonitoringEvent") {
      return recordMonitoringEvent(e.postData.contents);
    }
    if (e?.parameter?.action === "patchCollection") {
      return patchDatabaseCollection(e.postData.contents);
    }
    if (e?.parameter?.action === "patchCollections") {
      return patchDatabaseCollections(e.postData.contents);
    }
    if (e?.parameter?.action === "mergeNotifications") {
      return mergeNotifications(e.postData.contents);
    }
    if (e?.parameter?.action === "claimNotificationAiSlot") {
      return claimNotificationAiSlot();
    }
    if (e?.parameter?.action === "uploadInspectionFile") {
      return uploadInspectionFile(e.postData.contents);
    }

    if (e?.parameter?.action === "deleteInspectionFile") {
      return deleteInspectionFile(e.postData.contents);
    }
    if (String(e?.parameter?.action || "").indexOf("aiChat") === 0) {
      return handleAiChatPost(e.parameter.action, e.postData.contents);
    }
    const data = JSON.parse(e.postData.contents);
    validateDatabase(data);
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const now = new Date();
      const current = removeExpiredWindowsFromDatabase(readDatabase(), now);
      if (current.expired.length) writeDatabase(current.database);
      const incoming = removeExpiredWindowsFromDatabase(data, now);
      const currentSystemEvents = Array.isArray(current.database.systemEvents)
        ? current.database.systemEvents
        : [];
      const currentSystemEventIds = new Set(currentSystemEvents.map(function (event) {
        return String(event.id);
      }));
      incoming.database.systemEvents = (incoming.database.systemEvents || [])
        .filter(function (event) {
          return !currentSystemEventIds.has(String(event.id));
        })
        .concat(currentSystemEvents);
      const incomingLogIds = new Set(incoming.database.logs.map(function (log) {
        return String(log.id);
      }));
      const existingExpirationLogs = current.database.logs.filter(function (log) {
        return String(log.id).indexOf("system-expired-window:") === 0;
      });
      const existingSmartNotificationLogs = current.database.logs.filter(function (log) {
        return String(log.id).indexOf("system-smart-notification:") === 0;
      });
      const existingAuditLogs = current.database.logs.filter(function (log) {
        return log.type === "audit";
      });
      incoming.database.logs = existingExpirationLogs
        .concat(existingSmartNotificationLogs)
        .concat(existingAuditLogs)
        .filter(function (log, index, logs) {
          return !incomingLogIds.has(String(log.id)) &&
            logs.findIndex(function (candidate) {
              return String(candidate.id) === String(log.id);
            }) === index;
        })
        .concat(incoming.database.logs);
      writeDatabase(incoming.database);
    } finally {
      lock.releaseLock();
    }
    return jsonResponse({ ok: true });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
}

const AI_CHAT_CONVERSATIONS_SHEET = "AI Chat Conversations";
const AI_CHAT_MESSAGES_SHEET = "AI Chat Messages";
const AI_CHAT_ATTACHMENTS_SHEET = "AI Chat Attachments";
const AI_CHAT_MAX_FILE_BYTES = 3 * 1024 * 1024;
const AI_CHAT_FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain", "text/csv"];

function handleAiChatGet(e) {
  const action = String(e?.parameter?.action || "");
  const username = validateAiChatUsername(e?.parameter?.username);
  if (action === "aiChatList") {
    return jsonResponse({ conversations: listAiChatConversations(username) }, 200);
  }
  if (action === "aiChatGet") {
    const result = getAiChatConversation(username, e.parameter.id);
    return jsonResponse(result, result.status || 200);
  }
  if (action === "aiChatAttachment") {
    return getAiChatAttachment(username, e.parameter.conversationId, e.parameter.id);
  }
  return jsonResponse({ error: "Unknown AI chat action" }, 400);
}

function handleAiChatPost(action, contents) {
  const request = JSON.parse(contents);
  const username = validateAiChatUsername(request?.username);
  if (action === "aiChatCreate") return createAiChatConversation(username, request);
  if (action === "aiChatSaveMessage") return saveAiChatMessage(username, request);
  if (action === "aiChatRename") return renameAiChatConversation(username, request);
  if (action === "aiChatDelete") return deleteAiChatConversation(username, request);
  if (action === "aiChatUploadAttachment") return uploadAiChatAttachment(username, request);
  if (action === "aiChatDeleteAttachment") return deleteAiChatAttachment(username, request);
  return jsonResponse({ error: "Unknown AI chat action" }, 400);
}

function validateAiChatUsername(value) {
  const username = String(value || "");
  if (!/^[A-Z0-9._-]{1,60}$/.test(username)) throw new Error("Invalid AI chat owner");
  return username;
}

function validateAiChatId(value) {
  const id = String(value || "");
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(id)) throw new Error("Invalid AI chat ID");
  return id;
}

function aiChatSheet(name, headers) {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else {
    const storedHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    const canAddExpiryColumn = headers[headers.length - 1] === "expiresAt" &&
      storedHeaders[storedHeaders.length - 1] === "" &&
      headers.slice(0, -1).every(function (header, index) {
        return storedHeaders[index] === header;
      });
    if (canAddExpiryColumn) {
      sheet.getRange(1, headers.length).setValue("expiresAt");
    } else if (headers.some(function (header, index) { return storedHeaders[index] !== header; })) {
      throw new Error("Invalid AI chat sheet structure: " + name);
    }
  }
  return sheet;
}

function aiChatConversationSheet() {
  return aiChatSheet(AI_CHAT_CONVERSATIONS_SHEET, [
    "id", "username", "mode", "title", "preview", "createdAt", "updatedAt",
  ]);
}

function aiChatMessageSheet() {
  return aiChatSheet(AI_CHAT_MESSAGES_SHEET, [
    "id", "conversationId", "username", "role", "content", "createdAt",
    "attachmentsJson", "metadataJson",
  ]);
}

function aiChatAttachmentSheet() {
  return aiChatSheet(AI_CHAT_ATTACHMENTS_SHEET, [
    "id", "conversationId", "messageId", "username", "fileId", "name", "mimeType",
    "size", "createdAt", "status", "expiresAt",
  ]);
}

function aiChatRows(sheet) {
  const lastRow = sheet.getLastRow();
  return lastRow < 2 ? [] : sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
}

function aiChatConversationFromRow(row) {
  return {
    id: String(row[0]),
    mode: String(row[2]),
    title: String(row[3]),
    preview: String(row[4] || ""),
    createdAt: String(row[5]),
    updatedAt: String(row[6]),
  };
}

function listAiChatConversations(username) {
  return aiChatRows(aiChatConversationSheet())
    .filter(function (row) { return String(row[1]) === username; })
    .map(aiChatConversationFromRow)
    .sort(function (a, b) { return b.updatedAt.localeCompare(a.updatedAt); })
    .slice(0, 100);
}

function findAiChatConversation(username, id) {
  const conversationId = validateAiChatId(id);
  const sheet = aiChatConversationSheet();
  const rows = aiChatRows(sheet);
  const index = rows.findIndex(function (row) { return String(row[0]) === conversationId; });
  if (index < 0 || String(rows[index][1]) !== username) return null;
  return { sheet: sheet, row: rows[index], rowNumber: index + 2 };
}

function getAiChatConversation(username, id) {
  const found = findAiChatConversation(username, id);
  if (!found) return { error: "AI chat not found", status: 404 };
  const messages = aiChatRows(aiChatMessageSheet())
    .filter(function (row) {
      return String(row[1]) === String(found.row[0]) && String(row[2]) === username;
    })
    .map(function (row) {
      let attachments = [];
      let metadata = {};
      try {
        attachments = JSON.parse(String(row[6] || "[]"));
        metadata = JSON.parse(String(row[7] || "{}"));
      } catch (error) {
        throw new Error("Invalid AI chat message metadata");
      }
      return {
        id: String(row[0]),
        role: String(row[3]),
        content: String(row[4]),
        createdAt: String(row[5]),
        attachments: attachments,
        metadata: metadata,
      };
    });
  const pendingAttachments = aiChatRows(aiChatAttachmentSheet())
    .filter(function (row) {
      return String(row[1]) === String(found.row[0]) &&
        String(row[3]) === username && String(row[9]) === "pending";
    })
    .map(aiChatAttachmentFromRow);
  return {
    conversation: aiChatConversationFromRow(found.row),
    messages: messages,
    pendingAttachments: pendingAttachments,
  };
}

function createAiChatConversation(username, request) {
  const id = validateAiChatId(request?.id);
  const mode = String(request?.mode || "");
  if (mode !== "crm" && mode !== "general") throw new Error("Invalid AI chat mode");
  const title = cleanAiChatTitle(request?.title) || "Новый чат";
  const now = new Date().toISOString();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = aiChatConversationSheet();
    const existing = aiChatRows(sheet).find(function (row) { return String(row[0]) === id; });
    if (existing) {
      if (String(existing[1]) !== username) throw new Error("AI chat ID already exists");
      return jsonResponse({ conversation: aiChatConversationFromRow(existing) }, 200);
    }
    sheet.appendRow([id, username, mode, title, "", now, now]);
    return jsonResponse({
      conversation: { id: id, mode: mode, title: title, preview: "", createdAt: now, updatedAt: now },
    }, 200);
  } finally {
    lock.releaseLock();
  }
}

function saveAiChatMessage(username, request) {
  const conversationId = validateAiChatId(request?.conversationId);
  const messageId = validateAiChatId(request?.message?.id);
  const role = String(request?.message?.role || "");
  const content = String(request?.message?.content || "");
  if (!["user", "assistant"].includes(role) || !content.trim() || content.length > 10000) {
    throw new Error("Invalid AI chat message");
  }
  const attachmentIds = Array.isArray(request.attachmentIds) ? request.attachmentIds : [];
  if (role !== "user" && attachmentIds.length) throw new Error("Only user messages can have attachments");
  if (attachmentIds.length > 3) throw new Error("A message can contain at most 3 attachments");

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const found = findAiChatConversation(username, conversationId);
    if (!found) return jsonResponse({ error: "AI chat not found" }, 404);
    const messageSheet = aiChatMessageSheet();
    const existing = aiChatRows(messageSheet).find(function (row) { return String(row[0]) === messageId; });
    if (existing) {
      if (String(existing[1]) !== conversationId || String(existing[2]) !== username) {
        throw new Error("AI chat message ID already exists");
      }
      const savedAttachments = JSON.parse(String(existing[6] || "[]"));
      if (savedAttachments.length) {
        const attachmentSheet = aiChatAttachmentSheet();
        const attachmentRows = aiChatRows(attachmentSheet);
        savedAttachments.forEach(function (savedAttachment) {
          const index = attachmentRows.findIndex(function (row) {
            return String(row[0]) === String(savedAttachment.id);
          });
          if (index < 0) return;
          const row = attachmentRows[index];
          if (
            String(row[1]) === conversationId &&
            String(row[3]) === username &&
            (String(row[9]) === "pending" ||
              (String(row[9]) === "linked" && String(row[2]) === messageId))
          ) {
            attachmentSheet.getRange(index + 2, 3).setValue(messageId);
            attachmentSheet.getRange(index + 2, 10).setValue("linked");
          }
        });
      }
      return jsonResponse({
        message: {
          id: String(existing[0]),
          role: String(existing[3]),
          content: String(existing[4]),
          createdAt: String(existing[5]),
          attachments: JSON.parse(String(existing[6] || "[]")),
          metadata: JSON.parse(String(existing[7] || "{}")),
        },
      }, 200);
    }

    const attachmentSheet = aiChatAttachmentSheet();
    const attachmentRows = aiChatRows(attachmentSheet);
    const selectedAttachments = attachmentIds.map(function (id) {
      const attachmentId = validateAiChatId(id);
      const index = attachmentRows.findIndex(function (row) { return String(row[0]) === attachmentId; });
      if (index < 0) throw new Error("AI chat attachment not found");
      const row = attachmentRows[index];
      if (
        String(row[1]) !== conversationId ||
        String(row[3]) !== username ||
        String(row[9]) !== "pending"
      ) {
        throw new Error("AI chat attachment is unavailable");
      }
      return { row: row, rowNumber: index + 2 };
    });
    const attachments = selectedAttachments.map(function (item) {
      return aiChatAttachmentFromRow(item.row);
    });

    const createdAt = String(request.message.createdAt || new Date().toISOString());
    const metadata = request.message.metadata && typeof request.message.metadata === "object"
      ? request.message.metadata
      : {};
    messageSheet.appendRow([
      messageId, conversationId, username, role, content.trim(), createdAt,
      JSON.stringify(attachments), JSON.stringify(metadata),
    ]);
    selectedAttachments.forEach(function (item) {
      attachmentSheet.getRange(item.rowNumber, 3).setValue(messageId);
      attachmentSheet.getRange(item.rowNumber, 10).setValue("linked");
    });
    const conversation = found.row.slice();
    conversation[4] = content.trim().slice(0, 200);
    conversation[6] = new Date().toISOString();
    if (role === "user" && (!String(conversation[3]) || String(conversation[3]) === "Новый чат")) {
      conversation[3] = cleanAiChatTitle(content) || "Новый чат";
    }
    found.sheet.getRange(found.rowNumber, 1, 1, conversation.length).setValues([conversation]);
    return jsonResponse({
      message: {
        id: messageId,
        role: role,
        content: content.trim(),
        createdAt: createdAt,
        attachments: attachments,
        metadata: metadata,
      },
    }, 200);
  } finally {
    lock.releaseLock();
  }
}

function renameAiChatConversation(username, request) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const found = findAiChatConversation(username, request?.id);
    if (!found) return jsonResponse({ error: "AI chat not found" }, 404);
    const title = cleanAiChatTitle(request?.title);
    if (!title) throw new Error("Invalid AI chat title");
    found.sheet.getRange(found.rowNumber, 4).setValue(title);
    found.sheet.getRange(found.rowNumber, 7).setValue(new Date().toISOString());
    const row = found.row.slice();
    row[3] = title;
    row[6] = new Date().toISOString();
    return jsonResponse({ conversation: aiChatConversationFromRow(row) }, 200);
  } finally {
    lock.releaseLock();
  }
}

function deleteAiChatConversation(username, request) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const found = findAiChatConversation(username, request?.id);
    if (!found) return jsonResponse({ error: "AI chat not found" }, 404);
    const attachmentSheet = aiChatAttachmentSheet();
    deleteAiChatRows(aiChatMessageSheet(), function (row) {
      return String(row[1]) === String(found.row[0]) && String(row[2]) === username;
    });
    deleteAiChatRows(attachmentSheet, function (row) {
      return String(row[1]) === String(found.row[0]) && String(row[3]) === username;
    });
    found.sheet.deleteRow(found.rowNumber);
    return jsonResponse({ ok: true }, 200);
  } finally {
    lock.releaseLock();
  }
}

function deleteAiChatRows(sheet, predicate) {
  const rows = aiChatRows(sheet);
  for (let index = rows.length - 1; index >= 0; index--) {
    if (predicate(rows[index])) sheet.deleteRow(index + 2);
  }
}

function uploadAiChatAttachment(username, request) {
  const conversationId = validateAiChatId(request?.conversationId);
  const id = validateAiChatId(request?.id);
  const mimeType = String(request?.mimeType || "");
  const fileUri = String(request?.fileUri || "");
  const size = Number(request?.size);
  const createdAtValue = Date.parse(String(request?.createdAt || ""));
  const createdAt = Number.isFinite(createdAtValue)
    ? new Date(createdAtValue)
    : new Date();
  const requestedExpiry = Date.parse(String(request?.expiresAt || ""));
  const maxExpiry = createdAt.getTime() + 48 * 60 * 60 * 1000 + 5 * 60 * 1000;
  const expiresAt = Number.isFinite(requestedExpiry) &&
      requestedExpiry > createdAt.getTime() &&
      requestedExpiry <= maxExpiry
    ? new Date(requestedExpiry)
    : new Date(createdAt.getTime() + 48 * 60 * 60 * 1000);
  if (!AI_CHAT_FILE_TYPES.includes(mimeType)) throw new Error("Unsupported AI chat file type");
  if (!/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/files\/[A-Za-z0-9_-]+$/.test(fileUri)) {
    throw new Error("Invalid Gemini file URI");
  }
  if (!Number.isSafeInteger(size) || size <= 0 || size > AI_CHAT_MAX_FILE_BYTES) {
    throw new Error("Invalid Gemini file size");
  }
  if (expiresAt.getTime() <= Date.now()) throw new Error("Gemini file has expired");
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (!findAiChatConversation(username, conversationId)) {
      return jsonResponse({ error: "AI chat not found" }, 404);
    }
    const fileName = String(request.name || "ai-attachment")
      .replace(/[\\/:*?"<>|\r\n]/g, "_")
      .slice(0, 120);
    aiChatAttachmentSheet().appendRow([
      id, conversationId, "", username, fileUri, fileName, mimeType,
      size, createdAt.toISOString(), "pending", expiresAt.toISOString(),
    ]);
    return jsonResponse({
      attachment: {
        id: id, conversationId: conversationId, name: fileName, mimeType: mimeType,
        size: size, createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString(),
      },
    }, 200);
  } finally {
    lock.releaseLock();
  }
}

function getAiChatAttachment(username, conversationId, id) {
  const conversation = findAiChatConversation(username, conversationId);
  if (!conversation) return jsonResponse({ error: "AI chat not found" }, 404);
  const attachmentId = validateAiChatId(id);
  const row = aiChatRows(aiChatAttachmentSheet()).find(function (item) {
    return String(item[0]) === attachmentId &&
      String(item[1]) === String(conversation.row[0]) &&
      String(item[3]) === username;
  });
  if (!row) return jsonResponse({ error: "AI chat attachment not found" }, 404);
  const fileUri = /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/files\/[A-Za-z0-9_-]+$/.test(String(row[4]))
    ? String(row[4])
    : "";
  return jsonResponse({
    id: attachmentId,
    name: String(row[5]),
    mimeType: String(row[6]),
    size: Number(row[7]),
    fileUri: fileUri,
    expiresAt: String(row[10] || ""),
  }, 200);
}

function deleteAiChatAttachment(username, request) {
  const conversationId = validateAiChatId(request?.conversationId);
  const attachmentId = validateAiChatId(request?.id);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (!findAiChatConversation(username, conversationId)) {
      return jsonResponse({ error: "AI chat not found" }, 404);
    }
    const sheet = aiChatAttachmentSheet();
    const rows = aiChatRows(sheet);
    const index = rows.findIndex(function (row) {
      return String(row[0]) === attachmentId &&
        String(row[1]) === conversationId &&
        String(row[3]) === username &&
        String(row[9]) === "pending";
    });
    if (index < 0) return jsonResponse({ error: "Pending AI chat attachment not found" }, 404);
    sheet.deleteRow(index + 2);
    return jsonResponse({ ok: true }, 200);
  } finally {
    lock.releaseLock();
  }
}

function aiChatAttachmentFromRow(row) {
  return {
    id: String(row[0]),
    name: String(row[5]),
    mimeType: String(row[6]),
    size: Number(row[7]),
    createdAt: String(row[8]),
    expiresAt: String(row[10] || ""),
  };
}

function cleanAiChatTitle(value) {
  return String(value || "")
    .replace(/[\u0000-\u001f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function mergeNotifications(contents) {
  const payload = JSON.parse(contents);
  if (!payload || !Array.isArray(payload.notifications)) {
    return jsonResponse({ error: "Invalid notifications payload" }, 400);
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const database = readDatabase();
    const existing = Array.isArray(database.notifications) ? database.notifications : [];
    const existingById = new Map(existing.map(function (item) {
      return [String(item.id), item];
    }));
    const incomingById = new Map(payload.notifications.map(function (item) {
      return [String(item.id), item];
    }));
    const merged = existing.map(function (item) {
      const update = incomingById.get(String(item.id));
      if (!update) return item;
      incomingById.delete(String(item.id));
      if (!update.smart) return item;
      return Object.assign({}, update, {
        readBy: Object.assign({}, item.readBy || {}, update.readBy || {}),
        archivedBy: Object.assign({}, item.archivedBy || {}, update.archivedBy || {}),
        dismissedBy: Object.assign({}, item.dismissedBy || {}, update.dismissedBy || {}),
      });
    });
    incomingById.forEach(function (item) {
      if (item && item.smart === true && typeof item.id === "string") merged.push(item);
    });
    const notificationLogs = payload.notifications.filter(function (item) {
      if (!item || item.smart !== true) return false;
      const previous = existingById.get(String(item.id));
      return !previous ||
        previous.status !== item.status ||
        previous.fingerprint !== item.fingerprint;
    }).map(function (item) {
      const updatedAt = String(item.updatedAt || new Date().toISOString());
      const parsedDate = new Date(updatedAt);
      const logDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
      return {
        id: "system-smart-notification:" + String(item.id) + ":" + updatedAt,
        datetime: Utilities.formatDate(
          logDate,
          Session.getScriptTimeZone(),
          "dd.MM.yyyy HH:mm",
        ),
        user: "Система",
        action: (existingById.has(String(item.id)) ? "Обновлён сигнал" : "Создан сигнал") +
          ": " + String(item.title || "уведомление").slice(0, 120),
      };
    });
    const currentSmartLogs = (database.logs || []).filter(function (log) {
      return String(log.id).indexOf("system-smart-notification:") === 0;
    });
    const smartLogIds = new Set(currentSmartLogs.map(function (log) {
      return String(log.id);
    }));
    const newSmartLogs = notificationLogs.filter(function (log) {
      return !smartLogIds.has(String(log.id));
    });
    database.logs = newSmartLogs.concat(database.logs || []);
    database.notifications = merged;
    writeDatabase(database);
    return jsonResponse({ ok: true, count: merged.length });
  } finally {
    lock.releaseLock();
  }
}

function claimNotificationAiSlot() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const properties = PropertiesService.getScriptProperties();
    const key = "LAST_NOTIFICATION_AI_REQUEST_AT";
    const now = Date.now();
    const lastRequest = Number(properties.getProperty(key)) || 0;
    const cooldown = 5 * 60 * 1000;
    if (now - lastRequest < cooldown) {
      return jsonResponse({
        granted: false,
        retryAfterSeconds: Math.ceil((cooldown - (now - lastRequest)) / 1000),
      });
    }
    properties.setProperty(key, String(now));
    return jsonResponse({ granted: true });
  } finally {
    lock.releaseLock();
  }
}

function uploadInspectionFile(contents) {
  const fileData = JSON.parse(contents);
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  const maxBytes = 5 * 1024 * 1024;
  if (!fileData || !allowedTypes.includes(fileData.mimeType)) {
    return jsonResponse({ error: "Unsupported file type" }, 400);
  }
  if (
    typeof fileData.base64 !== "string" ||
    fileData.base64.length > Math.ceil(maxBytes * 4 / 3) + 8 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(fileData.base64)
  ) {
    return jsonResponse({ error: "Invalid or oversized file" }, 400);
  }

  const bytes = Utilities.base64Decode(fileData.base64);
  if (
    !bytes.length ||
    bytes.length > maxBytes ||
    Number(fileData.size) !== bytes.length ||
    !hasImageSignature(bytes, fileData.mimeType)
  ) {
    return jsonResponse({ error: "Invalid or oversized file" }, 400);
  }
  const fileName = String(fileData.name || "inspection-photo")
    .replace(/[\\/:*?"<>|\r\n]/g, "_")
    .slice(0, 120);
  const folder = getInspectionFolder();
  const file = folder.createFile(
    Utilities.newBlob(bytes, fileData.mimeType, fileName),
  );
  file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  const cleanupToken =
    Utilities.getUuid().replace(/-/g, "") +
    Utilities.getUuid().replace(/-/g, "");
  file.setDescription(cleanupToken);
  return jsonResponse({
    ok: true,
    file: {
      id: file.getId(),
      name: file.getName(),
      mimeType: file.getMimeType(),
      size: file.getSize(),
      createdAt: file.getDateCreated().toISOString(),
      cleanupToken: cleanupToken,
    },
  }, 200);
}

function deleteInspectionFile(contents) {
  const request = JSON.parse(contents);
  if (
    !request ||
    !/^[A-Za-z0-9_-]{10,}$/.test(String(request.id || "")) ||
    !/^[A-Za-z0-9_-]{24,}$/.test(String(request.cleanupToken || ""))
  ) {
    return jsonResponse({ error: "Invalid cleanup request" }, 400);
  }
  const folder = getInspectionFolder();
  const file = DriveApp.getFileById(request.id);
  const parents = file.getParents();
  let belongsToFolder = false;
  while (parents.hasNext()) {
    if (parents.next().getId() === folder.getId()) belongsToFolder = true;
  }
  if (!belongsToFolder || file.getDescription() !== request.cleanupToken) {
    return jsonResponse({ error: "Temporary file not found" }, 404);
  }
  file.setTrashed(true);
  return jsonResponse({ ok: true }, 200);
}

function getInspectionFile(fileId) {
  if (!/^[A-Za-z0-9_-]{10,}$/.test(String(fileId || ""))) {
    return jsonResponse({ error: "Invalid file ID" }, 400);
  }
  const folder = getInspectionFolder();
  const file = DriveApp.getFileById(fileId);
  const parents = file.getParents();
  let belongsToFolder = false;
  while (parents.hasNext()) {
    if (parents.next().getId() === folder.getId()) belongsToFolder = true;
  }
  if (!belongsToFolder || file.getSharingAccess() !== DriveApp.Access.PRIVATE) {
    return jsonResponse({ error: "File not found" }, 404);
  }
  const mimeType = file.getMimeType();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
    return jsonResponse({ error: "Unsupported file type" }, 415);
  }
  const bytes = file.getBlob().getBytes();
  if (
    !bytes.length ||
    bytes.length > 5 * 1024 * 1024 ||
    !hasImageSignature(bytes, mimeType)
  ) {
    return jsonResponse({ error: "Invalid or unsupported image file" }, 415);
  }
  return jsonResponse({
    id: file.getId(),
    name: file.getName(),
    mimeType: mimeType,
    size: bytes.length,
    base64: Utilities.base64Encode(bytes),
  }, 200);
}

function hasImageSignature(bytes, mimeType) {
  const unsigned = bytes.map(function (byte) { return byte & 255; });
  if (mimeType === "image/jpeg") {
    return unsigned[0] === 0xff && unsigned[1] === 0xd8 && unsigned[2] === 0xff;
  }
  if (mimeType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return signature.every(function (byte, index) { return unsigned[index] === byte; });
  }
  if (mimeType === "image/webp") {
    return (
      String.fromCharCode.apply(null, unsigned.slice(0, 4)) === "RIFF" &&
      String.fromCharCode.apply(null, unsigned.slice(8, 12)) === "WEBP"
    );
  }
  return false;
}

function getInspectionFolder() {
  const properties = PropertiesService.getScriptProperties();
  const folderId = properties.getProperty("INSPECTION_FOLDER_ID");
  let folder;
  if (folderId) {
    folder = DriveApp.getFolderById(folderId);
  } else {
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const currentId = properties.getProperty("INSPECTION_FOLDER_ID");
      folder = currentId
        ? DriveApp.getFolderById(currentId)
        : DriveApp.createFolder("ANGEL DETAILING — Осмотры");
      if (!currentId) properties.setProperty("INSPECTION_FOLDER_ID", folder.getId());
    } finally {
      lock.releaseLock();
    }
  }
  if (folder.getSharingAccess() !== DriveApp.Access.PRIVATE) {
    throw new Error("Inspection folder must be private");
  }
  return folder;
}

function cleanupExpiredWindows() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const result = removeExpiredWindowsFromDatabase(readDatabase(), new Date());
    if (result.expired.length) writeDatabase(result.database);
    return result.expired.length;
  } finally {
    lock.releaseLock();
  }
}

function installWindowExpirationTrigger() {
  const alreadyInstalled = ScriptApp.getProjectTriggers().some(function (trigger) {
    return trigger.getHandlerFunction() === "cleanupExpiredWindows";
  });
  if (alreadyInstalled) return;
  ScriptApp.newTrigger("cleanupExpiredWindows").timeBased().everyHours(1).create();
}

function refreshSmartNotifications() {
  const properties = PropertiesService.getScriptProperties();
  const url = properties.getProperty("NOTIFICATION_REFRESH_URL");
  const secret = properties.getProperty("NOTIFICATION_CRON_SECRET");
  if (!url || !secret) throw new Error("Set NOTIFICATION_REFRESH_URL and NOTIFICATION_CRON_SECRET");
  const response = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + secret },
    payload: "{}",
    muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  const body = response.getContentText();
  if (status < 200 || status >= 300) {
    throw new Error("Smart notification refresh failed (" + status + "): " + body.slice(0, 300));
  }
  return body;
}

function installSmartNotificationTrigger() {
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty("NOTIFICATION_REFRESH_URL") ||
      !properties.getProperty("NOTIFICATION_CRON_SECRET")) {
    throw new Error("Set NOTIFICATION_REFRESH_URL and NOTIFICATION_CRON_SECRET first");
  }
  const alreadyInstalled = ScriptApp.getProjectTriggers().some(function (trigger) {
    return trigger.getHandlerFunction() === "refreshSmartNotifications";
  });
  if (!alreadyInstalled) {
    ScriptApp.newTrigger("refreshSmartNotifications").timeBased().everyHours(1).create();
  }
}

const AUDIT_EXCLUDED_FIELDS = [
  "id", "revision", "createdAt", "updatedAt", "stockUsage", "stockUsageTracked",
];
const AUDIT_COLLECTION_LABELS = {
  clients: "Заказы",
  customers: "Клиенты",
  vehicles: "Автомобили",
  expenses: "Расходы",
  incomes: "Поступления",
  withdrawals: "Снятия владельца",
  debts: "Долги",
  warehouse: "Склад",
  windows: "Свободные окна",
  services: "Услуги",
  videoDescriptions: "Видео",
  messageTemplates: "Шаблоны сообщений",
  stockMovements: "Движения склада",
  notifications: "Уведомления",
  notificationPreferences: "Настройки уведомлений",
  workPosts: "Рабочие записи",
  employeeProfiles: "Сотрудники",
  suppliers: "Поставщики",
  supplierPayments: "Оплаты поставщикам",
  inspections: "Осмотры",
  waitlistEntries: "Лист ожидания",
  servicePackages: "Пакеты услуг",
  loyaltyTransactions: "Бонусные операции",
  reminders: "Напоминания",
  financialGoals: "Финансовые цели",
  financeSettings: "Настройки финансов",
  advisorRecommendations: "Рекомендации",
};
const AUDIT_FIELD_LABELS = {
  car: "автомобиль",
  customerName: "имя клиента",
  customerId: "клиент",
  vehicleId: "автомобиль",
  service: "услуга",
  servicePrice: "цена услуги",
  price: "цена",
  paidAmount: "оплачено",
  debtBalance: "долг",
  paymentStatus: "статус оплаты",
  status: "статус",
  datetime: "дата и время",
  date: "дата",
  amount: "сумма",
  category: "категория",
  comment: "комментарий",
  name: "название или имя",
  phone: "телефон",
  qty: "количество",
  minQty: "минимальный остаток",
  unitCost: "закупочная цена",
  makeModel: "модель автомобиля",
  plate: "номер автомобиля",
  readBy: "прочтение",
  archivedBy: "архивация",
  dismissedBy: "отклонение",
};

function createUserAuditEvent(request, collection, mode, id, before, after, now) {
  const actionType = mode === "delete" ? "deleted" : before ? "updated" : "created";
  const source = actionType === "deleted" ? before : after;
  const fields = actionType === "created"
    ? Object.keys(after || {}).filter(function (field) {
        return AUDIT_EXCLUDED_FIELDS.indexOf(field) < 0;
      })
    : actionType === "deleted"
      ? Object.keys(before || {}).filter(function (field) {
          return AUDIT_EXCLUDED_FIELDS.indexOf(field) < 0;
        })
    : actionType === "updated"
      ? Array.from(new Set(Object.keys(before || {}).concat(Object.keys(after || {}))))
          .filter(function (field) {
            return AUDIT_EXCLUDED_FIELDS.indexOf(field) < 0 &&
              JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field]);
          })
      : [];
  const changes = fields.map(function (field) {
    const label = Object.prototype.hasOwnProperty.call(AUDIT_FIELD_LABELS, field)
      ? AUDIT_FIELD_LABELS[field]
      : field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^\w/, function (letter) {
          return letter.toLowerCase();
        });
    return {
      field: label,
      before: safeAuditValue(field, before?.[field]),
      after: safeAuditValue(field, after?.[field]),
    };
  }).filter(function (change, index, all) {
    return all.findIndex(function (candidate) {
      return candidate.field === change.field;
    }) === index;
  }).sort(function (first, second) {
    return first.field.localeCompare(second.field);
  });
  const labels = changes.map(function (change) { return change.field; });
  const collectionLabel = AUDIT_COLLECTION_LABELS[collection] || collection;
  const labelParts = [
    source?.car,
    source?.customerName,
    source?.name,
    source?.makeModel,
    source?.service,
    source?.category,
    source?.title,
  ].map(function (value) {
    return typeof value === "string" ? value.trim().slice(0, 80) : "";
  }).filter(Boolean).slice(0, 2);
  const recordLabel = labelParts.join(" · ") || "Запись " + String(id);
  const actionVerb = actionType === "created"
    ? "Добавил запись"
    : actionType === "updated"
      ? "Изменил запись"
      : "Удалил запись";
  const createdAt = now.toISOString();

  return {
    id: "audit:" + Utilities.getUuid(),
    type: "audit",
    createdAt: createdAt,
    datetime: createdAt,
    actor: String(request?.auditActor || "").trim() || "Неизвестный пользователь",
    user: String(request?.auditActor || "").trim() || "Неизвестный пользователь",
    actorRole: String(request?.auditRole || ""),
    actionType: actionType,
    action: actionVerb + " в разделе «" + collectionLabel + "»: " + recordLabel,
    collection: collection,
    collectionLabel: collectionLabel,
    recordId: String(id),
    recordLabel: recordLabel,
    changedFields: labels,
    changes: changes,
  };
}

function safeAuditValue(field, value) {
  if (value === null || value === undefined || value === "") return "—";
  if (/phone|mobile|tel/i.test(field)) {
    const digits = String(value).replace(/\D/g, "");
    return digits ? "•••• " + digits.slice(-2) : "Скрыто";
  }
  if (/amount|price|cost|profit|balance|revenue|withdrawal|cash|sum|discount/i.test(field) ||
      /^(income|expense|debt)$/i.test(field)) {
    return "Скрыто";
  }
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  if (typeof value === "number") return isFinite(value) ? String(value) : "Обновлено";
  if (Array.isArray(value)) return value.length ? "Список (" + value.length + ")" : "Пусто";
  if (typeof value === "object") return Object.keys(value).length ? "Обновлено" : "Пусто";
  const text = String(value).trim();
  return text.length > 160 ? text.slice(0, 157) + "…" : text || "—";
}

function prependUserAuditLogs(database, events) {
  if (!events.length) return;
  database.logs = events.concat(Array.isArray(database.logs)
    ? database.logs
    : []);
}

function removeExpiredWindowsFromDatabase(database, now) {
  const expired = [];
  const active = [];
  database.windows.forEach(function (window) {
    const date = parseWindowDateTime(window.datetime);
    if (date && date.getTime() <= now.getTime()) expired.push(window);
    else active.push(window);
  });
  if (!expired.length) return { database: database, expired: expired };

  const logIds = new Set(database.logs.map(function (log) { return String(log.id); }));
  const newLogs = expired.map(function (window) {
    const logId = "system-expired-window:" + String(window.id || "") + ":" + String(window.datetime || "");
    if (logIds.has(logId)) return null;
    return {
      id: logId,
      datetime: Utilities.formatDate(now, Session.getScriptTimeZone(), "dd.MM.yyyy HH:mm"),
      user: "Система",
      action: "Свободное окно удалено системой: истёк срок действия (" +
        formatWindowDateTime(window.datetime) + ")",
    };
  }).filter(function (log) { return log !== null; });

  return {
    database: Object.assign({}, database, {
      windows: active,
      logs: newLogs.concat(database.logs),
    }),
    expired: expired,
  };
}

function parseWindowDateTime(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  const text = String(value || "").trim();
  const legacy = text.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?$/);
  if (legacy) {
    const date = new Date(
      Number(legacy[3]),
      Number(legacy[2]) - 1,
      Number(legacy[1]),
      Number(legacy[4] || 0),
      Number(legacy[5] || 0),
    );
    return date.getFullYear() === Number(legacy[3]) &&
      date.getMonth() === Number(legacy[2]) - 1 &&
      date.getDate() === Number(legacy[1])
      ? date
      : null;
  }
  const localIso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (localIso) {
    const date = new Date(
      Number(localIso[1]),
      Number(localIso[2]) - 1,
      Number(localIso[3]),
      Number(localIso[4] || 0),
      Number(localIso[5] || 0),
      Number(localIso[6] || 0),
    );
    return date.getFullYear() === Number(localIso[1]) &&
      date.getMonth() === Number(localIso[2]) - 1 &&
      date.getDate() === Number(localIso[3])
      ? date
      : null;
  }
  const parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function formatWindowDateTime(value) {
  const date = parseWindowDateTime(value);
  return date
    ? Utilities.formatDate(date, Session.getScriptTimeZone(), "dd.MM.yyyy HH:mm")
    : String(value || "неизвестно");
}

function isAuthorized(e) {
  const expectedKey = PropertiesService.getScriptProperties().getProperty("API_KEY");
  return Boolean(expectedKey && e?.parameter?.key === expectedKey);
}

function getDatabaseSheet() {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  return spreadsheet.getSheetByName(DATABASE_SHEET) || spreadsheet.insertSheet(DATABASE_SHEET);
}

const AUDIT_ARCHIVE_PREFIX = "Audit Archive ";
const AUDIT_ARCHIVE_HEADERS = ["id", "createdAt", "eventJson"];

function auditArchiveKey(log) {
  if (log?.id) return String(log.id);
  const text = JSON.stringify(log);
  let firstHash = 0;
  let secondHash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    firstHash = (Math.imul(firstHash, 31) + code) >>> 0;
    secondHash = (Math.imul(secondHash, 33) ^ code) >>> 0;
  }
  return "legacy:" + firstHash.toString(16) + secondHash.toString(16);
}

function auditArchiveSheet(year, create) {
  const name = AUDIT_ARCHIVE_PREFIX + String(year);
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet && create) sheet = spreadsheet.insertSheet(name);
  if (!sheet) return null;
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, AUDIT_ARCHIVE_HEADERS.length)
      .setValues([AUDIT_ARCHIVE_HEADERS]);
    sheet.setFrozenRows(1);
  } else {
    const headers = sheet.getRange(1, 1, 1, AUDIT_ARCHIVE_HEADERS.length).getValues()[0];
    if (AUDIT_ARCHIVE_HEADERS.some(function (header, index) {
      return headers[index] !== header;
    })) {
      throw new Error("Invalid audit archive headers in " + name);
    }
  }
  return sheet;
}

function getAuditArchiveYears() {
  return SpreadsheetApp.openById(SPREADSHEET_ID).getSheets()
    .map(function (sheet) {
      const match = sheet.getName().match(/^Audit Archive (\d{4})$/);
      return match ? Number(match[1]) : null;
    })
    .filter(function (year) { return year !== null; })
    .sort(function (first, second) { return second - first; });
}

function getAuditArchiveLogs(yearValue) {
  const year = String(yearValue || "");
  if (!/^\d{4}$/.test(year)) throw new Error("Invalid audit archive year");
  const sheet = auditArchiveSheet(year, false);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues()
    .filter(function (row) { return row[2]; })
    .map(function (row) {
      const log = JSON.parse(String(row[2]));
      return log && typeof log === "object" && !Array.isArray(log)
        ? log
        : null;
    })
    .filter(Boolean)
    .sort(function (first, second) {
      const firstDate = parseWindowDateTime(first.createdAt || first.datetime);
      const secondDate = parseWindowDateTime(second.createdAt || second.datetime);
      return (secondDate?.getTime() || 0) - (firstDate?.getTime() || 0);
    });
}

function archiveExpiredAuditLogs(database, now) {
  const cutoff = now.getTime() - 365 * 24 * 60 * 60 * 1000;
  const groups = {};
  const retained = [];
  (Array.isArray(database.logs) ? database.logs : []).forEach(function (log) {
    const date = parseWindowDateTime(log?.createdAt || log?.datetime);
    if (!date || date.getTime() >= cutoff) {
      retained.push(log);
      return;
    }
    const year = String(date.getFullYear());
    if (!groups[year]) groups[year] = [];
    groups[year].push(log);
  });
  const years = Object.keys(groups);
  if (!years.length) return 0;

  years.forEach(function (year) {
    groups[year].sort(function (first, second) {
      const firstDate = parseWindowDateTime(first.createdAt || first.datetime);
      const secondDate = parseWindowDateTime(second.createdAt || second.datetime);
      return (firstDate?.getTime() || 0) - (secondDate?.getTime() || 0);
    });
    const sheet = auditArchiveSheet(year, true);
    const lastRow = sheet.getLastRow();
    const existingIds = lastRow > 1
      ? new Set(sheet.getRange(2, 1, lastRow - 1, 1).getValues()
          .map(function (row) { return String(row[0]); }))
      : new Set();
    const addedIds = new Set();
    const rows = groups[year].filter(function (log) {
      const id = auditArchiveKey(log);
      if (existingIds.has(id) || addedIds.has(id)) return false;
      addedIds.add(id);
      return true;
    }).map(function (log) {
      const eventJson = JSON.stringify(log);
      if (eventJson.length > 49000) {
        throw new Error("Audit event " + auditArchiveKey(log) + " is too large to archive");
      }
      return [auditArchiveKey(log), String(log.createdAt || log.datetime || ""), eventJson];
    });
    if (rows.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, AUDIT_ARCHIVE_HEADERS.length)
        .setValues(rows);
    }
  });
  database.logs = retained;
  return years.reduce(function (count, year) { return count + groups[year].length; }, 0);
}

function archiveOldAuditLogs() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const database = readDatabase();
    const archived = archiveExpiredAuditLogs(database, new Date());
    if (archived) writeDatabaseSnapshot(getDatabaseSheet(), database);
    return archived;
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function installAuditArchiveTrigger() {
  const exists = ScriptApp.getProjectTriggers().some(function (trigger) {
    return trigger.getHandlerFunction() === "archiveOldAuditLogs";
  });
  if (exists) return "Audit archive trigger is already installed.";
  ScriptApp.newTrigger("archiveOldAuditLogs").timeBased().everyDays(1).atHour(3).create();
  return "Audit archive trigger installed.";
}

const MONITORING_SHEET = "Monitoring Events";
const MONITORING_HEADERS = [
  "id", "timestamp", "severity", "source", "type", "message",
  "status", "durationMs", "username", "path", "metadataJson",
];

function getMonitoringSheet(create) {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = spreadsheet.getSheetByName(MONITORING_SHEET);
  if (!sheet && create) sheet = spreadsheet.insertSheet(MONITORING_SHEET);
  if (!sheet) return null;
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, MONITORING_HEADERS.length).setValues([MONITORING_HEADERS]);
    sheet.setFrozenRows(1);
  } else {
    const headers = sheet.getRange(1, 1, 1, MONITORING_HEADERS.length).getValues()[0];
    if (MONITORING_HEADERS.some(function (header, index) {
      return headers[index] !== header;
    })) throw new Error("Invalid monitoring sheet headers");
  }
  return sheet;
}

function recordMonitoringEvent(contents) {
  try {
    const event = JSON.parse(contents);
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw new Error("Invalid monitoring event");
    }
    const timestamp = String(event.timestamp || new Date().toISOString());
    const id = String(event.id || "monitor:" + Utilities.getUuid());
    const row = [
      id,
      timestamp,
      ["info", "warning", "error", "critical"].includes(event.severity) ? event.severity : "info",
      String(event.source || "unknown").slice(0, 40),
      String(event.type || "unknown").slice(0, 80),
      String(event.message || "").slice(0, 500),
      Number.isFinite(Number(event.status)) ? Number(event.status) : "",
      Number.isFinite(Number(event.durationMs)) ? Number(event.durationMs) : "",
      String(event.username || "").slice(0, 60),
      String(event.path || "").slice(0, 150),
      JSON.stringify(event.metadata || {}).slice(0, 4000),
    ];
    const sheet = getMonitoringSheet(true);
    sheet.appendRow(row);
    const cutoff = Date.now() - 365 * 24 * 60 * 60 * 1000;
    const lastRow = sheet.getLastRow();
    if (lastRow > 2) {
      const rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
      const expired = rows.map(function (row, index) {
        return new Date(String(row[1])).getTime() < cutoff ? index + 2 : null;
      }).filter(function (row) { return row !== null; });
      for (let index = expired.length - 1; index >= 0; index -= 1) {
        sheet.deleteRow(expired[index]);
      }
    }
    return jsonResponse({ ok: true, id: id }, 200);
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
}

function listMonitoringEvents() {
  const sheet = getMonitoringSheet(false);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, MONITORING_HEADERS.length)
    .getValues();
  return rows.map(function (row) {
    let metadata = {};
    try { metadata = JSON.parse(String(row[10] || "{}")); } catch (error) {}
    return {
      id: String(row[0]),
      timestamp: String(row[1]),
      severity: String(row[2]),
      source: String(row[3]),
      type: String(row[4]),
      message: String(row[5]),
      status: row[6] === "" ? null : Number(row[6]),
      durationMs: row[7] === "" ? null : Number(row[7]),
      username: String(row[8]),
      path: String(row[9]),
      metadata,
    };
  }).sort(function (first, second) {
    return String(second.timestamp).localeCompare(String(first.timestamp));
  }).slice(0, 2000);
}

function migrateLegacyAutospaDb() {
  const legacyValue = PropertiesService.getScriptProperties().getProperty("AUTOSPA_DB");
  if (!legacyValue) throw new Error("AUTOSPA_DB was not found; no data was migrated");

  let legacyData;
  try {
    legacyData = JSON.parse(legacyValue);
  } catch (error) {
    throw new Error("AUTOSPA_DB is not valid JSON; no data was migrated");
  }
  if (!legacyData || typeof legacyData !== "object" || Array.isArray(legacyData)) {
    throw new Error("AUTOSPA_DB is not a database object; no data was migrated");
  }

  const database = Object.assign(createEmptyDatabase(), legacyData);
  if (!Number.isSafeInteger(legacyData.schemaVersion)) database.schemaVersion = 1;
  validateDatabase(database);

  const sheet = getDatabaseSheet();
  if (sheet.getRange("A1").getValue()) {
    throw new Error("Database sheet already contains data; refusing to overwrite it");
  }

  writeDatabaseSnapshot(sheet, database);
  Logger.log("AUTOSPA_DB copied to Database. The original AUTOSPA_DB backup was kept.");
  return "Migration complete. AUTOSPA_DB remains as a backup.";
}

function patchDatabaseCollection(contents) {
  const request = JSON.parse(contents);
  const collection = String(request?.collection || "");
  if (collection === "logs" || collection === "systemEvents") {
    return jsonResponse({ error: "Журнал действий нельзя изменять вручную" }, 403);
  }
  const allowedCollections = REQUIRED_COLLECTIONS.concat(EXTENDED_COLLECTIONS);
  if (!allowedCollections.some(function (name) { return name === collection; })) {
    return jsonResponse({ error: "Unknown database collection" }, 400);
  }
  const mode = String(request?.mode || "upsert");
  const id = String(request?.id || request?.item?.id || "");
  if (!id) return jsonResponse({ error: "Record id is required" }, 400);

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    const database = removeExpiredWindowsFromDatabase(readDatabase(), new Date()).database;
    const rows = Array.isArray(database[collection]) ? database[collection].slice() : [];
    const index = rows.findIndex(function (row) { return String(row?.id || "") === id; });
    const existing = index >= 0 ? rows[index] : null;
    const expectedRevision = request?.expectedRevision;
    const expectedUpdatedAt = request?.expectedUpdatedAt;

    if (existing && expectedRevision !== undefined && expectedRevision !== null) {
      const actualRevision = Number(existing.revision || 0);
      if (actualRevision !== Number(expectedRevision)) {
        return jsonResponse({
          error: "Запись изменена другим сотрудником",
          conflict: {
            id: id,
            collection: collection,
            current: existing,
            expectedRevision: expectedRevision,
          },
        }, 409);
      }
    }
    if (existing && expectedUpdatedAt) {
      if (existing.updatedAt && String(existing.updatedAt) !== String(expectedUpdatedAt)) {
        return jsonResponse({
          error: "Запись изменена другим сотрудником",
          conflict: {
            id: id,
            collection: collection,
            current: existing,
            expectedUpdatedAt: expectedUpdatedAt,
          },
        }, 409);
      }
    }

    if (mode === "delete") {
      if (index < 0) return jsonResponse({ ok: true, deleted: false, id: id }, 200);
      rows.splice(index, 1);
      database[collection] = rows;
      prependUserAuditLogs(database, [
        createUserAuditEvent(request, collection, mode, id, existing, null, new Date()),
      ]);
      writeDatabase(database);
      return jsonResponse({ ok: true, deleted: true, id: id }, 200);
    }

    if (!request?.item || typeof request.item !== "object" || Array.isArray(request.item)) {
      return jsonResponse({ error: "Record item is required" }, 400);
    }
    const now = new Date().toISOString();
    const nextRevision = Number(existing?.revision || 0) + 1;
    const item = Object.assign({}, request.item, {
      id: id,
      revision: nextRevision,
      updatedAt: now,
    });
    if (index >= 0) rows[index] = item;
    else rows.unshift(item);
    database[collection] = rows;
    prependUserAuditLogs(database, [
      createUserAuditEvent(request, collection, mode, id, existing, item, new Date()),
    ]);
    writeDatabase(database);
    return jsonResponse({ ok: true, item: item }, 200);
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function patchDatabaseCollections(contents) {
  const request = JSON.parse(contents);
  const operations = request?.operations;
  const allowedCollections = REQUIRED_COLLECTIONS.concat(EXTENDED_COLLECTIONS);
  if (!Array.isArray(operations) || !operations.length) {
    return jsonResponse({ error: "Collection operations are required" }, 400);
  }
  const operationKeys = new Set();
  for (const operation of operations) {
    if (operation?.collection === "logs" || operation?.collection === "systemEvents") {
      return jsonResponse({ error: "Журнал действий нельзя изменять вручную" }, 403);
    }
    if (!allowedCollections.some(function (name) { return name === operation?.collection; })) {
      return jsonResponse({ error: "Unknown database collection" }, 400);
    }
    const id = String(operation?.id || operation?.item?.id || "");
    if (!id) {
      return jsonResponse({ error: "Record id is required" }, 400);
    }
    const key = String(operation.collection) + ":" + id;
    if (operationKeys.has(key)) {
      return jsonResponse({ error: "A record can only be changed once per request" }, 400);
    }
    operationKeys.add(key);
    if (operation.mode !== "delete" &&
        (!operation.item || typeof operation.item !== "object" || Array.isArray(operation.item))) {
      return jsonResponse({ error: "Record item is required" }, 400);
    }
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    const database = removeExpiredWindowsFromDatabase(readDatabase(), new Date()).database;
    const changes = [];
    for (const operation of operations) {
      const collection = String(operation.collection);
      const id = String(operation.id || operation.item.id);
      const rows = Array.isArray(database[collection]) ? database[collection].slice() : [];
      const index = rows.findIndex(function (row) { return String(row?.id || "") === id; });
      const existing = index >= 0 ? rows[index] : null;
      if (existing && operation.expectedRevision != null &&
          Number(existing.revision || 0) !== Number(operation.expectedRevision)) {
        return jsonResponse({
          error: "Запись изменена другим сотрудником",
          conflict: { id: id, collection: collection, current: existing },
        }, 409);
      }
      if (existing && operation.expectedUpdatedAt && existing.updatedAt &&
          String(existing.updatedAt) !== String(operation.expectedUpdatedAt)) {
        return jsonResponse({
          error: "Запись изменена другим сотрудником",
          conflict: { id: id, collection: collection, current: existing },
        }, 409);
      }
      changes.push({ operation: operation, collection: collection, id: id, rows: rows, index: index, existing: existing });
    }

    const now = new Date().toISOString();
    const auditEvents = [];
    for (const change of changes) {
      const operation = change.operation;
      if (operation.mode === "delete") {
        if (change.index >= 0) {
          change.rows.splice(change.index, 1);
          auditEvents.push(createUserAuditEvent(
            request,
            change.collection,
            "delete",
            change.id,
            change.existing,
            null,
            new Date(now),
          ));
        }
        database[change.collection] = change.rows;
        continue;
      }
      const item = Object.assign({}, operation.item, {
        id: change.id,
        revision: Number(change.existing?.revision || 0) + 1,
        updatedAt: now,
      });
      if (change.index >= 0) change.rows[change.index] = item;
      else change.rows.unshift(item);
      database[change.collection] = change.rows;
      change.item = item;
      auditEvents.push(createUserAuditEvent(
        request,
        change.collection,
        "upsert",
        change.id,
        change.existing,
        item,
        new Date(now),
      ));
    }
    prependUserAuditLogs(database, auditEvents);
    writeDatabase(database);
    return jsonResponse({
      ok: true,
      results: changes.map(function (change) {
        return change.operation.mode === "delete"
          ? { collection: change.collection, id: change.id, deleted: change.index >= 0 }
          : { collection: change.collection, item: change.item };
      }),
    }, 200);
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function readDatabase() {
  const sheet = getDatabaseSheet();
  return readDatabaseSnapshot(sheet);
}

function readDatabaseSnapshot(sheet) {
  const value = sheet.getRange("A1").getValue();
  if (!value) return createEmptyDatabase();
  const manifest = readDatabaseChunkManifest(value);
  const serialized = manifest
    ? sheet.getRange(
        manifest.column === "A" ? 2 : 1,
        manifest.column === "A" ? 1 : 2,
        manifest.count,
        1
      ).getValues().map(function (row) {
        return String(row[0] || "");
      }).join("")
    : String(value);
  const data = JSON.parse(serialized);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Invalid database");
  }
  const database = Object.assign(createEmptyDatabase(), data);
  if (!Number.isSafeInteger(data.schemaVersion)) database.schemaVersion = 1;
  return database;
}

const DATABASE_BACKUP_FOLDER = "ANGEL DETAILING — Database Backups";

function getDatabaseBackupFolder() {
  const folders = DriveApp.getFoldersByName(DATABASE_BACKUP_FOLDER);
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder(DATABASE_BACKUP_FOLDER);
}

function createDatabaseBackup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const database = readDatabase();
    validateDatabase(database);
    const now = new Date();
    const stamp = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyy-MM-dd_HH-mm-ss");
    const file = getDatabaseBackupFolder().createFile(
      "angel-detailing-" + stamp + ".json",
      JSON.stringify(database),
      MimeType.PLAIN_TEXT,
    );
    const verification = verifyDatabaseBackup(file.getId());
    return {
      fileId: file.getId(),
      name: file.getName(),
      size: file.getSize(),
      verified: verification.ok,
      verificationSheet: verification.sheet,
    };
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function verifyDatabaseBackup(fileId) {
  if (!fileId) throw new Error("Backup file id is required");
  const file = DriveApp.getFileById(String(fileId));
  const parsed = JSON.parse(file.getBlob().getDataAsString("UTF-8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Backup is not a database object");
  }
  validateDatabase(parsed);
  const stamp = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    "yyyy-MM-dd_HH-mm-ss",
  );
  const sheetName = "Restore Verification " + stamp;
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = spreadsheet.insertSheet(sheetName);
  writeDatabaseSnapshot(sheet, parsed);
  const restored = readDatabaseSnapshot(sheet);
  validateDatabase(restored);
  if (JSON.stringify(restored) !== JSON.stringify(parsed)) {
    throw new Error("Backup restore verification mismatch");
  }
  return { ok: true, sheet: sheetName, fileId: String(fileId) };
}

function installDatabaseBackupTrigger() {
  const exists = ScriptApp.getProjectTriggers().some(function (trigger) {
    return trigger.getHandlerFunction() === "createDatabaseBackup";
  });
  if (exists) return "Database backup trigger is already installed.";
  ScriptApp.newTrigger("createDatabaseBackup").timeBased().everyDays(1).atHour(2).create();
  return "Database backup trigger installed.";
}

function writeDatabase(data) {
  const sheet = getDatabaseSheet();
  const current = readDatabase();
  const incomingVersion = Number.isSafeInteger(data.schemaVersion)
    ? data.schemaVersion
    : 1;
  const next = Object.assign({}, current, data, {
    schemaVersion: Math.max(current.schemaVersion, incomingVersion),
  });
  EXTENDED_COLLECTIONS.forEach(function (collection) {
    if (!Object.prototype.hasOwnProperty.call(data, collection)) {
      next[collection] = current[collection] || [];
    }
  });
  archiveExpiredAuditLogs(next, new Date());
  writeDatabaseSnapshot(sheet, next);
}

function readDatabaseChunkManifest(value) {
  const text = String(value || "");
  if (text.indexOf(DATABASE_CHUNK_HEADER + ":") !== 0) return null;
  const match = text.match(/^ANGEL_DB_CHUNKED_V1:([AB]):(\d+)$/);
  const count = match ? Number(match[2]) : 0;
  if (!match || !Number.isSafeInteger(count) || count < 1) {
    throw new Error("Invalid database chunk manifest");
  }
  return { column: match[1], count: count };
}

function splitDatabaseJson(serialized) {
  const chunks = [];
  let start = 0;
  while (start < serialized.length) {
    let end = Math.min(start + DATABASE_CHUNK_SIZE, serialized.length);
    if (end < serialized.length) {
      const lastCodeUnit = serialized.charCodeAt(end - 1);
      if (lastCodeUnit >= 0xD800 && lastCodeUnit <= 0xDBFF) end -= 1;
    }
    chunks.push(serialized.slice(start, end));
    start = end;
  }
  return chunks;
}

function writeDatabaseSnapshot(sheet, database) {
  const serialized = JSON.stringify(database);
  if (serialized.length <= DATABASE_CHUNK_SIZE) {
    const firstCell = sheet.getRange("A1");
    firstCell.setNumberFormat("@");
    firstCell.setValue(serialized);
  } else {
    const currentManifest = readDatabaseChunkManifest(sheet.getRange("A1").getValue());
    const targetColumn = currentManifest?.column === "A" ? "B" : "A";
    const columnNumber = targetColumn === "A" ? 1 : 2;
    const startRow = targetColumn === "A" ? 2 : 1;
    const chunks = splitDatabaseJson(serialized);
    const chunkRange = sheet.getRange(startRow, columnNumber, chunks.length, 1);
    chunkRange.setNumberFormat("@");
    chunkRange.setValues(chunks.map(function (chunk) { return [chunk]; }));

    const firstCell = sheet.getRange("A1");
    firstCell.setNumberFormat("@");
    firstCell.setValue(DATABASE_CHUNK_HEADER + ":" + targetColumn + ":" + chunks.length);
  }
  sheet.getRange("A1").setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sheet.setFrozenRows(0);
}

function createEmptyDatabase() {
  const data = { schemaVersion: DB_SCHEMA_VERSION };
  REQUIRED_COLLECTIONS.concat(EXTENDED_COLLECTIONS).forEach(function (collection) {
    data[collection] = [];
  });
  return data;
}

function validateDatabase(data) {
  if (!data || typeof data !== "object") throw new Error("Invalid database");
  REQUIRED_COLLECTIONS.forEach(function (collection) {
    if (!Array.isArray(data[collection])) {
      throw new Error("Invalid collection: " + collection);
    }
  });
  EXTENDED_COLLECTIONS.forEach(function (collection) {
    if (data[collection] !== undefined && !Array.isArray(data[collection])) {
      throw new Error("Invalid collection: " + collection);
    }
  });
}

function jsonResponse(data, status) {
  return ContentService.createTextOutput(JSON.stringify({ ...data, status }))
    .setMimeType(ContentService.MimeType.JSON);
}

function generateApiKey() {
  const key = Utilities.getUuid() + Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty("API_KEY", key);
  Logger.log(key);
}
