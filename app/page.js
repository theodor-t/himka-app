"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import AuditLog from "./components/audit-log";
import Finance from "./components/finance";
import { Empty, PaginationControls } from "./components/record-ui";
import Services from "./components/services";
import Stock from "./components/stock";
import VideoDescriptions from "./components/video-descriptions";
import { usePagination } from "./hooks/use-pagination";
import { apiDelete, apiGet, apiPost } from "./lib/api-client.mjs";
import { amountToCents, centsToAmount, dateTimeText, localDateTimeValue, money, parseDate } from "./lib/format.mjs";
import { buildDeleteOrderOperations, buildOrderOperations } from "./lib/order-operations.mjs";
import { buildCustomerProfileOperations } from "./lib/customer-operations.mjs";
import { matchesOrderDate } from "./lib/order-filters.mjs";
import { getOrderPrice } from "./lib/finance-report.mjs";
import { recordList } from "./lib/records.mjs";
import { buildFinanceResetOperations } from "./lib/finance-reset.mjs";
import { roleCanWriteCollection } from "./lib/access-control.mjs";
import {
  buildWinbackRecipients,
  findLastVisit,
  findNextAppointment,
  getReminderTemplates,
  normalizePhoneForMessaging,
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
  ["services", "Услуги"],
  ["reminders", "Напоминания"],
  ["stock", "Склад"],
  ["videos", "Видео"],
  ["logs", "Журнал"],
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
  const [pendingDebtPayment, setPendingDebtPayment] = useState(null);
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
      return true;
    } catch (error) {
      if (error.status === 401) {
        setDb(null);
        setAuth({ checked: true, user: null, role: null });
        setNotice("");
        return false;
      }
      setSyncStatus("error");
      setNotice(error.message);
      return false;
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

  const saveCustomerProfile = async (sourceCustomer, name, phone) => {
    const persistedCustomer = (db.customers || []).find((customer) =>
      String(customer.id) === String(sourceCustomer.id),
    );
    const customerId = persistedCustomer
      ? String(persistedCustomer.id)
      : sourceCustomer.legacy
        ? String(sourceCustomer.id).startsWith("legacy:")
          ? newId()
          : String(sourceCustomer.id)
        : String(sourceCustomer.id || newId());
    let operations = [];
    setSaving(true);
    setBusyLabel("Сохраняю карточку клиента...");
    setSyncStatus("saving");
    setNotice("");
    try {
      operations = buildCustomerProfileOperations({
        customerId,
        sourceCustomer,
        name,
        phone,
        database: db,
      });
      if (!operations.length) return customerId;
      await apiPost("/api/db", { operations });
      await load(true);
      return customerId;
    } catch (error) {
      setSyncStatus("error");
      if (error.conflict) setConflict({ mode: "batch", operations });
      setNotice(error.conflict
        ? "Конфликт: карточку клиента уже изменил другой сотрудник."
        : error.message);
      await load(true);
      return false;
    } finally {
      setSaving(false);
      setBusyLabel("");
      setSyncStatus((current) => current === "saving" ? "online" : current);
    }
  };

  const remove = async (collection, item) => {
    const confirmation = collection === "clients"
      ? "Удалить заказ окончательно? Связанные оплаты и долги будут аннулированы. Для сохранения истории используйте статус отмены."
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

  const resetFinance = async () => {
    if (auth.role !== "admin") {
      setNotice("Сброс финансов доступен только администратору.");
      return;
    }
    if (!window.confirm(
      "Начать финансовый учёт с нуля?\n\n" +
      "Оплаты, расходы, снятия и долги будут удалены. " +
      "Клиенты и история заказов останутся, оплаченные суммы станут 0. " +
      "Старые заказы не будут влиять на новые финансовые показатели.",
    )) return;
    if (window.prompt('Для подтверждения введи: СБРОСИТЬ') !== "СБРОСИТЬ") return;

    let operations;
    try {
      operations = buildFinanceResetOperations(db);
      if (!operations.length) {
        setNotice("Финансовый учёт уже начинается с нуля.");
        return;
      }
      setSaving(true);
      setBusyLabel("Обнуляю финансовый учёт...");
      setSyncStatus("saving");
      setNotice("");
      await apiPost("/api/db", { operations });
      if (await load(true) === false) return;
      setNotice("Готово: клиенты и история заказов сохранены, финансовые показатели обнулены.");
    } catch (error) {
      setSyncStatus("error");
      setNotice(`Не удалось сбросить финансовый учёт: ${error.message}`);
      await load(true);
    } finally {
      setSaving(false);
      setBusyLabel("");
      setSyncStatus((current) => current === "saving" ? "online" : current);
    }
  };

  const markDebtPaid = (debt) => {
    setPendingDebtPayment(debt);
  };

  const confirmDebtPayment = async () => {
    const debt = pendingDebtPayment;
    if (!debt) return;
    setSaving(true);
    setBusyLabel("Регистрирую оплату...");
    setSyncStatus("saving");
    let operations = [];
    try {
      const receivedAt = new Date().toISOString();
      const income = {
        id: newId(),
        debtId: debt.id,
        clientId: debt.clientId,
        orderId: debt.orderId || "",
        amount: debt.amount,
        paymentMethod: "cash",
        date: receivedAt,
        createdAt: receivedAt,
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
      setPendingDebtPayment(null);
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
    const phoneKey = normalizePhoneForMessaging(recipient.phone);
    const relatedVisits = recordList(db.clients).filter((visit) =>
      (recipient.customerId && String(visit.customerId || "") === String(recipient.customerId)) ||
      (phoneKey && normalizePhoneForMessaging(visit.phone) === phoneKey),
    );
    const matchingWinback = buildWinbackRecipients(db.customers || [], db.clients || []).find((item) =>
      (recipient.customerId && String(item.customerId || "") === String(recipient.customerId)) ||
      (phoneKey && normalizePhoneForMessaging(item.phone) === phoneKey),
    );
    setReminderRequest({
      templateId: kind === "winback" ? "default-winback-ru" : "default-appointment-ru",
      kind,
      recipientId: String(recipient.reminderId || recipient.id || ""),
      phone: recipient.phone || "",
      recipient: {
        ...recipient,
        lastVisit: recipient.lastVisit ||
          matchingWinback?.lastVisit ||
          findLastVisit(relatedVisits)?.datetime ||
          "",
      },
    });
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
          <Image
            className="auth-logo"
            src="/angel-logo.webp"
            alt="ANGEL DETAILING"
            width={176}
            height={150}
            priority
          />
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
  if (!db) {
    if (syncStatus !== "error") return <main className="loading-screen"><AppLoader /></main>;
    return (
      <main className="loading-screen">
        <section className="initial-load-error" role="alert">
          <strong>Не удалось загрузить данные</strong>
          <p>{notice || "Проверьте подключение и попробуйте ещё раз."}</p>
          <button className="primary-button" type="button" onClick={() => load()}>
            Повторить
          </button>
        </section>
      </main>
    );
  }

  const customersById = new Map((db.customers || []).map((customer) => [String(customer.id), customer]));
  const customersByPhone = new Map((db.customers || [])
    .map((customer) => [normalizePhoneForMessaging(customer.phone), customer])
    .filter(([phone]) => phone));
  const allOrders = (db.clients || []).map((item) => {
    const customer = customersById.get(String(item.customerId)) ||
      customersByPhone.get(normalizePhoneForMessaging(item.phone));
    return {
      ...item,
      customerName: customer?.name || item.customerName || "",
      phone: item.phone || customer?.phone || "",
    };
  });
  const appointments = allOrders.filter((item) => !["Отменен", "Не пришел"].includes(item.status));
  const visibleMoreTabs = auth.role === "technician"
    ? MORE_TABS.filter(([id]) => id !== "logs")
    : MORE_TABS;
  const moreActive = visibleMoreTabs.some(([id]) => id === tab);

  return (
    <main className="app-shell">
      <header className="top-header">
        <div className="header-brand">
          <Image
            className="header-logo"
            src="/angel-app-icon-192.png"
            alt=""
            width={48}
            height={48}
            priority
          />
          <div>
            <p className="eyebrow">Angel Detailing</p>
            <h1>{TABS.find(([id]) => id === tab)?.[1]}</h1>
          </div>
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
            <VehicleLoader compact />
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
        {pendingDebtPayment && (
          <DebtPaymentDialog
            debt={pendingDebtPayment}
            saving={saving}
            onClose={() => setPendingDebtPayment(null)}
            onConfirm={confirmDebtPayment}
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
            saveProfile={saveCustomerProfile}
            saving={saving}
          />
        )}
        {tab === "stock" && (
          <Stock
            db={db}
            saving={saving}
            upsert={(item, expected) => upsert("warehouse", item, expected)}
            remove={(item) => remove("warehouse", item)}
            createId={newId}
          />
        )}
        {tab === "services" && (
          <Services
            db={db}
            saving={saving}
            canManage={roleCanWriteCollection(auth.role, "services")}
            upsert={(item, expected) => upsert("services", item, expected)}
            createId={newId}
          />
        )}
        {tab === "finance" && (
          <Finance
            db={db}
            saving={saving}
            canReset={auth.role === "admin"}
            onReset={resetFinance}
            upsert={(collection, item, expected) => upsert(collection, item, expected)}
            remove={remove}
            openOrder={(item) => { setEditing(item); setFormOpen(true); }}
            createId={newId}
            isDoneStatus={isDone}
            MetricComponent={Metric}
          />
        )}
        {tab === "logs" && auth.role !== "technician" && (
          <AuditLog
            items={db.logs || []}
            employeeProfiles={db.employeeProfiles || []}
          />
        )}
        {tab === "videos" && (
          <VideoDescriptions
            items={db.videoDescriptions || []}
            saving={saving}
            canManage={roleCanWriteCollection(auth.role, "videoDescriptions")}
            author={auth.user}
            upsert={(item, expected) => upsert("videoDescriptions", item, expected)}
            createId={newId}
            copyText={copyText}
          />
        )}
      </section>

      {reminderRequest && (
        <ReminderComposer
          request={reminderRequest}
          db={db}
          onClose={() => setReminderRequest(null)}
          onOpenAllTemplates={() => {
            setReminderRequest(null);
            setTab("reminders");
            setMoreOpen(false);
          }}
        />
      )}

      {tab !== "finance" && tab !== "stock" && tab !== "services" && tab !== "videos" && tab !== "reminders" && tab !== "logs" && (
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
              {visibleMoreTabs.map(([id, label]) => (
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
          key={editing?.id || "new"}
          db={db}
          item={editing}
          saving={saving}
          onClose={() => setFormOpen(false)}
          onSave={(item) => saveOrder(item)}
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
  const activeWindows = (db.windows || []).filter((item) => {
    const date = parseDate(item.datetime);
    return date && date.getTime() >= Date.now();
  }).sort((first, second) =>
    (parseDate(first.datetime)?.getTime() || 0) - (parseDate(second.datetime)?.getTime() || 0),
  );
  const windowPagination = usePagination(activeWindows);
  const todayPagination = usePagination(today);
  const createWindow = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const datetime = String(data.get("datetime"));
    if (!datetime) return;
    const saved = await upsert({ id: newId(), datetime, comment: String(data.get("comment") || "") });
    if (saved) setWindowOpen(false);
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
            <button type="button" className="text-button" onClick={() => setWindowOpen(true)} disabled={saving}>+ Окно</button>
          </div>
        </div>
        <div className="window-list">
          {windowPagination.items.map((item) => {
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
        <PaginationControls pagination={windowPagination} />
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
        {todayPagination.items.map((item) => (
          <article className="order-card" key={item.id} onClick={() => openForm(item)}>
            <div className="card-main">
              <StatusDot status={item.status} />
              <div className="order-details">
                <h3>{item.car || "Автомобиль"}</h3>
                <p>{item.service || "Услуга не указана"} · {parseDate(item.datetime)?.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) || "—"}</p>
                <OrderPhone
                  phone={item.phone}
                  car={item.car}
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
        {!today.length && <Empty title="Свободный день" text="На сегодня записей нет. Нажмите «+ Запись» или откройте разделы заказов, чтобы посмотреть другие даты." />}
      </div>
      <PaginationControls pagination={todayPagination} />
    </>
  );
}

function AppLoader() {
  return (
    <div className="app-loader" role="status" aria-label="Загрузка ANGEL DETAILING">
      <VehicleLoader />
      <strong>ANGEL DETAILING</strong>
      <span>Загружаем приложение...</span>
    </div>
  );
}

function VehicleLoader({ compact = false }) {
  return (
    <svg
      className={`vehicle-loader${compact ? " compact" : ""}`}
      viewBox="0 0 500 188"
      aria-hidden="true"
    >
      <path d="M9 185H491" className="vehicle-loader-road" />
      <ellipse cx="250" cy="181" rx="208" ry="5" className="vehicle-loader-shadow" />
      <g className="vehicle-loader-car">
        <image href="/x5-loader-outline.png" width="500" height="188" />
        <g transform="translate(106 144)">
          <circle r="35" className="vehicle-loader-tire" />
          <g className="vehicle-loader-wheel-spin">
            <circle r="28" className="vehicle-loader-rim" />
            <path d="M0-22v44M-22 0h44M-15.5-15.5 15.5 15.5M15.5-15.5-15.5 15.5" className="vehicle-loader-spokes" />
            <circle r="3" className="vehicle-loader-hub" />
          </g>
        </g>
        <g transform="translate(402 143)">
          <circle r="35" className="vehicle-loader-tire" />
          <g className="vehicle-loader-wheel-spin">
            <circle r="28" className="vehicle-loader-rim" />
            <path d="M0-22v44M-22 0h44M-15.5-15.5 15.5 15.5M15.5-15.5-15.5 15.5" className="vehicle-loader-spokes" />
            <circle r="3" className="vehicle-loader-hub" />
          </g>
        </g>
      </g>
    </svg>
  );
}

function Metric({ label, value, description }) {
  return (
    <article className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
      {description && <small>{description}</small>}
    </article>
  );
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
    services: (
      <>
        <path d="M4 6h16M4 12h16M4 18h16" />
        <circle cx="8" cy="6" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="15" cy="12" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="10" cy="18" r="1.5" fill="currentColor" stroke="none" />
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
    logs: (
      <>
        <path d="M4 6h16M4 12h16M4 18h10" />
        <circle cx="18" cy="18" r="3" />
        <path d="M18 16.5v1.7l1.1.7" />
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

function OrderPhone({ phone, car = "", showPhone = true, onReminder }) {
  const digits = normalizePhoneForMessaging(phone);
  return (
    <div className="order-contact">
      {showPhone && <span className="contact-phone">{phone || "Телефон не указан"}</span>}
      <div className="contact-actions">
        {digits ? (
          <a
            className="contact-action"
            href={`tel:+${digits}`}
            aria-label={`Позвонить клиенту ${car} ${phone}`}
            onClick={(event) => event.stopPropagation()}
          >
            <span aria-hidden="true">☎</span>
            Позвонить
          </a>
        ) : (
          <button type="button" className="contact-action" disabled>Позвонить</button>
        )}
        <button
          type="button"
          className="contact-action contact-remind"
          disabled={!onReminder || !digits}
          onClick={(event) => {
            event.stopPropagation();
            onReminder?.();
          }}
        >
          Напомнить
        </button>
      </div>
    </div>
  );
}

function MessageChannelIcon({ id }) {
  const paths = {
    sms: (
      <>
        <path d="M4 5.5h16v11H9l-5 3v-14Z" />
        <path d="M8 10h8M8 13h5" />
      </>
    ),
    whatsapp: (
      <>
        <path d="M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4.1A8 8 0 1 1 20 11.5Z" />
        <path d="M9 8.5c.4 2.5 2 4.1 4.5 4.7l1-1.2 2 .9c-.3 1.7-1.5 2.5-3.2 2.1-3.4-.8-5.6-3-6.2-6.1-.2-1.2.6-2.3 1.8-2.5L9 8.5Z" />
      </>
    ),
    viber: (
      <>
        <path d="M7 4.5c-2 0-3 1.4-3 3.2 0 5.4 4.9 10.3 10.3 10.3 1.8 0 3.2-1 3.2-3l-3-1.4-1.6 1.8c-2.2-.8-4-2.6-4.8-4.8l1.8-1.6L8.5 6 7 4.5Z" />
        <path d="M13 5a6 6 0 0 1 5.5 5.5M13 8a3 3 0 0 1 2.5 2.5" />
      </>
    ),
    telegram: <path d="m3 11 17-7-5.5 17-3.2-6.2L3 11Zm8.3 3.8L20 4" />,
  };
  return (
    <svg className="message-channel-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[id] || paths.sms}
    </svg>
  );
}

function ReminderComposer({ request, db, onClose, onOpenAllTemplates }) {
  const [selectedTemplateId, setSelectedTemplateId] = useState(request.templateId);
  const [discount, setDiscount] = useState("10%");
  const [channelNotice, setChannelNotice] = useState("");

  useEffect(() => {
    setSelectedTemplateId(request.templateId);
    setDiscount("10%");
    setChannelNotice("");
  }, [request]);

  const templates = getReminderTemplates(db.messageTemplates);
  const recipient = {
    ...request.recipient,
    phone: request.phone || request.recipient?.phone || "",
  };
  const hasAppointmentDate = Boolean(parseDate(recipient.datetime));
  const hasLastVisitDate = Boolean(parseDate(recipient.lastVisit));
  const templateAvailable = (template) => template.kind === "appointment"
    ? hasAppointmentDate
    : hasLastVisitDate;
  const availableTemplates = templates.filter(templateAvailable);
  const selectedTemplate = availableTemplates.find((item) => String(item.id) === selectedTemplateId) ||
    availableTemplates.find((item) => String(item.id) === request.templateId) ||
    availableTemplates[0] ||
    null;
  const message = selectedTemplate
    ? renderReminderTemplate(
        selectedTemplate.body || selectedTemplate.message || "",
        { ...recipient, discount },
        selectedTemplate.language || "ru",
      )
    : "";
  const channelOrder = ["sms", "telegram", "whatsapp", "viber"];
  const channels = reminderChannelLinks(recipient.phone, message)
    .sort((first, second) => channelOrder.indexOf(first.id) - channelOrder.indexOf(second.id));

  return (
    <div
      className="modal-backdrop reminder-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section className="sheet reminder-compose-sheet" role="dialog" aria-modal="true" aria-labelledby="reminder-compose-title">
        <div className="sheet-head">
          <div>
            <p className="eyebrow">Сообщение клиенту</p>
            <h2 id="reminder-compose-title">Напомнить</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Закрыть окно">Закрыть</button>
        </div>
        <p className="reminder-recipient">
          <strong>{recipient.name || recipient.customerName || recipient.car || "Клиент"}</strong>
          {recipient.phone && <span>{recipient.phone}</span>}
        </p>
        <div className="reminder-guide-note">
          <p>
            {selectedTemplate?.kind === "winback"
              ? "Выберите шаблон возврата клиента. Шаблоны о записи тоже показаны ниже, если у клиента есть будущая запись."
              : selectedTemplate?.kind === "appointment"
                ? "Выберите шаблон напоминания о записи. Дата и время взяты из будущей записи."
                : "Чтобы использовать шаблон, откройте карточку с историей визитов или будущей записью."}
          </p>
          <button type="button" className="text-button" onClick={onOpenAllTemplates}>Открыть все шаблоны</button>
        </div>
        <label>
          Шаблон сообщения
          <select
            value={selectedTemplate ? String(selectedTemplate.id) : ""}
            onChange={(event) => setSelectedTemplateId(event.target.value)}
            disabled={!availableTemplates.length}
          >
            {templates.map((template) => (
              <option key={template.id} value={template.id} disabled={!templateAvailable(template)}>
                {template.name} · {template.language === "ro" ? "RO" : "RU"} · {template.kind === "winback" ? "Возврат" : "Запись"}
              </option>
            ))}
          </select>
        </label>
        {selectedTemplate?.kind === "winback" && (
          <label>
            Скидка
            <input value={discount} onChange={(event) => setDiscount(event.target.value)} placeholder="Например, 15%" />
          </label>
        )}
        <div className="reminder-compose-preview">
          <small>Предпросмотр сообщения</small>
          <p>{message || "Для доступных шаблонов не хватает даты будущей записи или предыдущего визита."}</p>
        </div>
        {!normalizePhoneForMessaging(recipient.phone) && (
          <p className="notice error">У клиента нет корректного номера телефона.</p>
        )}
        <div className="reminder-send">
          <small>Открыть приложение для отправки</small>
          <div className="reminder-channel-list">
            {channels.map((channel) => channel.href ? (
              <a
                key={channel.id}
                className={`reminder-channel reminder-channel-${channel.id}`}
                href={channel.href}
                target="_blank"
                rel="noreferrer"
                aria-label={`Отправить через ${channel.label}`}
                title={channel.label}
                onClick={() => {
                  setChannelNotice("");
                  if (channel.copyBeforeOpen) {
                    void copyText(message)
                      .then(() => setChannelNotice("Текст скопирован — вставьте его в Viber."))
                      .catch((error) => setChannelNotice(error.message));
                  }
                }}
              >
                <MessageChannelIcon id={channel.id} />
              </a>
            ) : (
              <button
                key={channel.id}
                type="button"
                className="reminder-channel"
                disabled
                aria-label={`${channel.label}: проверьте номер телефона`}
                title="Проверьте номер телефона"
              >
                <MessageChannelIcon id={channel.id} />
              </button>
            ))}
          </div>
          {channelNotice && <small className="reminder-hint">{channelNotice}</small>}
          <small className="reminder-hint">Отправку нужно подтвердить в выбранном приложении.</small>
        </div>
      </section>
    </div>
  );
}

function DebtPaymentDialog({ debt, saving, onClose, onConfirm }) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}
    >
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby="debt-payment-title">
        <div className="sheet-head">
          <h2 id="debt-payment-title">Зачислить оплату</h2>
          <button type="button" disabled={saving} onClick={onClose}>Закрыть</button>
        </div>
        <p>
          Получено от: <strong>{debt.car || "Клиент"}</strong>
          {debt.phone && <small> · {debt.phone}</small>}
        </p>
        <p>Сумма оплаты: <strong>{money(debt.amount)}</strong></p>
        <button
          className="primary-button sticky-save"
          type="button"
          disabled={saving}
          onClick={onConfirm}
        >
          {saving ? "Сохраняю..." : "Подтвердить оплату"}
        </button>
        <small className="reminder-hint">Оплата будет добавлена в кассу и историю соответствующего заказа.</small>
      </section>
    </div>
  );
}

function Orders({ db, allOrders, appointments, orderTab, setOrderTab, openForm, openReminder, changeStatus, remove, markDebtPaid, saving }) {
  const [searchText, setSearchText] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [sortOrder, setSortOrder] = useState("asc");
  const todayDateKey = localDateKey(new Date());

  const rows = useMemo(() => {
    let sourceRows;
    if (orderTab === "today") {
      sourceRows = appointments;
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
        item.customerName,
        item.car,
        item.phone,
        item.service,
        item.comment,
      ].some((value) => String(value || "").toLocaleLowerCase("ru").includes(normalizedSearch));
      const rowDate = orderTab === "debts" ? item.date : item.datetime || item.date;
      return matchesSearch && matchesOrderDate(rowDate, orderTab, filterDate, todayDateKey);
    });

    const direction = sortOrder === "asc" ? 1 : -1;
    return filteredRows.sort((first, second) => {
      const firstDate = parseDate(orderTab === "debts" ? first.date : first.datetime)?.getTime() || 0;
      const secondDate = parseDate(orderTab === "debts" ? second.date : second.datetime)?.getTime() || 0;
      return (firstDate - secondDate) * direction;
    });
  }, [allOrders, appointments, db.debts, filterDate, orderTab, searchText, sortOrder, todayDateKey]);
  const pagination = usePagination(rows);
  const winbackRecipients = useMemo(
    () => buildWinbackRecipients(db.customers || [], allOrders),
    [allOrders, db.customers],
  );
  const dateFilterLabel = filterDate
    ? new Date(`${filterDate}T12:00:00`).toLocaleDateString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "Любая дата";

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
            placeholder="Имя, автомобиль, телефон, услуга"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </label>
        <label className="order-filter-field">
          <span>Дата</span>
          <span className="order-date-control">
            <span>{dateFilterLabel}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3.5" y="5" width="17" height="16" rx="2.5" />
              <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" />
            </svg>
            <input type="date" aria-label="Фильтр заказов по дате" value={filterDate} onChange={(event) => setFilterDate(event.target.value)} />
          </span>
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
        {pagination.items.map((item) => {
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
                    phone={item.phone}
                    car={item.car}
                    onReminder={() => openReminder(reminderKind, {
                      ...contactRecipient,
                      reminderId: contactRecipient.id,
                      phone: item.phone || contactRecipient.phone,
                    })}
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
      <PaginationControls pagination={pagination} />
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

function Customers({ db, query, setQuery, openForm, openReminder, saveProfile, saving }) {
  const clients = recordList(db.clients);
  const customers = recordList(db.customers);
  const winbackRecipients = useMemo(
    () => buildWinbackRecipients(customers, clients),
    [clients, customers],
  );
  const [sort, setSort] = useState("recent");
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const normalized = query.trim().toLowerCase();
  const legacyCustomers = clients
    .filter((item) => item.customerId && !customers.some((customer) => String(customer.id) === String(item.customerId)))
    .map((item) => ({ id: item.customerId, name: item.customerName || "", phone: item.phone || "", car: item.car || "", legacy: true }));
  const legacyWithoutId = clients
    .filter((item) => !item.customerId)
    .map((item) => ({ id: `legacy:${item.phone || item.id}`, name: item.customerName || "", phone: item.phone || "", car: item.car || "", legacy: true }));
  const allCustomers = [...customers, ...legacyCustomers, ...legacyWithoutId]
    .filter((customer, index, rows) => rows.findIndex((row) => String(row.id) === String(customer.id)) === index);
  const customerMetrics = (customer) => {
    const history = clients.filter((item) =>
      (customer.id && String(item.customerId || "") === String(customer.id)) ||
      (customer.phone &&
        normalizePhoneForMessaging(item.phone) === normalizePhoneForMessaging(customer.phone)) ||
      (customer.legacy && item.id === String(customer.id).replace("legacy:", "")),
    );
    const historyIds = new Set(history.map((item) => String(item.id)));
    const paidCents = recordList(db.incomes)
      .filter((income) => {
        if (income.voided === true) return false;
        if (String(income.clientId) === String(customer.id)) return true;
        if (historyIds.has(String(income.clientId))) return true;
        if (customer.phone && String(income.clientPhone || "") === customer.phone) return true;
        if (income.orderId && historyIds.has(String(income.orderId))) return true;
        if (income.debtId) {
          const debt = recordList(db.debts).find((row) => String(row.id) === String(income.debtId));
          return debt &&
            (String(debt.clientId) === String(customer.id) ||
              historyIds.has(String(debt.clientId)));
        }
        return false;
      })
      .reduce((sum, income) => sum + amountToCents(income.amount), 0);
    const incomes = recordList(db.incomes);
    const debts = recordList(db.debts);
    const debtCents = history.reduce((sum, visit) => {
      if (visit.paymentExcluded === true) return sum;
      const visitPaid = incomes
        .filter((income) =>
          income.voided !== true &&
          (String(income.orderId || "") === String(visit.id) ||
            String(income.clientId || "") === String(visit.id)),
        )
        .reduce((total, income) => total + amountToCents(income.amount), 0);
      const quotedBalance = Math.max(0, amountToCents(visit.servicePrice) - visitPaid);
      const recordedBalance = debts
        .filter((debt) =>
          !debt.paid && debt.voided !== true &&
          String(debt.orderId || debt.clientId || "") === String(visit.id),
        )
        .reduce((total, debt) => total + amountToCents(debt.amount), 0);
      return sum + Math.max(quotedBalance, recordedBalance);
    }, 0);
    const linkedVisitIds = new Set(history.map((visit) => String(visit.id)));
    const customerDebt = debts
      .filter((debt) =>
        !debt.paid && debt.voided !== true &&
        String(debt.clientId || "") === String(customer.id) &&
        !linkedVisitIds.has(String(debt.orderId || debt.clientId || "")),
      )
      .reduce((sum, debt) => sum + amountToCents(debt.amount), 0);
    const lastVisitRecord = findLastVisit(history);
    const lastVisit = lastVisitRecord ? parseDate(lastVisitRecord.datetime) : null;
    const vehicles = [...new Set([
      ...history.map((item) => item.car).filter(Boolean),
      ...(recordList(db.vehicles).filter((vehicle) =>
        String(vehicle.customerId) === String(customer.id),
      ).map((vehicle) => vehicle.makeModel || vehicle.name).filter(Boolean)),
    ])];
    const historyName = history.find((visit) => String(visit.customerName || "").trim())?.customerName || "";
    return {
      history,
      paidCents,
      debtCents: debtCents + customerDebt,
      lastVisit,
      vehicles,
      displayName: customer.name || historyName,
    };
  };
  const matching = allCustomers.filter((customer) =>
    !normalized ||
    `${customer.name || ""} ${customer.phone || ""} ${customerMetrics(customer).vehicles.join(" ")}`
      .toLowerCase()
      .includes(normalized),
  );
  const openCustomerReminder = (customer) => {
    const metrics = customerMetrics(customer);
    const now = new Date();
    const upcomingVisit = findNextAppointment(metrics.history, now);

    setSelectedCustomer(null);
    if (upcomingVisit) {
      openReminder("appointment", {
        ...upcomingVisit,
        reminderId: upcomingVisit.id,
        name: metrics.displayName || upcomingVisit.customerName || "",
        phone: customer.phone || upcomingVisit.phone || "",
      });
      return;
    }

    const lastVisit = findLastVisit(metrics.history, now);
    const hasCustomerRecord = customers.some((item) => String(item.id) === String(customer.id));
    const hasLinkedVisits = metrics.history.some((item) => String(item.customerId || "") === String(customer.id));
    const phoneKey = normalizePhoneForMessaging(customer.phone);
    const winbackId = hasCustomerRecord || hasLinkedVisits
      ? `customer:${customer.id}`
      : phoneKey
        ? `phone:${phoneKey}`
        : "";
    const winbackRecipient = winbackRecipients.find((item) => item.id === winbackId);
    const recipientId = winbackRecipient?.id || winbackId || String(customer.id);
    openReminder("winback", {
      ...winbackRecipient,
      id: recipientId,
      reminderId: recipientId,
      customerId: customer.id,
      name: metrics.displayName || "",
      car: lastVisit?.car || metrics.vehicles[0] || "",
      phone: customer.phone || lastVisit?.phone || "",
      lastVisit: winbackRecipient?.lastVisit || lastVisit?.datetime || "",
    });
  };
  const visible = [...matching].sort((first, second) => {
    const firstMetrics = customerMetrics(first);
    const secondMetrics = customerMetrics(second);
    if (sort === "earned") return secondMetrics.paidCents - firstMetrics.paidCents;
    if (sort === "debt") return secondMetrics.debtCents - firstMetrics.debtCents;
    return (secondMetrics.lastVisit?.getTime() || 0) - (firstMetrics.lastVisit?.getTime() || 0);
  });
  const pagination = usePagination(visible);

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
        {pagination.items.map((customer) => {
          const metrics = customerMetrics(customer);
          const { history, paidCents, debtCents, lastVisit, vehicles, displayName } = metrics;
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
            name: displayName || "",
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
                aria-label={`Карточка клиента: ${displayName || customer.phone || ""}`}
                aria-haspopup="dialog"
                aria-expanded={String(selectedCustomer?.id) === String(customer.id)}
                onClick={() => setSelectedCustomer(customer)}
              >
                <div className="customer-main">
                  <div className="customer-avatar">{(displayName || customer.phone || "К").slice(0, 1).toUpperCase()}</div>
                  <div>
                    <h3>{displayName || "Имя не указано"}</h3>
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
              </button>
              <OrderPhone
                phone={contactPhone}
                car={last?.car || vehicles[0] || customer.name || ""}
                showPhone={false}
                onReminder={() => openCustomerReminder(customer)}
              />
            </article>
          );
        })}
        {!visible.length && <Empty title="Клиентов нет" text="Измените запрос или добавьте запись." />}
      </div>
      <PaginationControls pagination={pagination} />
      {selectedCustomer && (
        <CustomerDialog
          key={String(selectedCustomer.id)}
          customer={selectedCustomer}
          metrics={customerMetrics(selectedCustomer)}
          saving={saving}
          onClose={() => setSelectedCustomer(null)}
          onSave={(name, phone) => saveProfile(selectedCustomer, name, phone)}
          onSaved={(id, name, phone) => setSelectedCustomer((current) => ({
            ...current,
            id,
            name,
            phone,
            legacy: false,
          }))}
          onOpenOrder={(visit) => {
            setSelectedCustomer(null);
            openForm(visit);
          }}
          onRepeat={(draft) => {
            setSelectedCustomer(null);
            openForm(draft);
          }}
          onReminder={() => openCustomerReminder(selectedCustomer)}
        />
      )}
    </>
  );
}

function CustomerDialog({ customer, metrics, saving, onClose, onSave, onSaved, onOpenOrder, onRepeat, onReminder }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(metrics.displayName || customer.name || "");
  const [phone, setPhone] = useState(customer.phone || "");
  const history = metrics.history.slice().sort((first, second) =>
    (parseDate(second.datetime)?.getTime() || 0) - (parseDate(first.datetime)?.getTime() || 0),
  );
  const pagination = usePagination(history);
  const lastVisit = findLastVisit(history);

  const submit = async (event) => {
    event.preventDefault();
    const customerId = await onSave(name, phone);
    if (!customerId) return;
    setEditing(false);
    onSaved(customerId, name.trim(), phone.trim());
  };

  return (
    <div
      className="modal-backdrop customer-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}
    >
      <section className="sheet customer-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-dialog-title">
        <div className="sheet-head">
          <div>
            <p className="eyebrow">Карточка клиента</p>
            <h2 id="customer-dialog-title">{name.trim() || "Новый клиент"}</h2>
          </div>
          <button type="button" disabled={saving} onClick={onClose}>Закрыть</button>
        </div>
        <div className="customer-dialog-summary">
          <div><span>Телефон</span><strong>{customer.phone || "Не указан"}</strong></div>
          <div><span>Автомобили</span><strong>{metrics.vehicles.join(" · ") || "Пока не указаны"}</strong></div>
          <div><span>Оплачено</span><strong>{money(centsToAmount(metrics.paidCents))}</strong></div>
          <div><span>Долг</span><strong>{money(centsToAmount(metrics.debtCents))}</strong></div>
        </div>
        <div className="customer-dialog-actions">
          <button type="button" className="secondary-button" disabled={saving} onClick={() => setEditing((current) => !current)}>
            {editing ? "Отменить изменение" : "Изменить карточку"}
          </button>
          <button type="button" className="secondary-button" onClick={onReminder}>Напомнить</button>
        </div>
        {editing && (
          <form className="customer-edit-form" onSubmit={submit}>
            <label>
              Имя клиента
              <input value={name} onChange={(event) => setName(event.target.value)} required autoComplete="name" />
            </label>
            <label>
              Телефон
              <input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" />
            </label>
            <button className="primary-button" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Сохранить карточку"}
            </button>
          </form>
        )}
        <section className="customer-history">
          <div className="customer-history-heading">
            <div>
              <h3>История визитов</h3>
              <small>{metrics.history.length} визитов · последний: {lastVisit ? dateTimeText(lastVisit.datetime) : "нет"}</small>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() => onRepeat({
                customerId: customer.id,
                customerName: customer.name || "",
                car: lastVisit?.car || metrics.vehicles[0] || "",
                phone: customer.phone || lastVisit?.phone || "",
                service: lastVisit?.service || "",
                servicePrice: lastVisit?.servicePrice || "",
                comment: lastVisit?.comment || "",
              })}
            >
              Повторная запись
            </button>
          </div>
          {pagination.items.map((visit) => (
            <button className="customer-visit" type="button" key={visit.id} onClick={() => onOpenOrder(visit)}>
              <strong>{visit.car || "Автомобиль"}</strong>
              <span>{dateTimeText(visit.datetime)} · {visit.service || "Услуга"}</span>
              <small>{money(getOrderPrice(visit) ?? 0)}</small>
            </button>
          ))}
          {!history.length && <p>Визитов пока нет</p>}
          <PaginationControls pagination={pagination} />
        </section>
      </section>
    </div>
  );
}

function OrderForm({ db, item, saving, onClose, onSave }) {
  const initial = item?.presetCustomer ? {
    car: item.presetCustomer?.car || "",
    customerName: item.presetCustomer?.name || "",
    phone: item.presetCustomer?.phone || "",
  } : item ? {
    ...item,
    servicePrice: getOrderPrice(item) ?? "",
  } : {};
  const services = recordList(db.services);
  const serviceOptions = services.filter((service) =>
    service.archived !== true || service.name === initial.service,
  );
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
  const [servicePrice, setServicePrice] = useState(
    initial.servicePrice == null ? "" : String(initial.servicePrice),
  );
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
    const selectedStatus = String(data.get("status"));
    const value = {
      ...initial,
      id: initial.id || newId(),
      customerName: String(data.get("customerName")).trim(),
      car: String(data.get("car")).trim(),
      phone: String(data.get("phone")).trim(),
      service: String(data.get("service")).trim(),
      datetime: String(data.get("datetime")),
      servicePrice: centsToAmount(amountToCents(data.get("amount"))),
      paymentStatus: statusPayment,
      paidAmount: centsToAmount(explicitPaidCents),
      paymentExcluded: explicitPaidCents > 0 ? false : initial.paymentExcluded,
      status: selectedStatus,
      comment: String(data.get("comment")).trim(),
      windowId: initial.windowId || "",
      customerId: initial.customerId || "",
      vehicleId: initial.vehicleId || "",
      author: initial.author || "",
      createdAt: initial.createdAt || now.toISOString(),
    };
    onSave(value);
  };
  const selectService = (event) => {
    const service = serviceOptions.find((row) => row.name === event.target.value);
    setServicePrice(service ? String(service.price ?? "") : "");
  };
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <form className="sheet order-form" onSubmit={submit}>
        <div className="sheet-head">
          <div><p className="eyebrow">{initial.id ? "Редактирование" : "Новая запись"}</p><h2>Заказ / запись</h2></div>
          <button type="button" disabled={saving} onClick={onClose}>Закрыть</button>
        </div>
        <div className="form-grid">
          <label>Имя клиента<input name="customerName" autoComplete="name" defaultValue={initial.customerName || ""} placeholder="Имя и фамилия" required /></label>
          <label>Автомобиль<input name="car" defaultValue={initial.car || ""} placeholder="BMW M5" required /></label>
          <label>Телефон<input name="phone" type="tel" defaultValue={initial.phone || ""} placeholder="+373" /></label>
          <label>
            Услуга
            <select name="service" defaultValue={initial.service || ""} onChange={selectService}>
              <option value="">Выберите услугу</option>
              {initial.service && !serviceOptions.some((service) => service.name === initial.service) && (
                <option value={initial.service}>{initial.service} · не в каталоге</option>
              )}
              {serviceOptions.map((service) => (
                <option key={service.id} value={service.name}>
                  {service.name} · {money(service.price || 0)}{service.archived === true ? " · архив" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>Дата и время<input name="datetime" type="datetime-local" defaultValue={localDateTimeValue(initial.datetime || new Date())} required /></label>
          <label>
            Цена услуги, MDL
            <input
              name="amount"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={servicePrice}
              onChange={(event) => setServicePrice(event.target.value)}
            />
            <small>Подставляется из каталога. Для этого заказа цену можно изменить сейчас или позже.</small>
          </label>
          <label>
            Статус заказа
            <select name="status" defaultValue={initial.status || "В ожидании"}>
              {orderStatusOptions(initial.status).map((status) => <option key={status}>{status}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="payment-picker">
          <legend>Оплата</legend>
          <button type="button" className={statusPayment === "paid" ? "active" : ""} onClick={() => setStatusPayment("paid")}>Оплачено</button>
          <button type="button" className={statusPayment === "partial" ? "active" : ""} onClick={() => setStatusPayment("partial")}>Частично</button>
          <button type="button" className={statusPayment === "not_paid" ? "active" : ""} onClick={() => setStatusPayment("not_paid")}>Не оплачено</button>
        </fieldset>
        {statusPayment === "partial" && (
          <label>Оплачено сейчас<input type="number" inputMode="decimal" min="0" step="0.01" value={paidAmount} onChange={(event) => setPaidAmount(event.target.value)} placeholder="Сумма предоплаты" /></label>
        )}
        <label>Комментарий<textarea name="comment" rows="3" defaultValue={initial.comment || ""} placeholder="Особенности работы" /></label>
        <button className="primary-button sticky-save" type="submit" disabled={saving}>{saving ? "Сохранение" : "Сохранить"}</button>
      </form>
    </div>
  );
}
