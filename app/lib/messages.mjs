import { parseRecordDate } from "./finance.mjs";

export const DEFAULT_REMINDER_TEMPLATES = {
  ru: "Здравствуйте, {{client}}! Напоминаем, что вы записаны в {{business}} {{date}} в {{time}}{{service_phrase}}. Пожалуйста, подтвердите, что сможете приехать. Ждём вас!",
  ro: "Bună ziua, {{client}}! Vă reamintim că aveți o programare la {{business}} pe {{date}}, la ora {{time}}{{service_phrase}}. Vă rugăm să confirmați dacă puteți ajunge. Vă așteptăm!",
};

export const REMINDER_TEMPLATE_DEFAULTS = [
  {
    id: "default-appointment-ru",
    name: "Напоминание о записи",
    kind: "appointment",
    language: "ru",
    body: DEFAULT_REMINDER_TEMPLATES.ru,
  },
  {
    id: "default-appointment-ro",
    name: "Reamintire pentru programare",
    kind: "appointment",
    language: "ro",
    body: DEFAULT_REMINDER_TEMPLATES.ro,
  },
  {
    id: "default-winback-ru",
    name: "Давно не были — скидка",
    kind: "winback",
    language: "ru",
    body: "Здравствуйте, {{client}}! Давно не виделись в {{business}}. Ваш последний визит был {{last_visit}}. Для вас действует скидка {{discount}} на следующий визит. Будем рады вас видеть!",
  },
  {
    id: "default-winback-ro",
    name: "Ne este dor de dumneavoastră — reducere",
    kind: "winback",
    language: "ro",
    body: "Bună ziua, {{client}}! Nu ne-am mai văzut de ceva timp la {{business}}. Ultima vizită a fost pe {{last_visit}}. Aveți o reducere de {{discount}} la următoarea vizită. Vă așteptăm cu drag!",
  },
];

export function getReminderTemplates(savedTemplates = [], kind) {
  const saved = Array.isArray(savedTemplates)
    ? savedTemplates.filter((item) =>
        item && typeof item === "object" &&
        (item.module == null || item.module === "reminders"),
      )
    : [];
  const savedById = new Map(saved.map((item) => [String(item.id), item]));
  const defaultIds = new Set(REMINDER_TEMPLATE_DEFAULTS.map((item) => item.id));
  const defaults = REMINDER_TEMPLATE_DEFAULTS.map((template) => {
    const override = savedById.get(template.id);
    return override && override.archived !== true
      ? { ...template, ...override, module: "reminders" }
      : template;
  });
  const custom = saved
    .filter((item) => !defaultIds.has(String(item.id)) && item.archived !== true)
    .map((item) => ({
      ...item,
      module: "reminders",
      kind: item.kind === "winback" ? "winback" : "appointment",
    }));
  const templates = [...defaults, ...custom];
  return kind ? templates.filter((template) => template.kind === kind) : templates;
}

export const REMINDER_VARIABLES = [
  { key: "{{client}}", description: "Имя клиента или название автомобиля" },
  { key: "{{name}}", description: "Имя клиента" },
  { key: "{{vehicle}}", description: "Автомобиль клиента" },
  { key: "{{phone}}", description: "Номер телефона клиента" },
  { key: "{{service}}", description: "Название услуги (пусто, если не указана)" },
  { key: "{{service_phrase}}", description: "Услуга с подходящей языку фразой (например, «на услугу»)" },
  { key: "{{date}}", description: "Дата записи в выбранном языке" },
  { key: "{{time}}", description: "Время записи" },
  { key: "{{last_visit}}", description: "Дата последнего завершённого заказа" },
  { key: "{{price}}", description: "Цена услуги (пусто, если не задана)" },
  { key: "{{discount}}", description: "Размер скидки, задаётся перед отправкой" },
  { key: "{{business}}", description: "Название мастерской" },
];

export function renderReminderTemplate(template, client = {}, language = "ru") {
  const isRomanian = language === "ro";
  const locale = isRomanian ? "ro-RO" : "ru-RU";
  const appointment = parseRecordDate(client?.datetime);
  const lastVisit = parseRecordDate(client?.lastVisit);
  const date = appointment
    ? new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(appointment)
    : "";
  const lastVisitDate = lastVisit
    ? new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(lastVisit)
    : "";
  const time = appointment
    ? new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(appointment)
    : "";
  const service = client?.service
    ? isRomanian
      ? ` pentru serviciul ${client.service}`
      : ` на услугу «${client.service}»`
    : "";
  const price = client?.servicePrice !== "" && client?.servicePrice != null
    ? `${Number(client.servicePrice).toLocaleString(locale)} MDL`
    : "";
  const variables = {
    client: client?.name || client?.customerName || client?.car || "",
    name: client?.name || client?.customerName || "",
    vehicle: client?.car || client?.vehicle || "",
    phone: client?.phone || "",
    service: client?.service || "",
    service_phrase: service.trim(),
    date,
    time,
    last_visit: lastVisitDate,
    price,
    discount: client?.discount || "",
    business: client?.business || "ANGEL DETAILING",
  };
  return String(template).replace(/\{\{([a-z_]+)\}\}/gi, (match, key) =>
    Object.hasOwn(variables, key.toLowerCase()) ? variables[key.toLowerCase()] : match,
  );
}

export function appointmentReminderMessage(
  client,
  language = "ru",
  template = DEFAULT_REMINDER_TEMPLATES[language] || DEFAULT_REMINDER_TEMPLATES.ru,
) {
  return renderReminderTemplate(template, client, language);
}

export function findNextAppointment(visits = [], now = new Date()) {
  const cutoff = parseRecordDate(now);
  if (!cutoff || !Array.isArray(visits)) return null;
  return visits
    .filter((visit) => {
      const date = parseRecordDate(visit?.datetime);
      return date &&
        date.getTime() >= cutoff.getTime() &&
        !["Выполнено", "Готов", "Готово", "Выдан", "Отменен", "Не пришел"].includes(visit.status);
    })
    .sort((first, second) =>
      parseRecordDate(first.datetime).getTime() - parseRecordDate(second.datetime).getTime(),
    )[0] || null;
}

export function findLastVisit(visits = [], now = new Date()) {
  const cutoff = parseRecordDate(now);
  if (!cutoff || !Array.isArray(visits)) return null;
  const pastVisits = visits
    .filter((visit) => {
      const date = parseRecordDate(visit?.datetime);
      return date &&
        date.getTime() <= cutoff.getTime() &&
        !["Отменен", "Не пришел"].includes(visit.status);
    })
    .sort((first, second) =>
      parseRecordDate(second.datetime).getTime() - parseRecordDate(first.datetime).getTime(),
    );
  return pastVisits.find((visit) =>
    ["Выполнено", "Готов", "Готово", "Выдан"].includes(visit.status),
  ) || pastVisits[0] || null;
}

export function normalizePhoneForMessaging(phone, defaultCountryCode = "373") {
  const rawPhone = String(phone || "").trim();
  let digits = rawPhone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (!rawPhone.startsWith("+") && !digits.startsWith(defaultCountryCode)) {
    digits = digits.startsWith("0")
      ? `${defaultCountryCode}${digits.slice(1)}`
      : `${defaultCountryCode}${digits}`;
  }
  if (digits.length < 8 || digits.length > 15) return "";
  if (digits.startsWith("373") && digits.length !== 11) return "";
  return digits;
}

export function reminderChannelLinks(phone, message) {
  const digits = normalizePhoneForMessaging(phone);
  const encodedMessage = encodeURIComponent(message);
  return [
    { id: "sms", label: "SMS", href: digits ? `sms:+${digits}?body=${encodedMessage}` : "" },
    {
      id: "whatsapp",
      label: "WhatsApp",
      href: digits ? `https://wa.me/${digits}?text=${encodedMessage}` : "",
    },
    {
      id: "viber",
      label: "Viber",
      href: digits ? `viber://chat?number=%2B${digits}` : "",
      copyBeforeOpen: true,
    },
    {
      id: "telegram",
      label: "Telegram",
      href: digits ? `https://t.me/+${digits}?text=${encodedMessage}` : "",
    },
  ];
}

export function buildWinbackRecipients(customers = [], visits = [], now = new Date()) {
  const recipients = new Map();
  const customerKeysByPhone = new Map();
  const customerKeysById = new Map();
  const records = (items) => Array.isArray(items)
    ? items.filter((item) => item !== null && typeof item === "object" && !Array.isArray(item))
    : [];

  for (const customer of records(customers)) {
    const phone = normalizePhoneForMessaging(customer.phone);
    const key = customer.id != null
      ? `customer:${customer.id}`
      : phone
        ? `phone:${phone}`
        : "";
    if (!key) continue;
    recipients.set(key, {
      id: key,
      customerId: customer.id || "",
      name: customer.name || "",
      phone: customer.phone || "",
      car: "",
      lastVisit: "",
    });
    if (customer.id != null) customerKeysById.set(String(customer.id), key);
    if (phone) customerKeysByPhone.set(phone, key);
  }

  for (const visit of records(visits)) {
    if (!["Выполнено", "Готов", "Готово", "Выдан"].includes(visit.status)) continue;
    const visitedAt = parseRecordDate(visit.datetime);
    if (!visitedAt || visitedAt.getTime() > now.getTime()) continue;
    const phone = normalizePhoneForMessaging(visit.phone);
    const key = (visit.customerId != null &&
      (customerKeysById.get(String(visit.customerId)) || `customer:${visit.customerId}`)) ||
      customerKeysByPhone.get(phone) ||
      (phone ? `phone:${phone}` : `visit:${visit.id}`);
    const recipient = recipients.get(key) || {
      id: key,
      customerId: visit.customerId || "",
      name: "",
      phone: visit.phone || "",
      car: "",
      lastVisit: "",
    };
    if (
      !recipient.lastVisit ||
      visitedAt.getTime() > parseRecordDate(recipient.lastVisit).getTime()
    ) {
      recipient.lastVisit = visit.datetime;
      recipient.car = visit.car || recipient.car;
      recipient.phone = visit.phone || recipient.phone;
    }
    recipients.set(key, recipient);
  }

  return [...recipients.values()]
    .filter((recipient) => recipient.lastVisit && recipient.phone)
    .sort((first, second) =>
      parseRecordDate(first.lastVisit).getTime() - parseRecordDate(second.lastVisit).getTime(),
    );
}
