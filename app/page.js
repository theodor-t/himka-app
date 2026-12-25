"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiDelete, apiGet, apiPost } from "./lib/api-client.mjs";
import { amountToCents, centsToAmount, localDateTimeValue, money, parseDate } from "./lib/format.mjs";

const TABS = [
  ["today", "Сегодня"],
  ["orders", "Заказы"],
  ["customers", "Клиенты"],
  ["stock", "Склад"],
  ["finance", "Финансы"],
];
const ORDER_TABS = [
  ["today", "Сегодня"],
  ["work", "В работе"],
  ["done", "Готово"],
  ["debts", "Долги"],
];

const newId = () =>
  globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function sameDay(dateValue, date = new Date()) {
  const item = parseDate(dateValue);
  return item && item.toDateString() === date.toDateString();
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
  document.execCommand("copy");
  input.remove();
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
  const [orderTab, setOrderTab] = useState("today");
  const [query, setQuery] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [syncStatus, setSyncStatus] = useState("syncing");
  const [conflict, setConflict] = useState(null);
  const [busyLabel, setBusyLabel] = useState("");
  const loadingRef = useRef(false);

  useEffect(() => {
    apiGet("/api/auth")
      .then((result) => setAuth({ checked: true, user: result.user, role: result.role }))
      .catch(() => setAuth({ checked: true, user: null, role: null }));
  }, []);

  const load = async (quiet = false) => {
    if (!auth.user || loadingRef.current) return;
    loadingRef.current = true;
    setSyncStatus("saving");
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
    } catch (error) {
      setSyncStatus(error.status === 409 ? "error" : "error");
      if (error.conflict) {
        setConflict({ collection, item, mode: "upsert", expected: null });
      }
      setNotice(error.conflict
        ? "Конфликт: запись уже изменил другой сотрудник. Данные перезагружены."
        : error.message);
      await load(true);
    } finally {
      setSaving(false);
      setBusyLabel("");
      setBusyLabel("");
    }
  };

  const saveOrder = async (item) => {
    setSaving(true);
    setBusyLabel("Сохраняю запись...");
    setSyncStatus("saving");
    setNotice("");
    try {
      await apiPost("/api/db", {
        collection: "clients",
        item,
        expectedRevision: editing?.revision,
        expectedUpdatedAt: editing?.updatedAt,
      });
      if (!editing?.id) {
        const itemTime = parseDate(item.datetime)?.getTime();
        const matchingWindow = (db.windows || []).find((window) =>
          parseDate(window.datetime)?.getTime() === itemTime,
        );
        if (matchingWindow) {
          await apiDelete("/api/db", {
            collection: "windows",
            id: matchingWindow.id,
            expectedRevision: matchingWindow.revision,
            expectedUpdatedAt: matchingWindow.updatedAt,
          });
        }
      }
      const oldUsage = new Map((editing?.stockUsage || []).map((row) => [String(row.id), Number(row.qty || 0)]));
      const newUsage = new Map((item.stockUsage || []).map((row) => [String(row.id), Number(row.qty || 0)]));
      const stockIds = new Set([...oldUsage.keys(), ...newUsage.keys()]);
      for (const stockId of stockIds) {
        const stock = (db.warehouse || []).find((row) => String(row.id) === stockId);
        if (!stock) continue;
        const delta = (newUsage.get(stockId) || 0) - (oldUsage.get(stockId) || 0);
        if (!delta) continue;
        await apiPost("/api/db", {
          collection: "warehouse",
          item: {
            ...stock,
            qty: Math.max(0, Number(stock.qty || 0) - delta),
          },
          expectedRevision: stock.revision,
          expectedUpdatedAt: stock.updatedAt,
        });
      }
      const totalCents = amountToCents(item.servicePrice);
      const paidCents = amountToCents(item.paidAmount);
      if (paidCents > totalCents) throw new Error("Оплаченная сумма не может быть больше стоимости заказа.");

      if (editing?.id) {
        for (const income of (db.incomes || []).filter((row) => row.orderId === item.id)) {
          await apiDelete("/api/db", { collection: "incomes", id: income.id, expectedRevision: income.revision, expectedUpdatedAt: income.updatedAt });
        }
        for (const debt of (db.debts || []).filter((row) => row.orderId === item.id)) {
          await apiDelete("/api/db", { collection: "debts", id: debt.id, expectedRevision: debt.revision, expectedUpdatedAt: debt.updatedAt });
        }
      }
      if (paidCents > 0) {
        await apiPost("/api/db", {
          collection: "incomes",
          item: {
            id: newId(),
            clientId: item.id,
            orderId: item.id,
            amount: centsToAmount(paidCents),
            date: new Date().toISOString(),
          },
        });
      }
      const debtCents = Math.max(0, totalCents - paidCents);
      if (debtCents > 0) {
        await apiPost("/api/db", {
          collection: "debts",
          item: {
            id: newId(),
            clientId: item.id,
            orderId: item.id,
            amount: centsToAmount(debtCents),
            paid: false,
            date: new Date().toISOString(),
          },
        });
      }
      await load(true);
      setFormOpen(false);
    } catch (error) {
      setSyncStatus("error");
      if (error.conflict) {
        setConflict({ collection: "clients", item, mode: "upsert", expected: null });
      }
      setNotice(error.conflict
        ? "Конфликт: запись уже изменил другой сотрудник."
        : error.message);
      await load(true);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (collection, item) => {
    if (!window.confirm("Удалить запись?")) return;
    setSaving(true);
    setSyncStatus("saving");
    try {
      await apiDelete("/api/db", {
        collection,
        id: item.id,
        expectedRevision: item.revision,
        expectedUpdatedAt: item.updatedAt,
      });
      await load(true);
    } catch (error) {
      setSyncStatus("error");
      if (error.conflict) {
        setConflict({ collection, item, mode: "delete", expected: null });
      }
      setNotice(error.conflict
        ? "Конфликт: запись уже изменил другой сотрудник."
        : error.message);
      await load(true);
    } finally {
      setSaving(false);
    }
  };

  const markDebtPaid = async (debt) => {
    setSaving(true);
    try {
      await apiPost("/api/db", {
        collection: "debts",
        item: { ...debt, paid: true },
        expectedRevision: debt.revision,
        expectedUpdatedAt: debt.updatedAt,
      });
      const alreadyPaid = (db.incomes || []).some((income) =>
        String(income.debtId) === String(debt.id) ||
        String(income.orderId) === String(debt.orderId),
      );
      if (!alreadyPaid) {
        await apiPost("/api/db", {
          collection: "incomes",
          item: {
            id: newId(),
            debtId: debt.id,
            clientId: debt.clientId,
            orderId: debt.orderId || "",
            amount: debt.amount,
            date: new Date().toISOString(),
          },
        });
      }
      await load(true);
    } catch (error) {
      setNotice(error.conflict ? "Конфликт: долг уже изменил другой сотрудник." : error.message);
      await load(true);
    } finally {
      setSaving(false);
    }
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

  const appointments = (db.clients || []).filter((item) => !["Отменен", "Не пришел"].includes(item.status));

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
            <small>{syncStatus === "saving" ? "Сохранение..." : syncStatus === "error" ? "Ошибка сети" : "Онлайн"}</small>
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
            openForm={(item = null) => { setEditing(item); setFormOpen(true); }}
            changeStatus={(item, status) => upsert("clients", { ...item, status }, item)}
            upsert={(item) => upsert("windows", item, item)}
            remove={(item) => remove("windows", item)}
          />
        )}
        {tab === "orders" && (
          <Orders
            db={db}
            appointments={appointments}
            orderTab={orderTab}
            setOrderTab={setOrderTab}
            openForm={(item = null) => { setEditing(item); setFormOpen(true); }}
            changeStatus={(item, status) => upsert("clients", { ...item, status }, item)}
            markDebtPaid={markDebtPaid}
            remove={(item) => remove("clients", item)}
          />
        )}
        {tab === "customers" && (
          <Customers
            db={db}
            query={query}
            setQuery={setQuery}
            openForm={(item = null) => { setEditing(item); setFormOpen(true); }}
          />
        )}
        {tab === "stock" && (
          <Stock
            db={db}
            saving={saving}
            upsert={(item) => upsert("warehouse", item, item)}
            remove={(item) => remove("warehouse", item)}
          />
        )}
        {tab === "finance" && (
          <Finance db={db} saving={saving} upsert={(collection, item) => upsert(collection, item, item)} />
        )}
      </section>

      {tab !== "finance" && tab !== "stock" && (
        <button className="floating-add" type="button" onClick={() => { setEditing(null); setFormOpen(true); }} aria-label="Новая запись">
          <span>+</span>
          Запись
        </button>
      )}

      <nav className="dock" aria-label="Основная навигация">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? "active" : ""} onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined}>
            <span className={`dock-icon dock-${id}`} />
            <small>{label}</small>
          </button>
        ))}
      </nav>

      {formOpen && (
        <OrderForm
          db={db}
          item={editing}
          saving={saving}
          onClose={() => setFormOpen(false)}
          onSave={(item) => saveOrder(item)}
          onAddService={(item) => upsert("services", item, item)}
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

function Today({ db, appointments, openForm, changeStatus, upsert, remove, saving }) {
  const today = appointments.filter((item) => sameDay(item.datetime));
  const cash = (db.incomes || []).filter((item) => sameDay(item.date)).reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const debts = (db.debts || []).filter((item) => !item.paid && sameDay(item.date)).reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const [windowOpen, setWindowOpen] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");
  const activeWindows = (db.windows || []).filter((item) => {
    const date = parseDate(item.datetime);
    return date && date.getTime() >= Date.now();
  }).sort((first, second) =>
    (parseDate(first.datetime)?.getTime() || 0) - (parseDate(second.datetime)?.getTime() || 0),
  );
  const createWindow = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const datetime = String(data.get("datetime"));
    if (!datetime) return;
    upsert({ id: newId(), datetime, comment: String(data.get("comment") || "") });
    setWindowOpen(false);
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
        <Metric label="Касса" value={money(centsToAmount(cash))} />
        <Metric label="Долг" value={money(centsToAmount(debts))} />
      </div>
      <section className="section-head">
        <div><p className="eyebrow">Расписание</p><h2>На сегодня</h2></div>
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
          {activeWindows.slice(0, 5).map((item) => {
            const date = parseDate(item.datetime);
            return (
              <article className="window-card" key={item.id}>
                <div>
                  <strong>{date ? date.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" }) : item.datetime}</strong>
                  <small>{date ? date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : ""}</small>
                </div>
                <button type="button" onClick={() => openForm({ datetime: item.datetime })}>Записать сюда</button>
                <button type="button" className="window-remove" aria-label="Удалить окно" onClick={() => remove(item)}>×</button>
              </article>
            );
          })}
          {!activeWindows.length && <p className="windows-empty">Свободных окон нет</p>}
        </div>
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
              <div>
                <h3>{item.car || "Автомобиль"}</h3>
                <p>{item.service || "Услуга не указана"} · {parseDate(item.datetime)?.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) || "—"}</p>
              </div>
            </div>
            <div className="card-side">
              <strong>{money(item.servicePrice || 0)}</strong>
              <small>{item.status || "В ожидании"}</small>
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

function Orders({ db, appointments, orderTab, setOrderTab, openForm, changeStatus, remove, markDebtPaid }) {
  const rows = useMemo(() => {
    if (orderTab === "today") return appointments.filter((item) => sameDay(item.datetime));
    if (orderTab === "work") return appointments.filter((item) => isWork(item.status));
    if (orderTab === "done") return appointments.filter((item) => isDone(item.status));
    return (db.debts || []).filter((item) => !item.paid).map((debt) =>
      ({ ...debt, car: appointments.find((item) => String(item.id) === String(debt.clientId))?.car || "Клиент" }));
  }, [appointments, db.debts, orderTab]);

  return (
    <>
      <div className="segments">
        {ORDER_TABS.map(([id, label]) => (
          <button key={id} type="button" className={orderTab === id ? "active" : ""} onClick={() => setOrderTab(id)}>{label}</button>
        ))}
      </div>
      <div className="card-list">
        {rows.map((item) => (
          <article className="order-card" key={item.id}>
            <div className="card-main" onClick={() => openForm(item)}>
              <StatusDot status={item.status} />
              <div>
                <h3>{item.car || "Клиент"}</h3>
                <p>{item.service || item.comment || "Долг"} · {parseDate(item.datetime)?.toLocaleDateString("ru-RU") || ""}</p>
              </div>
            </div>
            <div className="card-side">
              <strong>{money(orderTab === "debts" ? item.amount : item.servicePrice || 0)}</strong>
              {orderTab === "debts"
                ? <button type="button" className="small-button" onClick={() => markDebtPaid(item)}>Оплачен</button>
                : (
                    <>
                      <select className="status-select" value={item.status || "В ожидании"} onChange={(event) => changeStatus(item, event.target.value)}>
                        <option>В ожидании</option>
                        <option>В работе</option>
                        <option>Готово</option>
                      </select>
                      <button type="button" className="order-delete" onClick={() => remove(item)}>Удалить</button>
                    </>
                  )}
            </div>
          </article>
        ))}
        {!rows.length && <Empty title="Нет записей" text="В этом разделе пока ничего нет." />}
      </div>
    </>
  );
}

function Customers({ db, query, setQuery, openForm }) {
  const clients = db.clients || [];
  const customers = db.customers || [];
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
      (customer.id && item.customerId === customer.id) ||
      (customer.phone && item.phone === customer.phone) ||
      (customer.legacy && item.id === String(customer.id).replace("legacy:", "")),
    );
    const historyIds = new Set(history.map((item) => String(item.id)));
    const paidCents = (db.incomes || [])
      .filter((income) => {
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
    const debtCents = (db.debts || [])
      .filter((item) =>
        !item.paid &&
        (String(item.clientId) === String(customer.id) ||
          historyIds.has(String(item.clientId)) ||
          (customer.phone && String(item.clientPhone || "") === customer.phone)),
      )
      .reduce((sum, item) => sum + amountToCents(item.amount), 0);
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
    return { history, paidCents, debtCents, lastVisit, vehicles };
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
          return (
            <article className="customer-card" key={customer.id}>
              <div className="customer-main">
                <div className="customer-avatar">{(customer.name || customer.phone || "К").slice(0, 1).toUpperCase()}</div>
                <div>
                  <h3>{customer.name || history[0]?.car || "Клиент"}</h3>
                  {customer.phone
                    ? <a href={`tel:${customer.phone}`} onClick={(event) => event.stopPropagation()}>{customer.phone}</a>
                    : <p>Телефон не указан</p>}
                  {vehicles.length > 0 && <p className="customer-cars">{vehicles.join(" · ")}</p>}
                </div>
              </div>
              <div className="customer-meta">
                <strong>{money(centsToAmount(paidCents))}</strong>
                <small>{history.length} визитов · {lastVisitText}</small>
                {debtCents > 0 && <strong className="debt">Долг {money(centsToAmount(debtCents))}</strong>}
              </div>
              <button className="history-toggle" type="button" onClick={() => setExpanded((current) => current === customer.id ? "" : customer.id)}>
                {expanded === customer.id ? "Скрыть историю" : "История визитов"}
              </button>
              {expanded === customer.id && (
                <div className="customer-history">
                  {history
                    .slice()
                    .sort((first, second) =>
                      (parseDate(second.datetime)?.getTime() || 0) - (parseDate(first.datetime)?.getTime() || 0),
                    )
                    .map((visit) => (
                      <article key={visit.id}>
                        <strong>{visit.car || "Автомобиль"}</strong>
                        <span>{parseDate(visit.datetime)?.toLocaleDateString("ru-RU") || "Дата не указана"} · {visit.service || "Услуга"}</span>
                        <small>{money(visit.servicePrice || 0)}</small>
                      </article>
                    ))}
                  {!history.length && <p>Визитов пока нет</p>}
                </div>
              )}
              <button className="repeat-button" type="button" onClick={() => openForm({
                customerId: customer.id,
                car: vehicles[0] || last?.car || "",
                phone: customer.phone || "",
                service: last?.service || "",
                servicePrice: last?.servicePrice || "",
                comment: last?.comment || "",
              })}>Повторная запись</button>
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
  const saveItem = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    upsert({
      id: editing?.id || newId(),
      name: String(data.get("name")).trim(),
      qty: Number(data.get("qty") || 0),
      minQty: Number(data.get("minQty") || 0),
    });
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
              <button type="button" className="danger-button" onClick={() => { remove(editing); setOpen(false); setEditing(null); }}>Удалить расходник</button>
            )}
          </form>
        </div>
      )}
      {serviceOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setServiceOpen(false)}>
          <form className="sheet" onSubmit={saveService}>
            <div className="sheet-head"><h2>{editingService ? "Редактировать услугу" : "Новая услуга"}</h2><button type="button" onClick={() => setServiceOpen(false)}>Закрыть</button></div>
            <label>Название<input name="name" required defaultValue={editingService?.name || ""} placeholder="Полировка кузова" /></label>
            <div className="form-grid">
              <label>Цена, MDL<input name="price" type="number" inputMode="decimal" min="0" step="0.01" required defaultValue={editingService?.price || ""} /></label>
              <label>Длительность, мин<input name="duration" type="number" inputMode="numeric" min="1" step="1" defaultValue={editingService?.duration || 60} /></label>
            </div>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Сохранить услугу"}
            </button>
            {editingService && (
              <button type="button" className="danger-button" onClick={() => upsert("services", { ...editingService, archived: true })}>Скрыть услугу</button>
            )}
          </form>
        </div>
      )}
      {videoOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setVideoOpen(false)}>
          <form className="sheet" onSubmit={saveVideo}>
            <div className="sheet-head"><h2>{editingVideo ? "Редактировать описание" : "Новое описание"}</h2><button type="button" onClick={() => setVideoOpen(false)}>Закрыть</button></div>
            <label>Название<input name="title" required defaultValue={editingVideo?.title || ""} placeholder="Результат полировки" /></label>
            <label>Описание<textarea name="caption" rows="5" required defaultValue={editingVideo?.caption || ""} placeholder="Короткий текст для видео..." /></label>
            <label>Хештеги<input name="hashtags" defaultValue={editingVideo?.hashtags || ""} placeholder="#angeldetailing #detailing" /></label>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Сохранить описание"}
            </button>
            {editingVideo && (
              <button type="button" className="danger-button" onClick={() => upsert("videoDescriptions", { ...editingVideo, archived: true })}>Скрыть описание</button>
            )}
          </form>
        </div>
      )}
    </>
  );
}

function Finance({ db, upsert, saving }) {
  const [open, setOpen] = useState(false);
  const [serviceOpen, setServiceOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const [editingService, setEditingService] = useState(null);
  const [editingVideo, setEditingVideo] = useState(null);
  const income = (db.incomes || []).reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const expense = (db.expenses || []).reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const withdrawal = (db.withdrawals || []).reduce((sum, item) => sum + amountToCents(item.amount), 0);
  const saveTransaction = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const collection = String(data.get("collection"));
    const item = {
      id: newId(),
      amount: centsToAmount(amountToCents(data.get("amount"))),
      date: new Date().toISOString(),
      periodKey: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`,
      category: String(data.get("category") || ""),
      comment: String(data.get("comment") || ""),
    };
    upsert(collection, item);
    setOpen(false);
  };
  const saveService = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    upsert("services", {
      id: editingService?.id || newId(),
      name: String(data.get("name")).trim(),
      price: centsToAmount(amountToCents(data.get("price"))),
      duration: Number(data.get("duration") || 60),
    });
    setServiceOpen(false);
    setEditingService(null);
  };
  const saveVideo = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    upsert("videoDescriptions", {
      id: editingVideo?.id || newId(),
      title: String(data.get("title")).trim(),
      caption: String(data.get("caption")).trim(),
      hashtags: String(data.get("hashtags")).trim(),
      updatedAt: new Date().toISOString(),
    });
    setVideoOpen(false);
    setEditingVideo(null);
  };
  return (
    <>
      <div className="metrics finance-metrics">
        <Metric label="Доход" value={money(centsToAmount(income))} />
        <Metric label="Расход" value={money(centsToAmount(expense))} />
        <Metric label="Вывод" value={money(centsToAmount(withdrawal))} />
      </div>
      <section className="profit-card">
        <span>Чистая прибыль</span>
        <strong>{money(centsToAmount(income - expense - withdrawal))}</strong>
      </section>
      <section className="finance-tools">
        <div className="finance-tools-head">
          <div><p className="eyebrow">Прайс</p><h2>Услуги</h2></div>
          <button type="button" className="text-button" onClick={() => { setEditingService(null); setServiceOpen(true); }}>+ Услуга</button>
        </div>
        <div className="compact-list">
          {(db.services || []).filter((service) => service.archived !== true).map((service) => (
            <article key={service.id}>
              <div><strong>{service.name}</strong><small>{service.duration || 60} мин</small></div>
              <strong>{money(service.price || 0)}</strong>
              <button type="button" onClick={() => { setEditingService(service); setServiceOpen(true); }}>Изменить</button>
            </article>
          ))}
          {!(db.services || []).length && <p className="windows-empty">Услуг пока нет</p>}
        </div>
      </section>
      <section className="finance-tools">
        <div className="finance-tools-head">
          <div><p className="eyebrow">Контент</p><h2>Описание для видео</h2></div>
          <button type="button" className="text-button" onClick={() => { setEditingVideo(null); setVideoOpen(true); }}>+ Описание</button>
        </div>
        <div className="compact-list video-list">
          {(db.videoDescriptions || []).filter((video) => video.archived !== true).map((video) => (
            <article key={video.id}>
              <div><strong>{video.title}</strong><small>{video.caption}</small></div>
              <button type="button" onClick={async () => {
                await copyText([video.caption, video.hashtags].filter(Boolean).join("\n\n"));
              }}>Копировать</button>
              <button type="button" onClick={() => { setEditingVideo(video); setVideoOpen(true); }}>Изменить</button>
            </article>
          ))}
          {!(db.videoDescriptions || []).length && <p className="windows-empty">Описание появится здесь</p>}
        </div>
      </section>
      <button className="primary-button" type="button" onClick={() => setOpen(true)}>Добавить транзакцию</button>
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
          <form className="sheet" onSubmit={saveTransaction}>
            <div className="sheet-head"><h2>Новая транзакция</h2><button type="button" onClick={() => setOpen(false)}>Закрыть</button></div>
            <label>Тип<select name="collection"><option value="incomes">Доход</option><option value="expenses">Расход</option><option value="withdrawals">Вывод средств</option></select></label>
            <label>Сумма<input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required /></label>
            <label>Категория<input name="category" /></label>
            <label>Комментарий<textarea name="comment" rows="3" /></label>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : "Сохранить"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}

function OrderForm({ db, item, saving, onClose, onSave, onAddService }) {
  const [statusPayment, setStatusPayment] = useState(item?.paymentStatus || "not_paid");
  const [paidAmount, setPaidAmount] = useState(item?.paidAmount || "");
  const [serviceOpen, setServiceOpen] = useState(false);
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
      ? totalCents
      : statusPayment === "partial"
        ? amountToCents(paidAmount)
        : 0;
    if (explicitPaidCents > totalCents) {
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
  const addService = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name")).trim();
    const price = centsToAmount(amountToCents(data.get("price")));
    if (!name) return;
    const service = {
      id: newId(),
      name,
      price,
      duration: Number(data.get("duration") || 60),
    };
    setServices((current) => [...current, service]);
    onAddService?.(service);
    setServiceOpen(false);
  };
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <form className="sheet order-form" onSubmit={submit}>
        <div className="sheet-head">
          <div><p className="eyebrow">{initial.id ? "Редактирование" : "Новая запись"}</p><h2>Заказ / запись</h2></div>
          <button type="button" onClick={onClose}>Закрыть</button>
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
          <label>Статус заказа<select name="status" defaultValue={initial.status || "В ожидании"}><option>В ожидании</option><option>В работе</option><option>Готово</option></select></label>
        </div>
        <button className="secondary-button" type="button" onClick={() => setServiceOpen(true)}>+ Добавить услугу в прайс</button>
        {serviceOpen && (
          <div className="inline-form">
            <form onSubmit={addService}>
              <label>Название<input name="name" required placeholder="Полировка кузова" /></label>
              <div className="form-grid">
                <label>Цена, MDL<input name="price" type="number" inputMode="decimal" min="0" step="0.01" required /></label>
                <label>Длительность, мин<input name="duration" type="number" inputMode="numeric" min="1" step="1" defaultValue="60" /></label>
              </div>
              <div className="inline-actions">
                <button type="button" onClick={() => setServiceOpen(false)}>Отмена</button>
                <button type="submit" disabled={saving}>{saving ? "Сохранение..." : "Сохранить услугу"}</button>
              </div>
            </form>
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
