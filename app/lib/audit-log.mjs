import { DATABASE_COLLECTIONS } from "./database.mjs";

const AUDIT_EXCLUDED_FIELDS = new Set(["id", "revision", "createdAt", "updatedAt"]);
const AUDIT_EXCLUDED_COLLECTIONS = new Set(["logs", "systemEvents"]);

const COLLECTION_LABELS = {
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

const FIELD_LABELS = {
  car: "автомобиль",
  customerName: "имя клиента",
  customerId: "клиент",
  vehicleId: "автомобиль",
  service: "услуга",
  servicePrice: "цена услуги",
  price: "цена",
  paidAmount: "оплачено",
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
  stockUsage: "списание расходников",
  stockUsageTracked: "учёт расходников",
  makeModel: "модель автомобиля",
  plate: "номер автомобиля",
  readBy: "прочтение",
  archivedBy: "архивация",
  dismissedBy: "отклонение",
};

function fieldLabel(field) {
  return FIELD_LABELS[field] ||
    field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^\w/, (letter) => letter.toLowerCase());
}

function changedFields(before, after, action) {
  if (!after && !before) return [];
  if (action === "created") {
    return Object.keys(after || {})
      .filter((field) => !AUDIT_EXCLUDED_FIELDS.has(field))
      .map(fieldLabel)
      .sort();
  }
  if (action === "deleted") return [];

  return [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])]
    .filter((field) =>
      !AUDIT_EXCLUDED_FIELDS.has(field) &&
      JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field]),
    )
    .map(fieldLabel)
    .sort();
}

function recordLabel(record, recordId) {
  const parts = [
    record?.car,
    record?.customerName,
    record?.name,
    record?.makeModel,
    record?.service,
    record?.category,
    record?.title,
  ].map((value) => typeof value === "string" ? value.trim() : "")
    .filter(Boolean);
  return parts.slice(0, 2).join(" · ") || `Запись ${recordId}`;
}

export function auditCollectionLabel(collection) {
  return COLLECTION_LABELS[collection] || collection;
}

export function createAuditEvent({
  id,
  actor,
  actorRole,
  collection,
  recordId,
  mode,
  before = null,
  after = null,
  createdAt,
}) {
  const actionType = mode === "delete" ? "deleted" : before ? "updated" : "created";
  const subject = actionType === "deleted" ? before : after;
  const normalizedId = String(recordId ?? subject?.id ?? "");
  if (!id || !actor || !collection || !normalizedId || !createdAt) {
    throw new Error("Audit event is missing required fields");
  }
  const collectionLabel = auditCollectionLabel(collection);
  const label = recordLabel(subject, normalizedId);
  const actionVerb = actionType === "created"
    ? "Добавил запись"
    : actionType === "updated"
      ? "Изменил запись"
      : "Удалил запись";

  return {
    id: String(id),
    type: "audit",
    createdAt,
    datetime: createdAt,
    actor: String(actor),
    user: String(actor),
    actorRole: String(actorRole || ""),
    actionType,
    action: `${actionVerb} в разделе «${collectionLabel}»: ${label}`,
    collection,
    collectionLabel,
    recordId: normalizedId,
    recordLabel: label,
    changedFields: changedFields(before, after, actionType),
  };
}

export function appendAuditEvents(database, events) {
  if (!events.length) return database;
  return {
    ...database,
    logs: [...events, ...(Array.isArray(database.logs) ? database.logs : [])],
  };
}

export function createAuditEventsForSnapshot({
  current,
  next,
  actor,
  actorRole,
  createId,
  createdAt,
}) {
  const events = [];
  for (const collection of DATABASE_COLLECTIONS) {
    if (AUDIT_EXCLUDED_COLLECTIONS.has(collection)) continue;
    const beforeRows = Array.isArray(current?.[collection]) ? current[collection] : [];
    const afterRows = Array.isArray(next?.[collection]) ? next[collection] : [];
    const beforeById = new Map(beforeRows.map((item, index) => [
      String(item?.id ?? `legacy-${index}`),
      item,
    ]));
    const afterById = new Map(afterRows.map((item, index) => [
      String(item?.id ?? `legacy-${index}`),
      item,
    ]));

    for (const [recordId, before] of beforeById) {
      const after = afterById.get(recordId) || null;
      if (after && !changedFields(before, after, "updated").length) continue;
      events.push(createAuditEvent({
        id: createId(),
        actor,
        actorRole,
        collection,
        recordId,
        mode: after ? "upsert" : "delete",
        before,
        after,
        createdAt,
      }));
    }
    for (const [recordId, after] of afterById) {
      if (beforeById.has(recordId)) continue;
      events.push(createAuditEvent({
        id: createId(),
        actor,
        actorRole,
        collection,
        recordId,
        mode: "upsert",
        after,
        createdAt,
      }));
    }
  }
  return events;
}
