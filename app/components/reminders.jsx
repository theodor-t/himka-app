"use client";

import { useEffect, useMemo, useState } from "react";
import { Empty, PaginationControls } from "./record-ui";
import { usePagination } from "../hooks/use-pagination";
import { recordList } from "../lib/records.mjs";
import { dateTimeText, parseDate } from "../lib/format.mjs";
import { buildWinbackRecipients, findLastVisit, findNextAppointment, getReminderTemplates, normalizePhoneForMessaging, REMINDER_VARIABLES, reminderChannelLinks, renderReminderTemplate } from "../lib/messages.mjs";

export default function Reminders({
  db,
  saving,
  canManageTemplates,
  reminderRequest,
  upsert,
  copyText,
  createId,
  isDoneStatus,
}) {
  const [selectedTemplateId, setSelectedTemplateId] = useState("default-appointment-ru");
  const [selectedRecipientId, setSelectedRecipientId] = useState("");
  const [selectedRecipientPhone, setSelectedRecipientPhone] = useState("");
  const [recipientSearch, setRecipientSearch] = useState("");
  const [inactiveDays, setInactiveDays] = useState("60");
  const [discount, setDiscount] = useState("10%");
  const [templateEditorOpen, setTemplateEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [templateDraft, setTemplateDraft] = useState({
    name: "",
    kind: "appointment",
    language: "ru",
    body: "",
  });
  const [copyNotice, setCopyNotice] = useState("");
  const [channelNotice, setChannelNotice] = useState("");

  useEffect(() => {
    if (!reminderRequest) return;
    setSelectedTemplateId(reminderRequest.templateId);
    setSelectedRecipientId(reminderRequest.recipientId || "");
    setSelectedRecipientPhone(normalizePhoneForMessaging(reminderRequest.phone || ""));
    setRecipientSearch("");
    if (reminderRequest.kind === "winback") setInactiveDays("0");
  }, [reminderRequest]);

  const templates = getReminderTemplates(db.messageTemplates);
  const selectedTemplate = templates.find((item) => String(item.id) === selectedTemplateId) || templates[0] || null;

  const customersById = new Map((db.customers || []).map((customer) => [String(customer.id), customer]));
  const customersByPhone = new Map((db.customers || [])
    .map((customer) => [normalizePhoneForMessaging(customer.phone), customer])
    .filter(([phone]) => phone));
  const upcomingAppointments = useMemo(() => {
    const now = Date.now();
    return (db.clients || [])
      .filter((item) => {
        const date = parseDate(item.datetime);
        return date &&
          date.getTime() >= now &&
          !isDoneStatus(item.status) &&
          !["Отменен", "Не пришел"].includes(item.status);
      })
      .sort((first, second) =>
        (parseDate(first.datetime)?.getTime() || 0) - (parseDate(second.datetime)?.getTime() || 0),
      )
      .map((item) => {
        const customer = customersById.get(String(item.customerId)) ||
          customersByPhone.get(normalizePhoneForMessaging(item.phone));
        return {
          ...item,
          name: customer?.name || item.customerName || "",
          phone: item.phone || customer?.phone || "",
        };
      });
  }, [db.clients, db.customers]);

  const winbackRecipients = useMemo(
    () => buildWinbackRecipients(db.customers || [], db.clients || []),
    [db.clients, db.customers],
  );
  const inactiveCutoff = new Date();
  inactiveCutoff.setDate(inactiveCutoff.getDate() - Math.max(0, Number(inactiveDays) || 0));
  const eligibleWinbackRecipients = winbackRecipients.filter((recipient) =>
    !Number(inactiveDays) || (parseDate(recipient.lastVisit)?.getTime() || 0) <= inactiveCutoff.getTime(),
  );
  const recipients = selectedTemplate?.kind === "winback"
    ? eligibleWinbackRecipients
    : upcomingAppointments;
  const normalizedRecipientSearch = recipientSearch.trim().toLocaleLowerCase("ru");
  const visibleRecipients = recipients.filter((recipient) => [
    recipient.name,
    recipient.car,
    recipient.phone,
  ].some((value) => String(value || "").toLocaleLowerCase("ru").includes(normalizedRecipientSearch)));
  const recipientPagination = usePagination(visibleRecipients);
  const templatePagination = usePagination(templates);
  const selectedRecipient = recipientPagination.items.find((item) => String(item.id) === selectedRecipientId) ||
    recipientPagination.items.find((item) =>
      selectedRecipientPhone && normalizePhoneForMessaging(item.phone) === selectedRecipientPhone,
    ) ||
    recipientPagination.items[0] ||
    null;
  const message = selectedTemplate && selectedRecipient
    ? renderReminderTemplate(
        selectedTemplate.body || selectedTemplate.message || "",
        { ...selectedRecipient, discount },
        selectedTemplate.language || "ru",
      )
    : "";
  const channelLinks = selectedRecipient
    ? reminderChannelLinks(selectedRecipient.phone, message)
    : [];

  const openNewTemplate = () => {
    setEditingTemplate(null);
    setTemplateDraft({ name: "", kind: "appointment", language: "ru", body: "" });
    setTemplateEditorOpen(true);
  };

  const editTemplate = (template) => {
    if (!template) return;
    setEditingTemplate(template);
    setTemplateDraft({
      name: template.name || "",
      kind: template.kind || "appointment",
      language: template.language || "ru",
      body: template.body || template.message || "",
    });
    setTemplateEditorOpen(true);
  };
  const openEditTemplate = () => editTemplate(selectedTemplate);
  const selectTemplate = (template) => {
    setSelectedTemplateId(String(template.id));
    setSelectedRecipientId("");
    setSelectedRecipientPhone("");
    setRecipientSearch("");
  };

  const saveTemplate = async (event) => {
    event.preventDefault();
    const template = {
      ...editingTemplate,
      id: editingTemplate?.id || createId(),
      module: "reminders",
      name: templateDraft.name.trim(),
      kind: templateDraft.kind,
      language: templateDraft.language,
      body: templateDraft.body.trim(),
      archived: false,
    };
    const saved = await upsert(template, editingTemplate);
    if (!saved) return;
    setSelectedTemplateId(String(template.id));
    setTemplateEditorOpen(false);
    setEditingTemplate(null);
  };

  const copyMessage = async () => {
    try {
      await copyText(message);
      setCopyNotice("Текст скопирован");
    } catch (error) {
      setCopyNotice(error.message);
    }
    window.setTimeout(() => setCopyNotice(""), 1800);
  };

  return (
    <>
      <section className="section-head reminder-section-head">
        <div>
          <p className="eyebrow">Сообщения клиентам</p>
          <h2>Напоминания</h2>
        </div>
        {canManageTemplates && (
          <button type="button" className="text-button" disabled={saving} onClick={openNewTemplate}>
            + Шаблон
          </button>
        )}
      </section>
      {!canManageTemplates && (
        <p className="notice">Шаблоны может изменять администратор или менеджер.</p>
      )}
      <details className="reminder-guide">
        <summary>Как подготовить и отправить сообщение</summary>
        <ol>
          <li>Выберите шаблон: напоминание о записи или возврат клиента.</li>
          <li>Выберите получателя и проверьте готовый текст в предпросмотре.</li>
          <li>Нажмите нужный мессенджер. Сообщение откроется там, а отправку нужно подтвердить самостоятельно.</li>
        </ol>
        <p>Кнопка «Напомнить» в карточке клиента готовит сообщение о возврате; для напоминания о времени записи нажмите её на карточке будущей записи.</p>
      </details>
      <section className="reminder-compose">
        <label>
          Шаблон сообщения
          <select
            value={selectedTemplate ? String(selectedTemplate.id) : ""}
            onChange={(event) => {
                const template = templates.find((item) => String(item.id) === event.target.value);
                if (template) selectTemplate(template);
            }}
          >
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name} · {template.language === "ro" ? "RO" : "RU"}
              </option>
            ))}
          </select>
        </label>
        {selectedTemplate?.kind === "winback" && (
          <div className="reminder-inline-fields">
            <label>
              Не были минимум дней (0 — без ограничения)
              <input
                type="number"
                inputMode="numeric"
                min="0"
                max="3650"
                value={inactiveDays}
                onChange={(event) => setInactiveDays(event.target.value)}
              />
            </label>
            <label>
              Скидка
              <input value={discount} onChange={(event) => setDiscount(event.target.value)} placeholder="Например, 15%" />
            </label>
          </div>
        )}
        <label>
          Найти получателя
          <input
            type="search"
            value={recipientSearch}
            onChange={(event) => setRecipientSearch(event.target.value)}
            placeholder="Имя, автомобиль или телефон"
          />
        </label>
        <label>
          Получатель
          <select
            value={selectedRecipient ? String(selectedRecipient.id) : ""}
            onChange={(event) => {
              setSelectedRecipientId(event.target.value);
              setSelectedRecipientPhone("");
            }}
            disabled={!visibleRecipients.length}
          >
            {recipientPagination.items.map((recipient) => {
              const date = selectedTemplate?.kind === "winback"
                ? recipient.lastVisit
                : recipient.datetime;
              const details = [
                recipient.name || recipient.car || "Клиент",
                recipient.name && recipient.car ? recipient.car : "",
                recipient.phone,
                date ? dateTimeText(date) : "",
              ].filter(Boolean).join(" · ");
              return <option key={recipient.id} value={recipient.id}>{details}</option>;
            })}
          </select>
          {!visibleRecipients.length && (
            <small className="reminder-hint">
              {selectedTemplate?.kind === "winback"
                ? "Нет завершённых заказов, подходящих под этот срок."
                : "Нет будущих записей с подходящим статусом."}
            </small>
          )}
        </label>
        <PaginationControls pagination={recipientPagination} />
        {selectedTemplate && canManageTemplates && (
          <div className="reminder-template-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={openEditTemplate}>
              Изменить шаблон
            </button>
          </div>
        )}
      </section>
      <section className="reminder-library">
        <div className="reminder-library-heading">
          <div>
            <p className="eyebrow">Библиотека сообщений</p>
            <h3>Все шаблоны</h3>
          </div>
          <small>{templates.length}</small>
        </div>
        <div className="reminder-template-list">
          {templatePagination.items.map((template) => (
            <article
              className={`reminder-template-card${String(template.id) === String(selectedTemplate?.id) ? " active" : ""}`}
              key={template.id}
            >
              <div className="reminder-template-card-heading">
                <button type="button" onClick={() => selectTemplate(template)}>
                  <strong>{template.name}</strong>
                  <small>
                    {template.kind === "winback" ? "Возврат клиента" : "Напоминание о записи"}
                    {" · "}{template.language === "ro" ? "Română" : "Русский"}
                  </small>
                </button>
                {canManageTemplates && (
                  <button type="button" className="text-button" disabled={saving} onClick={() => editTemplate(template)}>
                    Изменить
                  </button>
                )}
              </div>
              <details>
                <summary>Показать текст</summary>
                <p>{template.body || template.message || ""}</p>
              </details>
            </article>
          ))}
          {!templates.length && <Empty title="Шаблонов нет" text="Добавьте первый шаблон сообщения." />}
        </div>
        <PaginationControls pagination={templatePagination} />
      </section>
      <section className="reminder-preview">
        <div className="reminder-preview-head">
          <div>
            <p className="eyebrow">Предпросмотр</p>
            <h3>{selectedTemplate?.name || "Сообщение"}</h3>
          </div>
          <button type="button" className="text-button" disabled={!message} onClick={copyMessage}>
            {copyNotice || "Копировать"}
          </button>
        </div>
        <p className="reminder-preview-message">
          {message || "Выберите подходящего получателя, чтобы подготовить сообщение."}
        </p>
        {selectedRecipient && !normalizePhoneForMessaging(selectedRecipient.phone) && (
          <p className="notice error">У получателя нет корректного номера телефона.</p>
        )}
        <div className="reminder-channel-list">
          {channelLinks.map((channel) => channel.href ? (
            <a
              key={channel.id}
              className="reminder-channel"
              href={channel.href}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                setChannelNotice("");
                if (channel.copyBeforeOpen) {
                  void copyText(message)
                    .then(() => setChannelNotice("Текст скопирован — вставьте его в Viber."))
                    .catch((error) => setChannelNotice(error.message));
                }
              }}
            >
              {channel.label}
            </a>
          ) : (
            <button key={channel.id} type="button" className="reminder-channel" disabled>
              {channel.label}
            </button>
          ))}
        </div>
        {channelNotice && <small className="reminder-hint">{channelNotice}</small>}
        <small className="reminder-hint">
          Откроется выбранное приложение с подготовленным сообщением. Отправку нужно подтвердить в самом приложении.
        </small>
      </section>
      {templateEditorOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !saving && setTemplateEditorOpen(false)}>
          <form className="sheet reminder-template-form" onSubmit={saveTemplate}>
            <div className="sheet-head">
              <div>
                <p className="eyebrow">{editingTemplate ? "Настройка шаблона" : "Новый шаблон"}</p>
                <h2>{editingTemplate ? "Изменить сообщение" : "Создать сообщение"}</h2>
              </div>
              <button type="button" disabled={saving} onClick={() => setTemplateEditorOpen(false)}>Закрыть</button>
            </div>
            <label>
              Название
              <input
                required
                value={templateDraft.name}
                onChange={(event) => setTemplateDraft((current) => ({ ...current, name: event.target.value }))}
                placeholder="Например, скидка постоянным клиентам"
              />
            </label>
            <div className="reminder-inline-fields">
              <label>
                Для чего шаблон
                <select
                  value={templateDraft.kind}
                  onChange={(event) => setTemplateDraft((current) => ({ ...current, kind: event.target.value }))}
                >
                  <option value="appointment">Напоминание о записи</option>
                  <option value="winback">Возврат клиента / акция</option>
                </select>
              </label>
              <label>
                Язык
                <select
                  value={templateDraft.language}
                  onChange={(event) => setTemplateDraft((current) => ({ ...current, language: event.target.value }))}
                >
                  <option value="ru">Русский</option>
                  <option value="ro">Română</option>
                </select>
              </label>
            </div>
            <label>
              Текст сообщения
              <textarea
                required
                rows="6"
                value={templateDraft.body}
                onChange={(event) => setTemplateDraft((current) => ({ ...current, body: event.target.value }))}
                placeholder="Здравствуйте, {{client}}! Вы записаны {{date}} в {{time}}."
              />
            </label>
            <div className="reminder-variable-list">
              <small>Нажмите, чтобы добавить переменную в конец текста:</small>
              <div>
                {REMINDER_VARIABLES.map((variable) => (
                  <button
                    key={variable.key}
                    type="button"
                    title={variable.description}
                    onClick={() => setTemplateDraft((current) => ({
                      ...current,
                      body: `${current.body}${current.body && !current.body.endsWith(" ") ? " " : ""}${variable.key}`,
                    }))}
                  >
                    {variable.key}
                  </button>
                ))}
              </div>
            </div>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Сохранить шаблон"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
