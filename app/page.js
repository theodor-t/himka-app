"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiDelete, apiGet, apiPost } from "./lib/api-client.mjs";
import { amountToCents, centsToAmount, dateTimeText, localDateTimeValue, money, parseDate } from "./lib/format.mjs";
import { buildDeleteOrderOperations, buildOrderOperations } from "./lib/order-operations.mjs";
import { roleCanWriteCollection } from "./lib/access-control.mjs";
import {
  buildWinbackRecipients,
  normalizePhoneForMessaging,
  REMINDER_TEMPLATE_DEFAULTS,
  REMINDER_VARIABLES,
  reminderChannelLinks,
  renderReminderTemplate,
} from "./lib/messages.mjs";

const PRIMARY_TABS = [
  ["today", "Сегодня"],
  ["orders", "Заказы"],
  ["customers", "Клиенты"],
  ["finance", "Финансы"],
];
const MORE_TABS = [
  ["reminders", "Напоминания"],
  ["stock", "Склад"],
  ["videos", "Видео"],
];
const TABS = [...PRIMARY_TABS, ...MORE_TABS];
const ORDER_TABS = [
  ["today", "Сегодня"],
  ["work", "В работе"],
  ["done", "Готово"],
  ["debts", "Долги"],
  ["cancelled", "Отменены"],
];
const ORDER_STATUS_OPTIONS = [
  "В ожидании",
  "В работе",
  "Готово",
  "Выдан",
  "Отменен",
  "Не пришел",
];

function orderStatusOptions(status) {
  return status && !ORDER_STATUS_OPTIONS.includes(status)
    ? [status, ...ORDER_STATUS_OPTIONS]
    : ORDER_STATUS_OPTIONS;
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function sameDay(dateValue, date = new Date()) {
  const item = parseDate(dateValue);
  return item && item.toDateString() === date.toDateString();
}

function localDateKey(dateValue) {
  const date = parseDate(dateValue);
  if (!date) return "";
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const input = document.createElement("textarea");
  input.value = text;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } finally {
    input.remove();
  }
  if (!copied) throw new Error("Не удалось скопировать текст");
}

function isDone(status) {
  return ["Выполнено", "Готов", "Готово", "Выдан"].includes(status);
}

function isWork(status) {
  return ["В работе", "Выполняется", "Принят"].includes(status);
}

export default function Home() {
  const [auth, setAuth] = useState({ checked: false, user: null, role: null });
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [db, setDb] = useState(null);
  const [tab, setTab] = useState("today");
  const [moreOpen, setMoreOpen] = useState(false);
  const [reminderRequest, setReminderRequest] = useState(null);
  const [orderTab, setOrderTab] = useState("today");
  const [query, setQuery] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [syncStatus, setSyncStatus] = useState("syncing");
  const [refreshingApp, setRefreshingApp] = useState(false);
  const [conflict, setConflict] = useState(null);
  const [busyLabel, setBusyLabel] = useState("");
  const loadingRef = useRef(false);
  const moreMenuRef = useRef(null);
  const moreButtonRef = useRef(null);

  useEffect(() => {
    apiGet("/api/auth")
      .then((result) => setAuth({ checked: true, user: result.user, role: result.role }))
      .catch(() => setAuth({ checked: true, user: null, role: null }));
  }, []);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!moreMenuRef.current?.contains(event.target)) setMoreOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setMoreOpen(false);
      moreButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [moreOpen]);

  const load = async (quiet = false) => {
    if (!auth.user || loadingRef.current) return;
    loadingRef.current = true;
    setSyncStatus("syncing");
    try {
      const next = await apiGet("/api/db");
      setDb(next);
      setSyncStatus("online");
      if (!quiet) setNotice("");
    } catch (error) {
      setSyncStatus("error");
      setNotice(error.message);
    } finally {
      loadingRef.current = false;
    }
  };

  const refreshApplication = async () => {
    if (refreshingApp || saving) return;
    if (!window.confirm("Перезагрузить приложение? Несохраненные изменения будут потеряны.")) return;
    setRefreshingApp(true);
    setNotice("");
    try {
      const registration = "serviceWorker" in navigator
        ? await navigator.serviceWorker.getRegistration()
        : null;
      await registration?.update();
      window.location.reload();
    } catch (error) {
      setRefreshingApp(false);
      setNotice(`Не удалось проверить обновления приложения: ${error.message}`);
    }
  };

  useEffect(() => {
    if (!auth.user) return undefined;
    load();
    const timer = window.setInterval(() => load(true), 30000);
    const refresh = () => document.visibilityState === "visible" && load(true);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [auth.user]);

  const loginSubmit = async (event) => {
    event.preventDefault();
    setAuthError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await apiPost("/api/auth", {
        username: String(form.get("username")),
        password,
      });
      setAuth({ checked: true, user: result.user, role: result.role });
      setPassword("");
    } catch (error) {
      setAuthError(error.message || "Неверный пароль");
    }
  };

  const logout = async () => {
    await apiDelete("/api/auth");
    setAuth({ checked: true, user: null, role: null });
    setDb(null);
  };

  const upsert = async (collection, item, expected) => {
    setSaving(true);
    setBusyLabel(collection === "windows" ? "Сохраняю окно..." : collection === "warehouse" ? "Обновляю склад..." : collection === "services" ? "Сохраняю услугу..." : "Сохраняю...");
    setSyncStatus("saving");
    setNotice("");
    try {
      await apiPost("/api/db", {
        collection,
        item,
        expectedRevision: expected?.revision,
        expectedUpdatedAt: expected?.updatedAt,
      });
      await load(true);
      return true;
    } catch (error) {
      setSyncStatus(error.status === 409 ? "error" : "error");
      if (error.conflict) {
        setConflict({ collection, item, mode: "upsert", expected: null });
      }
      setNotice(error.conflict
        ? "Конфликт: запись уже изменил другой сотрудник. Данные перезагружены."
        : error.message);
      await load(true);
      return false;
    } finally {
      setSaving(false);
      setBusyLabel("");
      setSyncStatus((current) => current === "saving" ? "online" : current);
    }
  };

  const saveOrder = async (item, sourceEditing = editing) => {
    setSaving(true);
    setBusyLabel("Сохраняю запись...");
    setSyncStatus("saving");
    setNotice("");
    let operations = [];
    try {
      operations = buildOrderOperations({ item, editing: sourceEditing, database: db });
      if (operations.some((operation) =>
        operation.collection === "incomes" && amountToCents(operation.item.amount) < 0,
      ) && !window.confirm("Оплаченная сумма уменьшится. Добавить отрицательную корректировку дохода, сохранив историю оплат?")) {
        return;
      }
      await apiPost("/api/db", { operations });
      await load(true);
      setFormOpen(false);
    } catch (error) {
      setSyncStatus("error");
      if (error.conflict) {
        setConflict({ mode: "batch", operations });
      }
      setNotice(error.conflict
        ? "Конфликт: запись уже изменил другой сотрудник."
        : error.message);
      await load(true);
    } finally {
      setSaving(false);
      setBusyLabel("");
      setSyncStatus((current) => current === "saving" ? "online" : current);
    }
  };

  const remove = async (collection, item) => {
    const confirmation = collection === "clients"
      ? "Удалить заказ окончательно? Связанные оплаты и долги будут аннулированы, списанные расходники возвращены. Для сохранения истории используйте статус отмены."
      : "Удалить запись?";
    if (!window.confirm(confirmation)) return false;
    setSaving(true);
    setSyncStatus("saving");
    setBusyLabel("Удаляю запись...");
    let operations = [];
    try {
      if (collection === "clients") {
        operations = buildDeleteOrderOperations({ order: item, database: db });
        await apiPost("/api/db", { operations });
      } else {
        await apiDelete("/api/db", {
          collection,
          id: item.id,
          expectedRevision: item.revision,
          expectedUpdatedAt: item.updatedAt,
        });
      }
      await load(true);
      return true;
    } catch (error) {
      setSyncStatus("error");
      if (error.conflict) {
        if (collection === "clients") setConflict({ mode: "batch", operations });
        else setConflict({ collection, item, mode: "delete", expected: null });
      }
      setNotice(error.conflict
        ? "Конфликт: запись уже изменил другой сотрудник."
        : error.message);
      await load(true);
      return false;
    } finally {
      setSaving(false);
      setBusyLabel("");
      setSyncStatus((current) => current === "saving" ? "online" : current);
    }
  };

  const markDebtPaid = async (debt) => {
    setSaving(true);
    setBusyLabel("Регистрирую оплату...");
    setSyncStatus("saving");
    let operations = [];
    try {
      const income = {
        id: newId(),
        debtId: debt.id,
        clientId: debt.clientId,
        orderId: debt.orderId || "",
        amount: debt.amount,
        date: new Date().toISOString(),
      };
      operations = [
        {
          collection: "debts",
          id: String(debt.id),
          item: { ...debt, paid: true },
          expectedRevision: debt.revision,
          expectedUpdatedAt: debt.updatedAt,
        },
        { collection: "incomes", id: income.id, item: income },
      ];
      await apiPost("/api/db", { operations });
      await load(true);
    } catch (error) {
      if (error.conflict) setConflict({ mode: "batch", operations });
      setNotice(error.conflict ? "Конфликт: долг уже изменил другой сотрудник." : error.message);
      await load(true);
    } finally {
      setSaving(false);
      setBusyLabel("");
      setSyncStatus((current) => current === "saving" ? "online" : current);
    }
  };

  const changeOrderStatus = (item, status) => {
    const paid = (db.incomes || [])
      .filter((income) => String(income.orderId || income.clientId || "") === String(item.id) && income.voided !== true)
      .reduce((sum, income) => sum + amountToCents(income.amount), 0);
    saveOrder({ ...item, status, paidAmount: centsToAmount(paid) }, item);
  };

  const openReminder = (kind, recipient) => {
    setReminderRequest({
      templateId: kind === "winback" ? "default-winback-ru" : "default-appointment-ru",
      kind,
      recipientId: String(recipient.reminderId || recipient.id || ""),
      phone: recipient.phone || "",
    });
    setTab("reminders");
    setMoreOpen(false);
  };

  const resolveConflictReload = async () => {
    setConflict(null);
    await load(true);
  };

  const resolveConflictOverwrite = async () => {
    if (!conflict) return;
    setSaving(true);
    setSyncStatus("saving");
    try {
      if (conflict.mode === "delete") {
        await apiDelete("/api/db", { collection: conflict.collection, id: conflict.item.id });
      } else if (conflict.mode === "batch") {
        const operations = conflict.operations.map(({ expectedRevision, expectedUpdatedAt, ...operation }) => operation);
        await apiPost("/api/db", { operations });
      } else {
        await apiPost("/api/db", { collection: conflict.collection, item: conflict.item });
      }
      setConflict(null);
      await load(true);
    } catch (error) {
      setSyncStatus("error");
      setNotice(error.message);
    } finally {
      setSaving(false);
      setSyncStatus((current) => current === "saving" ? "online" : current);
    }
  };

  if (!auth.checked) return <main className="loading-screen"><AppLoader /></main>;
  if (!auth.user) {
    return (
      <main className="auth-screen">
        <form className="auth-card" onSubmit={loginSubmit}>
          <div className="brand-mark">AD</div>
          <div>
            <p className="eyebrow">Система учета</p>
            <h1>Angel Detailing</h1>
          </div>
          <label>
            Пользователь
            <select name="username" defaultValue="TUDOR">
              <option>TUDOR</option>
              <option>DAN</option>
            </select>
          </label>
          <label>
            Пароль
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
          </label>
          {authError && <p className="notice error">{authError}</p>}
          <button className="primary-button" type="submit">Войти</button>
        </form>
      </main>
    );
  }
  if (!db) return <main className="loading-screen"><AppLoader /></main>;

  const customersById = new Map((db.customers || []).map((customer) => [String(customer.id), customer]));
  const customersByPhone = new Map((db.customers || [])
    .map((customer) => [normalizePhoneForMessaging(customer.phone), customer])
    .filter(([phone]) => phone));
  const allOrders = (db.clients || []).map((item) => {
    const customer = customersById.get(String(item.customerId)) ||
      customersByPhone.get(normalizePhoneForMessaging(item.phone));
    return {
      ...item,
      customerName: item.customerName || customer?.name || "",
      phone: item.phone || customer?.phone || "",
    };
  });
  const appointments = allOrders.filter((item) => !["Отменен", "Не пришел"].includes(item.status));
  const moreActive = MORE_TABS.some(([id]) => id === tab);

  return (
    <main className="app-shell">
      <header className="top-header">
        <div>
          <p className="eyebrow">Angel Detailing</p>
          <h1>{TABS.find(([id]) => id === tab)?.[1]}</h1>
        </div>
        <div className="header-actions">
          <button className="sync-status" type="button" onClick={() => load(true)} title="Обновить сейчас" aria-label="Обновить данные">
            <span className={`sync-dot ${syncStatus}`} />
            <small>{syncStatus === "saving" ? "Сохранение..." : syncStatus === "syncing" ? "Обновление..." : syncStatus === "error" ? "Ошибка сети" : "Онлайн"}</small>
          </button>
          <button
            className={`app-refresh${refreshingApp ? " refreshing" : ""}`}
            type="button"
            onClick={refreshApplication}
            disabled={refreshingApp || saving}
            title="Перезагрузить приложение"
            aria-label="Перезагрузить приложение"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 11a8.1 8.1 0 0 0-14.9-3L3 11" />
              <path d="M3 4v7h7" />
              <path d="M4 13a8.1 8.1 0 0 0 14.9 3L21 13" />
              <path d="M21 20v-7h-7" />
            </svg>
          </button>
          <button className="avatar-button" type="button" onClick={logout} title="Выйти">{auth.user.slice(0, 1)}</button>
        </div>
      </header>

      <section className="content">
        {notice && <div className="notice error">{notice}</div>}
        {saving && (
          <div className="action-toast" role="status" aria-live="polite">
            <span className="toast-spinner" />
            {busyLabel || "Выполняется сохранение..."}
          </div>
        )}
        {tab === "today" && (
          <Today
            db={db}
            appointments={appointments}
            saving={saving}
            openReminder={openReminder}
            openForm={(item = null) => { setEditing(item); setFormOpen(true); }}
            changeStatus={changeOrderStatus}
            upsert={(item) => upsert("windows", item, item)}
            remove={(item) => remove("windows", item)}
          />
        )}
        {tab === "orders" && (
          <Orders
            db={db}
            allOrders={allOrders}
            appointments={appointments}
            openReminder={openReminder}
            orderTab={orderTab}
            setOrderTab={setOrderTab}
            saving={saving}
            openForm={(item = null) => { setEditing(item); setFormOpen(true); }}
            changeStatus={changeOrderStatus}
            markDebtPaid={markDebtPaid}
            remove={(item) => remove("clients", item)}
          />
        )}
        {tab === "reminders" && (
          <Reminders
            db={db}
            saving={saving}
            canManageTemplates={roleCanWriteCollection(auth.role, "messageTemplates")}
            reminderRequest={reminderRequest}
            upsert={(item, expected) => upsert("messageTemplates", item, expected)}
          />
        )}
        {tab === "customers" && (
          <Customers
            db={db}
            query={query}
            setQuery={setQuery}
            openReminder={openReminder}
            openForm={(item = null) => { setEditing(item); setFormOpen(true); }}
          />
        )}
        {tab === "stock" && (
          <Stock
            db={db}
            saving={saving}
            upsert={(item, expected) => upsert("warehouse", item, expected)}
            remove={(item) => remove("warehouse", item)}
          />
        )}
        {tab === "finance" && (
          <Finance
            db={db}
            saving={saving}
            upsert={(collection, item, expected) => upsert(collection, item, expected)}
            remove={remove}
          />
        )}
        {tab === "videos" && (
          <VideoDescriptions
            items={db.videoDescriptions || []}
            saving={saving}
            canManage={roleCanWriteCollection(auth.role, "videoDescriptions")}
            author={auth.user}
            upsert={(item, expected) => upsert("videoDescriptions", item, expected)}
          />
        )}
      </section>

      {tab !== "finance" && tab !== "stock" && tab !== "videos" && tab !== "reminders" && (
        <button className="floating-add" type="button" onClick={() => { setEditing(null); setFormOpen(true); }} aria-label="Новая запись">
          <span>+</span>
          Запись
        </button>
      )}

      <nav className="dock" aria-label="Основная навигация">
        {PRIMARY_TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "active" : ""}
            onClick={() => {
              setTab(id);
              setMoreOpen(false);
              moreButtonRef.current?.focus();
            }}
            aria-current={tab === id ? "page" : undefined}
          >
            <NavIcon id={id} />
            <small>{label}</small>
          </button>
        ))}
        <div className="dock-more" ref={moreMenuRef}>
          <button
            ref={moreButtonRef}
            type="button"
            className={moreActive || moreOpen ? "active" : ""}
            aria-label="Ещё разделы"
            aria-expanded={moreOpen}
            aria-controls="more-menu-list"
            onClick={() => setMoreOpen((current) => !current)}
          >
            <NavIcon id="more" />
            <small>Ещё</small>
          </button>
          {moreOpen && (
            <div className="more-menu" id="more-menu-list" aria-label="Дополнительные разделы">
              {MORE_TABS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={tab === id ? "active" : ""}
                  onClick={() => { setTab(id); setMoreOpen(false); }}
                  aria-current={tab === id ? "page" : undefined}
                >
                  <NavIcon id={id} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </nav>

      {formOpen && (
        <OrderForm
          db={db}
          item={editing}
          saving={saving}
          onClose={() => setFormOpen(false)}
          onSave={(item) => saveOrder(item)}
          onAddService={(item, expected) => upsert("services", item, expected)}
        />
      )}
      {conflict && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="sheet conflict-sheet">
            <div className="sheet-head"><h2>Запись изменилась</h2></div>
            <p>Другой телефон обновил эту запись. Выберите, что сохранить.</p>
            <div className="conflict-actions">
              <button type="button" className="secondary-button" onClick={resolveConflictReload}>Обновить</button>
              <button type="button" className="primary-button" onClick={resolveConflictOverwrite}>Сохранить мои правки</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function Today({ db, appointments, openForm, openReminder, changeStatus, upsert, remove, saving }) {
  const today = appointments
    .filter((item) => sameDay(item.datetime))
    .sort((first, second) =>
      (parseDate(first.datetime)?.getTime() || 0) - (parseDate(second.datetime)?.getTime() || 0),
    );
  const incomeToday = (db.incomes || [])
    .filter((item) => item.voided !== true && sameDay(item.date))
    .reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const openDebts = (db.debts || [])
    .filter((item) => !item.paid && item.voided !== true)
    .reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const [windowOpen, setWindowOpen] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");
  const [showAllWindows, setShowAllWindows] = useState(false);
  const activeWindows = (db.windows || []).filter((item) => {
    const date = parseDate(item.datetime);
    return date && date.getTime() >= Date.now();
  }).sort((first, second) =>
    (parseDate(first.datetime)?.getTime() || 0) - (parseDate(second.datetime)?.getTime() || 0),
  );
  const visibleWindows = showAllWindows ? activeWindows : activeWindows.slice(0, 5);
  const createWindow = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const datetime = String(data.get("datetime"));
    if (!datetime) return;
    const saved = await upsert({ id: newId(), datetime, comment: String(data.get("comment") || "") });
    if (saved) setWindowOpen(false);
  };
  const copyWindows = async () => {
    const text = activeWindows.length
      ? `Свободные окна Angel Detailing:\n${activeWindows.map((item) => {
          const date = parseDate(item.datetime);
          return date ? `${date.toLocaleDateString("ru-RU")} в ${date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : item.datetime;
        }).join("\n")}`
      : "На ближайшее время свободных окон пока нет.";
    await copyText(text);
    setCopyNotice("Скопировано");
    window.setTimeout(() => setCopyNotice(""), 1600);
  };
  return (
    <>
      <div className="metrics">
        <Metric label="Машин" value={String(today.length)} />
        <Metric label="Поступления сегодня" value={money(centsToAmount(incomeToday))} />
        <Metric label="Долги всего" value={money(centsToAmount(openDebts))} />
      </div>
      <section className="section-head">
        <div>
          <p className="eyebrow">Расписание</p>
          <h2>На сегодня</h2>
          <p className="today-date">{new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
      </section>
      <section className="windows-section">
        <div className="windows-head">
          <div><p className="eyebrow">Свободное время</p><h2>Окна</h2></div>
          <div className="windows-actions">
            <button type="button" className="text-button" onClick={copyWindows}>
              {copyNotice || "Скопировать сообщение"}
            </button>
            <button type="button" className="text-button" onClick={() => setWindowOpen(true)} disabled={saving}>+ Окно</button>
          </div>
        </div>
        <div className="window-list">
          {visibleWindows.map((item) => {
            const date = parseDate(item.datetime);
            return (
              <article className="window-card" key={item.id}>
                <div>
                  <strong>{date ? date.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" }) : item.datetime}</strong>
                  <small>{date ? date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : ""}</small>
                  {item.comment && <small className="window-comment">{item.comment}</small>}
                </div>
                <button type="button" onClick={() => openForm({ datetime: item.datetime, windowId: item.id })}>Записать сюда</button>
                <button type="button" className="window-remove" aria-label="Удалить окно" onClick={() => remove(item)}>×</button>
              </article>
            );
          })}
          {!activeWindows.length && <p className="windows-empty">Свободных окон нет</p>}
        </div>
        {activeWindows.length > 5 && (
          <button
            type="button"
            className="windows-expand text-button"
            aria-expanded={showAllWindows}
            onClick={() => setShowAllWindows((current) => !current)}
          >
            {showAllWindows ? "Свернуть" : `Показать все окна (${activeWindows.length})`}
          </button>
        )}
      </section>
      {windowOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setWindowOpen(false)}>
          <form className="sheet" onSubmit={createWindow}>
            <div className="sheet-head"><h2>Новое свободное окно</h2><button type="button" onClick={() => setWindowOpen(false)}>Закрыть</button></div>
            <label>Дата и время<input name="datetime" type="datetime-local" defaultValue={localDateTimeValue(new Date(Date.now() + 3600000))} required /></label>
            <label>Комментарий<input name="comment" placeholder="Например: 1 час" /></label>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Добавить окно"}
            </button>
          </form>
        </div>
      )}
      <div className="card-list">
        {today.map((item) => (
          <article className="order-card" key={item.id} onClick={() => openForm(item)}>
            <div className="card-main">
              <StatusDot status={item.status} />
              <div className="order-details">
                <h3>{item.car || "Автомобиль"}</h3>
                <p>{item.service || "Услуга не указана"} · {parseDate(item.datetime)?.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) || "—"}</p>
                <OrderPhone
                  db={db}
                  phone={item.phone}
                  car={item.car}
                  recipient={{ ...item, name: item.customerName || "", reminderId: String(item.id) }}
                  kind="appointment"
                  onReminder={() => openReminder("appointment", item)}
                />
              </div>
            </div>
            <div className="card-side">
              <strong>{money(item.servicePrice || 0)}</strong>
              <select
                className="status-select"
                aria-label={`Статус записи: ${item.car || "Автомобиль"}`}
                disabled={saving}
                value={item.status || "В ожидании"}
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => changeStatus(item, event.target.value)}
              >
                {orderStatusOptions(item.status).map((status) => <option key={status}>{status}</option>)}
              </select>
            </div>
          </article>
        ))}
        {!today.length && <Empty title="Свободный день" text="Новых записей на сегодня нет." />}
      </div>
    </>
  );
}

function AppLoader() {
  return (
    <div className="app-loader" role="status" aria-label="Загрузка">
      <span className="brand-mark loader-mark">AD</span>
      <span className="loader-ring" />
    </div>
  );
}

function Metric({ label, value }) {
  return <article className="metric"><span>{label}</span><strong>{value}</strong></article>;
}

function StatusDot({ status }) {
  const type = isDone(status) ? "done" : isWork(status) ? "work" : "wait";
  return <span className={`status-dot ${type}`} />;
}

function NavIcon({ id }) {
  const icons = {
    today: (
      <>
        <rect x="3.5" y="5" width="17" height="16" rx="2.5" />
        <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" />
      </>
    ),
    orders: (
      <>
        <path d="M8 4H5.5A2.5 2.5 0 0 0 3 6.5v13A1.5 1.5 0 0 0 4.5 21h15a1.5 1.5 0 0 0 1.5-1.5v-13A2.5 2.5 0 0 0 18.5 4H16" />
        <rect x="8" y="2.5" width="8" height="4" rx="1.5" />
        <path d="M7 11h10M7 15h10" />
      </>
    ),
    customers: (
      <>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5.5a3.5 3.5 0 0 1 0 6.8M18 14a5.5 5.5 0 0 1 3.5 5" />
      </>
    ),
    finance: (
      <>
        <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H20v15H5.5A2.5 2.5 0 0 1 3 17.5z" />
        <path d="M3 8h17M16 13h4" />
        <circle cx="16" cy="13" r="1" fill="currentColor" stroke="none" />
      </>
    ),
    reminders: (
      <>
        <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
      </>
    ),
    stock: (
      <>
        <path d="m3 7 9-4 9 4v10l-9 4-9-4z" />
        <path d="m3 7 9 4 9-4M12 11v10M7.5 5l9 4" />
      </>
    ),
    videos: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <path d="m10 9 5 3-5 3z" />
      </>
    ),
    more: (
      <>
        <circle cx="5" cy="12" r="1" />
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
      </>
    ),
  };

  return (
    <svg className="dock-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {icons[id] || icons.more}
    </svg>
  );
}

function cardReminderTemplate(db, kind) {
  const fallback = REMINDER_TEMPLATE_DEFAULTS.find((item) =>
    item.kind === kind && item.language === "ru",
  );
  const savedTemplates = (db.messageTemplates || []).filter((item) =>
    item.module === "reminders" && item.kind === kind && item.archived !== true,
  );
  return savedTemplates.find((item) => item.id === fallback?.id) || savedTemplates[0] || fallback;
}

function OrderPhone({ db, phone, car, recipient, kind = "appointment", onReminder }) {
  const digits = normalizePhoneForMessaging(phone);
  const template = cardReminderTemplate(db, kind);
  const fallbackMessage = kind === "winback" && !recipient?.lastVisit
    ? "Здравствуйте, {{client}}! Будем рады видеть вас в {{business}}. Для вас есть специальные предложения."
    : template?.body || template?.message || "";
  const message = renderReminderTemplate(
    fallbackMessage,
    { ...recipient, car: recipient?.car || car, phone, discount: "10%" },
    template?.language || "ru",
  );
  const links = reminderChannelLinks(phone, message);
  const [channelNotice, setChannelNotice] = useState("");
  return (
    <div className="order-contact">
      <span className="contact-phone">{phone || "Телефон не указан"}</span>
      <div className="contact-actions">
        {digits ? (
          <a
            className="contact-action"
            href={`tel:+${digits}`}
            aria-label={`Позвонить клиенту ${car || ""} ${phone}`}
            onClick={(event) => event.stopPropagation()}
          >
            <span aria-hidden="true">☎</span>
            Позвонить
          </a>
        ) : (
          <button type="button" className="contact-action" disabled>Позвонить</button>
        )}
        {links.map((channel) => channel.href ? (
          <a
            key={channel.id}
            className="contact-action"
            href={channel.href}
            target="_blank"
            rel="noreferrer"
            title={`Открыть ${channel.label}`}
            onClick={(event) => {
              event.stopPropagation();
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
          <button key={channel.id} type="button" className="contact-action" disabled title="Проверьте номер телефона">
            {channel.label}
          </button>
        ))}
        <button
          type="button"
          className="contact-action contact-remind"
          disabled={!onReminder}
          onClick={(event) => {
            event.stopPropagation();
            onReminder?.();
          }}
        >
          Напомнить
        </button>
      </div>
      {channelNotice && <small className="contact-hint">{channelNotice}</small>}
    </div>
  );
}

function Orders({ db, allOrders, appointments, orderTab, setOrderTab, openForm, openReminder, changeStatus, remove, markDebtPaid, saving }) {
  const [searchText, setSearchText] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [sortOrder, setSortOrder] = useState("asc");

  const rows = useMemo(() => {
    let sourceRows;
    if (orderTab === "today") {
      sourceRows = appointments.filter((item) => sameDay(item.datetime));
    } else if (orderTab === "work") {
      sourceRows = appointments.filter((item) => isWork(item.status));
    } else if (orderTab === "done") {
      sourceRows = appointments.filter((item) => isDone(item.status));
    } else if (orderTab === "cancelled") {
      sourceRows = allOrders.filter((item) => ["Отменен", "Не пришел"].includes(item.status));
    } else {
      sourceRows = (db.debts || [])
        .filter((item) => !item.paid && item.voided !== true)
        .map((debt) => {
          const linkedOrder = allOrders.find((item) =>
            String(item.id) === String(debt.orderId || debt.clientId),
          ) || null;
          return {
            ...debt,
            car: linkedOrder?.car || "Клиент",
            phone: linkedOrder?.phone || "",
            service: linkedOrder?.service || "",
            datetime: linkedOrder?.datetime || "",
            linkedOrder,
          };
        });
    }

    const normalizedSearch = searchText.trim().toLocaleLowerCase("ru");
    const filteredRows = sourceRows.filter((item) => {
      const matchesSearch = !normalizedSearch || [
        item.car,
        item.phone,
        item.service,
        item.comment,
      ].some((value) => String(value || "").toLocaleLowerCase("ru").includes(normalizedSearch));
      const rowDate = orderTab === "debts" ? item.date : item.datetime || item.date;
      return matchesSearch && (!filterDate || localDateKey(rowDate) === filterDate);
    });

    const direction = sortOrder === "asc" ? 1 : -1;
    return filteredRows.sort((first, second) => {
      const firstDate = parseDate(orderTab === "debts" ? first.date : first.datetime)?.getTime() || 0;
      const secondDate = parseDate(orderTab === "debts" ? second.date : second.datetime)?.getTime() || 0;
      return (firstDate - secondDate) * direction;
    });
  }, [allOrders, appointments, db.debts, filterDate, orderTab, searchText, sortOrder]);
  const winbackRecipients = useMemo(
    () => buildWinbackRecipients(db.customers || [], allOrders),
    [allOrders, db.customers],
  );

  return (
    <>
      <div className="segments order-segments">
        {ORDER_TABS.map(([id, label]) => (
          <button key={id} type="button" className={orderTab === id ? "active" : ""} onClick={() => setOrderTab(id)}>{label}</button>
        ))}
      </div>
      <div className="order-filters">
        <label className="search">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            aria-label="Поиск заказов"
            placeholder="Автомобиль, телефон, услуга"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </label>
        <label className="order-filter-field">
          <span>Дата</span>
          <input type="date" aria-label="Фильтр заказов по дате" value={filterDate} onChange={(event) => setFilterDate(event.target.value)} />
        </label>
        <label className="order-filter-field">
          <span>Порядок</span>
          <select aria-label="Порядок сортировки" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}>
            <option value="asc">Сначала ранние</option>
            <option value="desc">Сначала поздние</option>
          </select>
        </label>
      </div>
      <div className="card-list">
        {rows.map((item) => {
          const reminderSource = item.linkedOrder || item;
          const appointmentDate = parseDate(reminderSource.datetime);
          const reminderKind = isDone(reminderSource.status) ||
            ["Отменен", "Не пришел"].includes(reminderSource.status) ||
            !appointmentDate ||
            appointmentDate.getTime() < Date.now()
            ? "winback"
            : "appointment";
          const matchingWinback = reminderKind === "winback"
            ? winbackRecipients.find((recipient) =>
                (reminderSource.customerId && String(recipient.customerId) === String(reminderSource.customerId)) ||
                (reminderSource.phone && normalizePhoneForMessaging(recipient.phone) === normalizePhoneForMessaging(reminderSource.phone)),
              )
            : null;
          const contactRecipient = reminderKind === "winback"
            ? matchingWinback || { ...reminderSource, name: reminderSource.customerName || "", lastVisit: "" }
            : { ...reminderSource, name: reminderSource.customerName || "" };
          const canOpenReminder = reminderKind === "appointment" || Boolean(matchingWinback);
          return (
            <article className="order-card" key={item.id}>
              <div
                className="card-main"
                onClick={() => orderTab === "debts"
                  ? item.linkedOrder && openForm(item.linkedOrder)
                  : openForm(item)}
              >
                <StatusDot status={item.status} />
                <div className="order-details">
                  <h3>{item.car || "Клиент"}</h3>
                  <p>
                    {item.service || item.comment || (orderTab === "debts" ? "Долг" : "Услуга не указана")}
                    {" · "}
                    {dateTimeText(item.datetime || item.date)}
                  </p>
                  <OrderPhone
                    db={db}
                    phone={item.phone}
                    car={item.car}
                    recipient={{ ...contactRecipient, reminderId: contactRecipient.id }}
                    kind={reminderKind}
                    onReminder={canOpenReminder
                      ? () => openReminder(reminderKind, {
                          ...contactRecipient,
                          reminderId: contactRecipient.id,
                          phone: item.phone || contactRecipient.phone,
                        })
                      : undefined}
                  />
                </div>
              </div>
              <div className="card-side">
                <strong>{money(orderTab === "debts" ? item.amount : item.servicePrice || 0)}</strong>
                {orderTab === "debts"
                  ? <button type="button" className="small-button" disabled={saving} onClick={() => markDebtPaid(item)}>{saving ? "Сохранение..." : "Оплачен"}</button>
                  : (
                      <>
                        <select className="status-select" disabled={saving} value={item.status || "В ожидании"} onChange={(event) => changeStatus(item, event.target.value)}>
                          {orderStatusOptions(item.status).map((status) => <option key={status}>{status}</option>)}
                        </select>
                        <button type="button" className="order-delete" disabled={saving} onClick={() => remove(item)}>Удалить</button>
                      </>
                    )}
              </div>
            </article>
          );
        })}
        {!rows.length && <Empty title="Нет записей" text="Измените фильтр или выберите другой раздел." />}
      </div>
    </>
  );
}

function Reminders({ db, saving, canManageTemplates, reminderRequest, upsert }) {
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

  const savedTemplates = (db.messageTemplates || []).filter((item) => item.module === "reminders");
  const savedById = new Map(savedTemplates.map((item) => [String(item.id), item]));
  const defaultIds = new Set(REMINDER_TEMPLATE_DEFAULTS.map((item) => item.id));
  const templates = [
    ...REMINDER_TEMPLATE_DEFAULTS.map((item) => savedById.get(item.id) || item),
    ...savedTemplates.filter((item) => !defaultIds.has(String(item.id))),
  ].filter((item) => item.archived !== true);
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
          !isDone(item.status) &&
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
          name: item.customerName || customer?.name || "",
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
  const selectedRecipient = visibleRecipients.find((item) => String(item.id) === selectedRecipientId) ||
    visibleRecipients.find((item) =>
      selectedRecipientPhone && normalizePhoneForMessaging(item.phone) === selectedRecipientPhone,
    ) ||
    visibleRecipients[0] ||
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

  const openEditTemplate = () => {
    if (!selectedTemplate) return;
    setEditingTemplate(selectedTemplate);
    setTemplateDraft({
      name: selectedTemplate.name || "",
      kind: selectedTemplate.kind || "appointment",
      language: selectedTemplate.language || "ru",
      body: selectedTemplate.body || selectedTemplate.message || "",
    });
    setTemplateEditorOpen(true);
  };

  const saveTemplate = async (event) => {
    event.preventDefault();
    const template = {
      ...editingTemplate,
      id: editingTemplate?.id || newId(),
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
      <section className="reminder-compose">
        <label>
          Шаблон сообщения
          <select
            value={selectedTemplate ? String(selectedTemplate.id) : ""}
            onChange={(event) => {
              setSelectedTemplateId(event.target.value);
              setSelectedRecipientId("");
              setSelectedRecipientPhone("");
              setRecipientSearch("");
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
            {visibleRecipients.map((recipient) => {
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
        {selectedTemplate && canManageTemplates && (
          <div className="reminder-template-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={openEditTemplate}>
              Изменить шаблон
            </button>
          </div>
        )}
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

function Customers({ db, query, setQuery, openForm, openReminder }) {
  const clients = db.clients || [];
  const customers = db.customers || [];
  const winbackRecipients = useMemo(
    () => buildWinbackRecipients(customers, clients),
    [clients, customers],
  );
  const [sort, setSort] = useState("recent");
  const [expanded, setExpanded] = useState("");
  const normalized = query.trim().toLowerCase();
  const legacyCustomers = clients
    .filter((item) => item.customerId && !customers.some((customer) => String(customer.id) === String(item.customerId)))
    .map((item) => ({ id: item.customerId, name: item.customerName || item.car || "", phone: item.phone || "", car: item.car || "", legacy: true }));
  const legacyWithoutId = clients
    .filter((item) => !item.customerId)
    .map((item) => ({ id: `legacy:${item.phone || item.id}`, name: item.car || "", phone: item.phone || "", car: item.car || "", legacy: true }));
  const allCustomers = [...customers, ...legacyCustomers, ...legacyWithoutId]
    .filter((customer, index, rows) => rows.findIndex((row) => String(row.id) === String(customer.id)) === index);
  const matching = allCustomers.filter((customer) =>
    !normalized || `${customer.name || ""} ${customer.phone || ""}`.toLowerCase().includes(normalized));
  const customerMetrics = (customer) => {
    const history = clients.filter((item) =>
      (customer.id && String(item.customerId || "") === String(customer.id)) ||
      (customer.phone &&
        normalizePhoneForMessaging(item.phone) === normalizePhoneForMessaging(customer.phone)) ||
      (customer.legacy && item.id === String(customer.id).replace("legacy:", "")),
    );
    const historyIds = new Set(history.map((item) => String(item.id)));
    const paidCents = (db.incomes || [])
      .filter((income) => {
        if (income.voided === true) return false;
        if (String(income.clientId) === String(customer.id)) return true;
        if (historyIds.has(String(income.clientId))) return true;
        if (customer.phone && String(income.clientPhone || "") === customer.phone) return true;
        if (income.orderId && historyIds.has(String(income.orderId))) return true;
        if (income.debtId) {
          const debt = (db.debts || []).find((row) => String(row.id) === String(income.debtId));
          return debt &&
            (String(debt.clientId) === String(customer.id) ||
              historyIds.has(String(debt.clientId)));
        }
        return false;
      })
      .reduce((sum, income) => sum + amountToCents(income.amount), 0);
    const debtCents = history.reduce((sum, visit) => {
      const visitPaid = (db.incomes || [])
        .filter((income) =>
          income.voided !== true &&
          (String(income.orderId || "") === String(visit.id) ||
            String(income.clientId || "") === String(visit.id)),
        )
        .reduce((total, income) => total + amountToCents(income.amount), 0);
      const quotedBalance = Math.max(0, amountToCents(visit.servicePrice) - visitPaid);
      const recordedBalance = (db.debts || [])
        .filter((debt) =>
          !debt.paid && debt.voided !== true &&
          String(debt.orderId || debt.clientId || "") === String(visit.id),
        )
        .reduce((total, debt) => total + amountToCents(debt.amount), 0);
      return sum + Math.max(quotedBalance, recordedBalance);
    }, 0);
    const linkedVisitIds = new Set(history.map((visit) => String(visit.id)));
    const customerDebt = (db.debts || [])
      .filter((debt) =>
        !debt.paid && debt.voided !== true &&
        String(debt.clientId || "") === String(customer.id) &&
        !linkedVisitIds.has(String(debt.orderId || debt.clientId || "")),
      )
      .reduce((sum, debt) => sum + amountToCents(debt.amount), 0);
    const lastVisit = history
      .map((item) => parseDate(item.datetime))
      .filter(Boolean)
      .sort((first, second) => second.getTime() - first.getTime())[0] || null;
    const vehicles = [...new Set([
      ...history.map((item) => item.car).filter(Boolean),
      ...((db.vehicles || []).filter((vehicle) =>
        String(vehicle.customerId) === String(customer.id),
      ).map((vehicle) => vehicle.makeModel || vehicle.name).filter(Boolean)),
    ])];
    return { history, paidCents, debtCents: debtCents + customerDebt, lastVisit, vehicles };
  };
  const visible = [...matching].sort((first, second) => {
    const firstMetrics = customerMetrics(first);
    const secondMetrics = customerMetrics(second);
    if (sort === "earned") return secondMetrics.paidCents - firstMetrics.paidCents;
    if (sort === "debt") return secondMetrics.debtCents - firstMetrics.debtCents;
    return (secondMetrics.lastVisit?.getTime() || 0) - (firstMetrics.lastVisit?.getTime() || 0);
  });

  return (
    <>
      <div className="customer-toolbar">
        <label className="search">
          <span className="search-icon">⌕</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по имени, телефону или авто" />
        </label>
        <select className="customer-sort" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Сортировка клиентов">
          <option value="recent">Недавние</option>
          <option value="earned">Больше заработано</option>
          <option value="debt">Должники</option>
        </select>
      </div>
      <div className="card-list customer-list">
        {visible.map((customer) => {
          const metrics = customerMetrics(customer);
          const { history, paidCents, debtCents, lastVisit, vehicles } = metrics;
          const lastVisitText = lastVisit
            ? lastVisit.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" })
            : "Нет визитов";
          const last = history
            .slice()
            .sort((first, second) =>
              (parseDate(second.datetime)?.getTime() || 0) - (parseDate(first.datetime)?.getTime() || 0),
            )[0];
          const hasCustomerRecord = customers.some((item) => String(item.id) === String(customer.id));
          const hasLinkedVisits = history.some((item) => String(item.customerId || "") === String(customer.id));
          const phoneKey = normalizePhoneForMessaging(customer.phone);
          const winbackId = hasCustomerRecord || hasLinkedVisits
            ? `customer:${customer.id}`
            : phoneKey
              ? `phone:${phoneKey}`
              : "";
          const winbackRecipient = winbackRecipients.find((item) => item.id === winbackId);
          const contactRecipient = winbackRecipient || {
            id: winbackId || String(customer.id),
            name: customer.name || "",
            car: last?.car || vehicles[0] || "",
            phone: customer.phone || last?.phone || "",
            lastVisit: "",
          };
          const contactPhone = customer.phone || contactRecipient.phone || last?.phone || "";
          return (
            <article className="customer-card" key={customer.id}>
              <button
                type="button"
                className="customer-open"
                aria-expanded={expanded === customer.id}
                onClick={() => setExpanded((current) => current === customer.id ? "" : customer.id)}
              >
                <div className="customer-main">
                  <div className="customer-avatar">{(customer.name || customer.phone || "К").slice(0, 1).toUpperCase()}</div>
                  <div>
                    <h3>{customer.name || history[0]?.car || "Клиент"}</h3>
                    {contactPhone
                      ? <span className="customer-phone">{contactPhone}</span>
                      : <span className="customer-phone">Телефон не указан</span>}
                    {vehicles.length > 0 && <p className="customer-cars">{vehicles.join(" · ")}</p>}
                  </div>
                </div>
                <div className="customer-meta">
                  <strong>{money(centsToAmount(paidCents))}</strong>
                  <small>{history.length} визитов · {lastVisitText}</small>
                  {debtCents > 0 && <strong className="debt">Долг {money(centsToAmount(debtCents))}</strong>}
                </div>
                <span className="customer-open-label">{expanded === customer.id ? "Скрыть карточку" : "Открыть карточку"}</span>
              </button>
              <OrderPhone
                db={db}
                phone={contactPhone}
                car={contactRecipient.car || vehicles[0] || last?.car || ""}
                recipient={{ ...contactRecipient, name: customer.name || "", phone: contactPhone }}
                kind="winback"
                onReminder={winbackRecipient
                  ? () => openReminder("winback", {
                      ...winbackRecipient,
                      reminderId: winbackRecipient.id,
                    })
                  : undefined}
              />
              {expanded === customer.id && (
                <div className="customer-details">
                  <div className="customer-history">
                    {history
                      .slice()
                      .sort((first, second) =>
                        (parseDate(second.datetime)?.getTime() || 0) - (parseDate(first.datetime)?.getTime() || 0),
                      )
                      .map((visit) => (
                        <button className="customer-visit" type="button" key={visit.id} onClick={() => openForm(visit)}>
                          <strong>{visit.car || "Автомобиль"}</strong>
                          <span>{parseDate(visit.datetime)?.toLocaleDateString("ru-RU") || "Дата не указана"} · {visit.service || "Услуга"}</span>
                          <small>{money(visit.servicePrice || 0)}</small>
                        </button>
                      ))}
                    {!history.length && <p>Визитов пока нет</p>}
                  </div>
                  <button className="repeat-button" type="button" onClick={() => openForm({
                    customerId: customer.id,
                    car: vehicles[0] || last?.car || "",
                    phone: contactPhone,
                    service: last?.service || "",
                    servicePrice: last?.servicePrice || "",
                    comment: last?.comment || "",
                  })}>Повторная запись</button>
                </div>
              )}
            </article>
          );
        })}
        {!visible.length && <Empty title="Клиентов нет" text="Измените запрос или добавьте запись." />}
      </div>
    </>
  );
}

function Stock({ db, upsert, remove, saving }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const rows = (db.warehouse || []).filter((item) => item.name?.toLowerCase().includes(query.toLowerCase()));
  const saveItem = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const saved = await upsert({
      ...editing,
      id: editing?.id || newId(),
      name: String(data.get("name")).trim(),
      qty: Number(data.get("qty") || 0),
      minQty: Number(data.get("minQty") || 0),
    }, editing);
    if (!saved) return;
    setOpen(false);
    setEditing(null);
  };
  const editItem = (item) => {
    setEditing(item);
    setOpen(true);
  };
  return (
    <>
      <div className="stock-toolbar">
        <label className="search">
          <span className="search-icon">⌕</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Расходник" />
        </label>
        <button className="icon-add" type="button" onClick={() => { setEditing(null); setOpen(true); }} aria-label="Добавить расходник">+</button>
      </div>
      <div className="card-list">
        {rows.map((item) => (
          <article className={`stock-card ${Number(item.qty || 0) <= Number(item.minQty || 0) ? "low-stock" : ""}`} key={item.id} onClick={() => editItem(item)}>
            <div><h3>{item.name}</h3><p>Минимум: {item.minQty || 0}</p></div>
            <div className="stepper">
              <button type="button" onClick={(event) => { event.stopPropagation(); upsert({ ...item, qty: Math.max(0, Number(item.qty || 0) - 1) }); }}>−</button>
              <strong>{item.qty || 0}</strong>
              <button type="button" onClick={(event) => { event.stopPropagation(); upsert({ ...item, qty: Number(item.qty || 0) + 1 }); }}>+</button>
            </div>
          </article>
        ))}
        {!rows.length && <Empty title="Склад пуст" text="Позиции расходников появятся здесь." />}
      </div>
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
          <form className="sheet" onSubmit={saveItem}>
            <div className="sheet-head"><h2>{editing ? "Редактировать расходник" : "Новый расходник"}</h2><button type="button" onClick={() => setOpen(false)}>Закрыть</button></div>
            <label>Название<input name="name" required placeholder="Например: Пена APC" defaultValue={editing?.name || ""} /></label>
            <div className="form-grid">
              <label>Количество<input name="qty" type="number" inputMode="numeric" min="0" step="1" defaultValue={editing?.qty ?? 0} required /></label>
              <label>Минимум<input name="minQty" type="number" inputMode="numeric" min="0" step="1" defaultValue={editing?.minQty ?? 2} required /></label>
            </div>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : editing ? "Сохранить расходник" : "Добавить расходник"}
            </button>
            {editing && (
              <button type="button" className="danger-button" disabled={saving} onClick={async () => {
                const removed = await remove(editing);
                if (removed) { setOpen(false); setEditing(null); }
              }}>Удалить расходник</button>
            )}
          </form>
        </div>
      )}
    </>
  );
}

function Finance({ db, upsert, remove, saving }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [period, setPeriod] = useState("all");
  const incomeRows = db.incomes || [];
  const expenseRows = db.expenses || [];
  const withdrawalRows = db.withdrawals || [];
  const periodFilter = (item) => {
    if (period === "all") return true;
    const date = parseDate(item.date || item.datetime);
    if (!date) return String(item.periodKey || "").startsWith(period);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    return key === period;
  };
  const incomes = incomeRows.filter((item) => item.voided !== true && periodFilter(item));
  const expenses = expenseRows.filter(periodFilter);
  const withdrawals = withdrawalRows.filter(periodFilter);
  const income = incomes.reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const expense = expenses.reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const withdrawal = withdrawals.reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const debt = (db.debts || [])
    .filter((item) => !item.paid && item.voided !== true)
    .reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const periodKeys = [...new Set([
    ...[...incomeRows, ...expenseRows, ...withdrawalRows].map((item) => {
      const date = parseDate(item.date || item.datetime);
      return date
        ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
        : String(item.periodKey || "");
    }).filter(Boolean),
  ])].sort((first, second) => second.localeCompare(first));
  const saveTransaction = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const collection = editing?.collection || String(data.get("collection"));
    if (!["expenses", "withdrawals"].includes(collection)) return;
    const amount = amountToCents(data.get("amount"));
    if (amount <= 0) return;
    const selectedDate = String(data.get("date") || "");
    const transactionDate = selectedDate
      ? new Date(`${selectedDate}T12:00:00`).toISOString()
      : new Date().toISOString();
    const item = {
      ...editing,
      id: editing?.id || newId(),
      amount: centsToAmount(amount),
      date: transactionDate,
      periodKey: selectedDate.slice(0, 7),
      category: String(data.get("category") || ""),
      comment: String(data.get("comment") || ""),
    };
    upsert(collection, item, editing).then((saved) => {
      if (!saved) return;
      setOpen(false);
      setEditing(null);
    });
  };
  const operations = [
    ...incomes.map((item) => ({ ...item, collection: "incomes", type: "Доход" })),
    ...expenses.map((item) => ({ ...item, collection: "expenses", type: "Расход" })),
    ...withdrawals.map((item) => ({ ...item, collection: "withdrawals", type: "Вывод" })),
  ].sort((first, second) =>
    (parseDate(second.date || second.datetime)?.getTime() || 0) -
      (parseDate(first.date || first.datetime)?.getTime() || 0),
  );
  const dateInputValue = (value) => {
    const date = parseDate(value);
    if (!date) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  return (
    <>
      <label className="finance-period">
        Период
        <select value={period} onChange={(event) => setPeriod(event.target.value)}>
          <option value="all">Все время</option>
          {periodKeys.map((key) => <option key={key} value={key}>{key}</option>)}
        </select>
      </label>
      <div className="metrics finance-metrics">
        <Metric label="Доходы" value={money(centsToAmount(income))} />
        <Metric label="Расходы" value={money(centsToAmount(expense))} />
        <Metric label="Долги" value={money(centsToAmount(debt))} />
      </div>
      <section className="profit-card">
        <span>Чистая прибыль</span>
        <strong>{money(centsToAmount(income - expense - withdrawal))}</strong>
        <small>Доходы − расходы − выводы ({money(centsToAmount(withdrawal))})</small>
      </section>
      <div className="finance-actions">
        <button className="primary-button" type="button" onClick={() => { setEditing({ collection: "expenses" }); setOpen(true); }}>+ Расход</button>
        <button className="secondary-button" type="button" onClick={() => { setEditing({ collection: "withdrawals" }); setOpen(true); }}>+ Вывод</button>
      </div>
      <section className="operation-list">
        {operations.map((item) => (
          <article key={item.id}>
            <div>
              <strong>{item.type}</strong>
              <small>{parseDate(item.date || item.datetime)?.toLocaleDateString("ru-RU") || "Дата не указана"}{item.category ? ` · ${item.category}` : ""}</small>
              {item.comment && <small>{item.comment}</small>}
            </div>
            <strong className={item.collection === "incomes" ? "operation-income" : ""}>
              {item.collection === "incomes" ? "+" : "−"}{money(item.amount)}
            </strong>
            {item.collection !== "incomes" && (
              <div className="operation-actions">
                <button type="button" onClick={() => { setEditing({ ...item }); setOpen(true); }}>Изменить</button>
                <button type="button" className="order-delete" onClick={() => remove(item.collection, item)}>Удалить</button>
              </div>
            )}
          </article>
        ))}
        {!operations.length && <Empty title="Нет операций" text="Оплаты, расходы и выводы появятся здесь." />}
      </section>
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
          <form className="sheet" onSubmit={saveTransaction}>
            <div className="sheet-head">
              <h2>{editing?.id ? "Редактировать операцию" : editing?.collection === "withdrawals" ? "Новый вывод" : "Новый расход"}</h2>
              <button type="button" onClick={() => { setOpen(false); setEditing(null); }}>Закрыть</button>
            </div>
            {!editing?.id && (
              <label>Тип<select name="collection" defaultValue={editing?.collection || "expenses"}>
                <option value="expenses">Расход</option>
                <option value="withdrawals">Вывод средств</option>
              </select></label>
            )}
            <label>Дата<input name="date" type="date" defaultValue={dateInputValue(editing?.date) || dateInputValue(new Date())} required /></label>
            <label>Сумма<input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" defaultValue={editing?.amount ?? ""} required /></label>
            <label>Категория<input name="category" defaultValue={editing?.category || ""} /></label>
            <label>Комментарий<textarea name="comment" rows="3" defaultValue={editing?.comment || ""} /></label>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : editing?.id ? "Сохранить изменения" : "Сохранить"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}

function VideoDescriptions({ items, saving, canManage, author, upsert }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [copyNotice, setCopyNotice] = useState("");
  const visibleItems = items.filter((item) => item.archived !== true);

  const saveVideo = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = String(data.get("title") || "").trim();
    const caption = String(data.get("caption") || "").trim();
    if (!title || !caption) return;
    const hashtags = String(data.get("hashtags") || "")
      .split(/[\s,]+/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => tag.startsWith("#") ? tag : `#${tag}`)
      .join(" ");
    const video = {
      ...editing,
      id: editing?.id || newId(),
      title,
      caption,
      hashtags,
      updatedAt: new Date().toISOString(),
      author,
    };
    const saved = await upsert(video, editing);
    if (!saved) return;
    setOpen(false);
    setEditing(null);
  };

  const copyVideo = async (video) => {
    try {
      await copyText([video.caption, video.hashtags].filter(Boolean).join("\n\n"));
      setCopyNotice("Скопировано");
    } catch (error) {
      setCopyNotice(error.message || "Не удалось скопировать");
    }
    window.setTimeout(() => setCopyNotice(""), 1800);
  };

  const hideVideo = async (video) => {
    const saved = await upsert({ ...video, archived: true }, video);
    if (saved) setEditing(null);
  };

  return (
    <>
      <section className="section-head video-category-head">
        <div>
          <p className="eyebrow">Тексты и хештеги</p>
          <h2>Описания для видео</h2>
        </div>
        <span className="video-library-count">{visibleItems.length}</span>
        {canManage && (
          <button type="button" className="text-button" disabled={saving} onClick={() => {
            setEditing(null);
            setOpen(true);
          }}>+ Описание</button>
        )}
      </section>
      <section className="video-description-list">
        {visibleItems.map((video) => (
          <article className="video-description-card" key={video.id}>
            <div className="video-description-copy">
              <strong>{video.title || "Описание"}</strong>
              <p>{video.caption || ""}</p>
              {video.hashtags && <small>{video.hashtags}</small>}
              <small className="video-description-date">
                {video.updatedAt ? dateTimeText(video.updatedAt) : "Сохранённое описание"}
              </small>
            </div>
            <div className="video-description-actions">
              <button type="button" className="secondary-button" onClick={() => copyVideo(video)}>
                {copyNotice || "Копировать"}
              </button>
              {canManage && (
                <>
                  <button type="button" onClick={() => { setEditing(video); setOpen(true); }}>Изменить</button>
                  <button type="button" className="order-delete" disabled={saving} onClick={() => hideVideo(video)}>Скрыть</button>
                </>
              )}
            </div>
          </article>
        ))}
        {!visibleItems.length && (
          <Empty
            title="Описаний пока нет"
            text={canManage ? "Добавьте текст и хештеги для публикаций студии." : "Сохранённые описания появятся здесь."}
          />
        )}
      </section>
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !saving && setOpen(false)}>
          <form className="sheet" onSubmit={saveVideo}>
            <div className="sheet-head">
              <h2>{editing ? "Редактировать описание" : "Новое описание"}</h2>
              <button type="button" disabled={saving} onClick={() => setOpen(false)}>Закрыть</button>
            </div>
            <label>Название<input name="title" required defaultValue={editing?.title || ""} placeholder="Результат полировки" /></label>
            <label>Описание<textarea name="caption" rows="5" required defaultValue={editing?.caption || ""} placeholder="Текст для публикации..." /></label>
            <label>Хештеги<input name="hashtags" defaultValue={editing?.hashtags || ""} placeholder="#angeldetailing #detailing" /></label>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : editing ? "Сохранить изменения" : "Сохранить описание"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}

function OrderForm({ db, item, saving, onClose, onSave, onAddService }) {
  const ledgerPaid = item?.id
    ? (db.incomes || [])
      .filter((income) =>
        String(income.orderId || income.clientId || "") === String(item.id) && income.voided !== true,
      )
      .reduce((sum, income) => sum + amountToCents(income.amount), 0)
    : amountToCents(item?.paidAmount);
  const initialStatus = item?.id
    ? ledgerPaid >= amountToCents(item.servicePrice) && ledgerPaid > 0
      ? "paid"
      : ledgerPaid > 0
        ? "partial"
        : "not_paid"
    : item?.paymentStatus || "not_paid";
  const [statusPayment, setStatusPayment] = useState(initialStatus);
  const [paidAmount, setPaidAmount] = useState(
    item?.id ? centsToAmount(ledgerPaid) : item?.paidAmount || "",
  );
  const [serviceOpen, setServiceOpen] = useState(false);
  const [editingService, setEditingService] = useState(null);
  const [serviceDraft, setServiceDraft] = useState({ name: "", price: "", duration: 60 });
  const [services, setServices] = useState(db.services || []);
  const [stockDraft, setStockDraft] = useState(item?.stockUsage || []);
  const initial = item?.presetCustomer ? {
    car: item.presetCustomer?.car || "",
    phone: item.presetCustomer?.phone || "",
  } : item || {};
  const submit = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const now = new Date();
    const totalCents = amountToCents(data.get("amount"));
    const explicitPaidCents = statusPayment === "paid"
      ? item?.id ? Math.max(totalCents, ledgerPaid) : totalCents
      : statusPayment === "partial"
        ? amountToCents(paidAmount)
        : 0;
    if (explicitPaidCents > totalCents && explicitPaidCents !== ledgerPaid) {
      window.alert("Оплаченная сумма не может быть больше стоимости заказа.");
      return;
    }
    const value = {
      ...initial,
      id: initial.id || newId(),
      car: String(data.get("car")).trim(),
      phone: String(data.get("phone")).trim(),
      service: String(data.get("service")).trim(),
      datetime: String(data.get("datetime")),
      servicePrice: centsToAmount(amountToCents(data.get("amount"))),
      paymentStatus: statusPayment,
      paidAmount: centsToAmount(explicitPaidCents),
      status: String(data.get("status")),
      comment: String(data.get("comment")).trim(),
      stockUsage: stockDraft,
      windowId: initial.windowId || "",
      customerId: initial.customerId || "",
      vehicleId: initial.vehicleId || "",
      author: initial.author || "",
      createdAt: initial.createdAt || now.toISOString(),
    };
    onSave(value);
  };
  const selectService = (event) => {
    const service = services.find((row) => row.name === event.target.value);
    if (!service) return;
    const amount = event.currentTarget.form.elements.amount;
    amount.value = String(service.price || "");
  };
  const addService = async () => {
    const name = serviceDraft.name.trim();
    if (
      !name ||
      serviceDraft.price === "" ||
      !Number.isFinite(Number(serviceDraft.price)) ||
      Number(serviceDraft.price) < 0
    ) {
      window.alert("Укажите название услуги и корректную цену.");
      return;
    }
    const service = {
      ...editingService,
      id: editingService?.id || newId(),
      name,
      price: centsToAmount(amountToCents(serviceDraft.price)),
      duration: Number(serviceDraft.duration || 60),
    };
    const saved = await onAddService?.(service, editingService);
    if (saved === false) return;
    setServices((current) => [
      ...current.filter((row) => row.id !== service.id),
      service,
    ]);
    setEditingService(null);
    setServiceDraft({ name: "", price: "", duration: 60 });
  };
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <form className="sheet order-form" onSubmit={submit}>
        <div className="sheet-head">
          <div><p className="eyebrow">{initial.id ? "Редактирование" : "Новая запись"}</p><h2>Заказ / запись</h2></div>
          <button type="button" disabled={saving} onClick={onClose}>Закрыть</button>
        </div>
        <div className="form-grid">
          <label>Автомобиль<input name="car" defaultValue={initial.car || ""} placeholder="BMW M5" required /></label>
          <label>Телефон<input name="phone" type="tel" defaultValue={initial.phone || ""} placeholder="+373" /></label>
          <label>
            Услуга
            <select name="service" defaultValue={initial.service || ""} onChange={selectService}>
              <option value="">Выберите услугу</option>
              {services.filter((service) => service.archived !== true).map((service) => <option key={service.id} value={service.name}>{service.name}</option>)}
            </select>
          </label>
          <label>Дата и время<input name="datetime" type="datetime-local" defaultValue={localDateTimeValue(initial.datetime || new Date())} required /></label>
          <label>Сумма<input name="amount" type="number" inputMode="decimal" min="0" step="0.01" defaultValue={initial.servicePrice || ""} /></label>
          <label>
            Статус заказа
            <select name="status" defaultValue={initial.status || "В ожидании"}>
              {orderStatusOptions(initial.status).map((status) => <option key={status}>{status}</option>)}
            </select>
          </label>
        </div>
        <button className="secondary-button" type="button" onClick={() => { setEditingService(null); setServiceDraft({ name: "", price: "", duration: 60 }); setServiceOpen((current) => !current); }}>
          {serviceOpen ? "Скрыть управление услугами" : "Управление услугами"}
        </button>
        {serviceOpen && (
          <div className="inline-form">
            <div className="service-manager-list">
              {services.filter((service) => service.archived !== true).map((service) => (
                <article key={service.id}>
                  <span>{service.name} · {money(service.price || 0)}</span>
                  <button type="button" onClick={() => {
                    setEditingService(service);
                    setServiceDraft({ name: service.name, price: String(service.price || ""), duration: service.duration || 60 });
                  }}>Изменить</button>
                  <button type="button" disabled={saving} onClick={async () => {
                    const archived = { ...service, archived: true };
                    const saved = await onAddService?.(archived, service);
                    if (saved !== false) {
                      setServices((current) => current.map((row) => row.id === service.id ? archived : row));
                    }
                  }}>Скрыть</button>
                </article>
              ))}
            </div>
            <div className="service-add-fields">
              <label>Название<input value={serviceDraft.name} onChange={(event) => setServiceDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Полировка кузова" /></label>
              <div className="form-grid">
                <label>Цена, MDL<input value={serviceDraft.price} onChange={(event) => setServiceDraft((current) => ({ ...current, price: event.target.value }))} type="number" inputMode="decimal" min="0" step="0.01" /></label>
                <label>Длительность, мин<input value={serviceDraft.duration} onChange={(event) => setServiceDraft((current) => ({ ...current, duration: event.target.value }))} type="number" inputMode="numeric" min="1" step="1" /></label>
              </div>
            </div>
            <div className="inline-actions">
              <button type="button" onClick={() => { setServiceOpen(false); setEditingService(null); }}>Закрыть</button>
              <button type="button" disabled={saving} onClick={addService}>{saving ? "Сохранение..." : editingService ? "Сохранить услугу" : "Добавить услугу"}</button>
            </div>
          </div>
        )}
        <fieldset className="payment-picker">
          <legend>Оплата</legend>
          <button type="button" className={statusPayment === "paid" ? "active" : ""} onClick={() => setStatusPayment("paid")}>Оплачено</button>
          <button type="button" className={statusPayment === "partial" ? "active" : ""} onClick={() => setStatusPayment("partial")}>Частично</button>
          <button type="button" className={statusPayment === "not_paid" ? "active" : ""} onClick={() => setStatusPayment("not_paid")}>Не оплачено</button>
        </fieldset>
        {statusPayment === "partial" && (
          <label>Оплачено сейчас<input type="number" inputMode="decimal" min="0" step="0.01" value={paidAmount} onChange={(event) => setPaidAmount(event.target.value)} placeholder="Сумма предоплаты" /></label>
        )}
        {(db.warehouse || []).length > 0 && (
          <fieldset className="stock-usage">
            <legend>Списать расходники</legend>
            {(db.warehouse || []).map((stock) => {
              const usage = stockDraft.find((row) => row.id === stock.id)?.qty || 0;
              return (
                <div className="stock-usage-row" key={stock.id}>
                  <div><strong>{stock.name}</strong><small>Остаток: {stock.qty || 0}</small></div>
                  <div className="mini-stepper">
                    <button type="button" onClick={() => setStockDraft((current) => {
                      const next = Math.max(0, usage - 1);
                      return next
                        ? [...current.filter((row) => row.id !== stock.id), { id: stock.id, name: stock.name, qty: next }]
                        : current.filter((row) => row.id !== stock.id);
                    })}>−</button>
                    <strong>{usage}</strong>
                    <button type="button" onClick={() => setStockDraft((current) => {
                      const next = Math.min(Number(stock.qty || 0), usage + 1);
                      return [...current.filter((row) => row.id !== stock.id), { id: stock.id, name: stock.name, qty: next }];
                    })}>+</button>
                  </div>
                </div>
              );
            })}
          </fieldset>
        )}
        <label>Комментарий<textarea name="comment" rows="3" defaultValue={initial.comment || ""} placeholder="Особенности работы" /></label>
        <button className="primary-button sticky-save" type="submit" disabled={saving}>{saving ? "Сохранение" : "Сохранить"}</button>
      </form>
    </div>
  );
}

function Empty({ title, text }) {
  return <section className="empty-state"><strong>{title}</strong><p>{text}</p></section>;
}
