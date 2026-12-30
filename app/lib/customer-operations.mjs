import { normalizePhoneForMessaging } from "./messages.mjs";

const newId = () =>
  globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const expected = (item) => ({
  expectedRevision: item?.revision,
  expectedUpdatedAt: item?.updatedAt,
});

const normalizeVehicleName = (value) =>
  String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru");

export function buildCustomerVisitOperations({ item, database, now = new Date() }) {
  const customers = Array.isArray(database.customers) ? database.customers : [];
  const phoneKey = normalizePhoneForMessaging(item.phone);
  const existing = customers.find((customer) =>
    item.customerId != null && String(customer.id) === String(item.customerId),
  ) || (phoneKey
    ? customers.find((customer) => normalizePhoneForMessaging(customer.phone) === phoneKey)
    : null);
  const hasCustomerIdentity = existing || item.customerId || item.customerName || item.phone;
  if (!hasCustomerIdentity) return { item, operations: [] };

  const customerId = String(existing?.id || item.customerId || newId());
  const name = String(item.customerName || existing?.name || "").trim();
  const phone = String(item.phone || existing?.phone || "").trim();
  const customer = {
    ...existing,
    id: customerId,
    name,
    phone,
    createdAt: existing?.createdAt || now.toISOString(),
  };
  const operations = [];
  if (
    !existing ||
    customer.name !== String(existing.name || "") ||
    customer.phone !== String(existing.phone || "")
  ) {
    operations.push({
      collection: "customers",
      id: customerId,
      item: customer,
      ...expected(existing),
    });
  }

  const vehicleName = normalizeVehicleName(item.car);
  const vehicle = vehicleName
    ? (Array.isArray(database.vehicles) ? database.vehicles : []).find((row) =>
        String(row.customerId) === customerId &&
        normalizeVehicleName(row.makeModel || row.name) === vehicleName,
      )
    : null;
  let vehicleId = vehicle?.id || item.vehicleId || "";
  if (vehicleName && !vehicle) {
    vehicleId = newId();
    operations.push({
      collection: "vehicles",
      id: vehicleId,
      item: {
        id: vehicleId,
        customerId,
        makeModel: String(item.car).trim(),
        createdAt: now.toISOString(),
      },
    });
  }

  return {
    item: {
      ...item,
      customerId,
      customerName: name,
      ...(vehicleId ? { vehicleId } : {}),
    },
    operations,
  };
}

export function buildCustomerProfileOperations({
  customerId,
  sourceCustomer,
  name,
  phone,
  database,
  now = new Date(),
}) {
  const id = String(customerId || "").trim();
  const normalizedName = String(name || "").trim();
  if (!id) throw new Error("Не удалось определить ID карточки клиента.");
  if (!normalizedName) throw new Error("Укажите имя клиента.");

  const customers = Array.isArray(database.customers) ? database.customers : [];
  const existing = customers.find((customer) => String(customer.id) === id);
  const legacyId = String(sourceCustomer?.id || id);
  const normalizedPhone = normalizePhoneForMessaging(phone || sourceCustomer?.phone);
  const customer = {
    ...existing,
    id,
    name: normalizedName,
    phone: String(phone || "").trim(),
    createdAt: existing?.createdAt || now.toISOString(),
  };
  const operations = [];
  if (
    !existing ||
    customer.name !== String(existing.name || "") ||
    customer.phone !== String(existing.phone || "")
  ) {
    operations.push({
      collection: "customers",
      id,
      item: customer,
      ...expected(existing),
    });
  }

  for (const visit of Array.isArray(database.clients) ? database.clients : []) {
    const linkedById = String(visit.customerId || "") === legacyId ||
      String(visit.customerId || "") === id;
    const visitPhone = normalizePhoneForMessaging(visit.phone);
    const linkedByPhone = normalizedPhone &&
      visitPhone === normalizedPhone &&
      (!visit.customerId || String(visit.customerId) === legacyId || String(visit.customerId) === id);
    const legacyVisitId = sourceCustomer?.legacy &&
      !normalizedPhone &&
      String(visit.id) === legacyId.replace(/^legacy:/, "");
    if (!linkedById && !linkedByPhone && !legacyVisitId) continue;
    if (
      String(visit.customerId || "") === id &&
      String(visit.customerName || "") === normalizedName
    ) continue;
    operations.push({
      collection: "clients",
      id: String(visit.id),
      item: {
        ...visit,
        customerId: id,
        customerName: normalizedName,
      },
      ...expected(visit),
    });
  }

  for (const vehicle of Array.isArray(database.vehicles) ? database.vehicles : []) {
    if (String(vehicle.customerId || "") !== legacyId || legacyId === id) continue;
    operations.push({
      collection: "vehicles",
      id: String(vehicle.id),
      item: { ...vehicle, customerId: id },
      ...expected(vehicle),
    });
  }

  return operations;
}
