"use client";

import { useEffect, useMemo, useState } from "react";
import { apiGet } from "../lib/api-client.mjs";
import { parseDate } from "../lib/format.mjs";
import { usePagination } from "../hooks/use-pagination";
import { PaginationControls } from "./record-ui";

const SEVERITY_LABELS = {
  info: "Информация",
  warning: "Предупреждение",
  error: "Ошибка",
  critical: "Критично",
};

function eventAge(timestamp) {
  const date = parseDate(timestamp);
  return date ? Date.now() - date.getTime() : Number.POSITIVE_INFINITY;
}

export default function Monitoring() {
  const [events, setEvents] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [severity, setSeverity] = useState("all");
  const [source, setSource] = useState("all");

  const load = async () => {
    setLoading(true);
    try {
      const result = await apiGet("/api/monitoring");
      setEvents(Array.isArray(result.events) ? result.events : []);
      setError("");
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const summary = useMemo(() => {
    const now = Date.now();
    const last24h = events.filter((event) => eventAge(event.timestamp) <= 24 * 60 * 60 * 1000);
    const last7d = events.filter((event) => eventAge(event.timestamp) <= 7 * 24 * 60 * 60 * 1000);
    const errors = last24h.filter((event) => ["error", "critical"].includes(event.severity));
    const slow = last24h.filter((event) => Number(event.durationMs || 0) >= 3000);
    const auth = last24h.filter((event) =>
      String(event.type || "").includes("auth") || String(event.type || "").includes("unauthorized"),
    );
    const sources = [...new Set(events.map((event) => event.source).filter(Boolean))]
      .sort((first, second) => first.localeCompare(second));
    return {
      total: events.length,
      last24h: last24h.length,
      last7d: last7d.length,
      errors: errors.length,
      slow: slow.length,
      auth: auth.length,
      sources,
      errorRate: last24h.length ? Math.round(errors.length / last24h.length * 100) : 0,
    };
  }, [events]);

  const visible = events.filter((event) =>
    (severity === "all" || event.severity === severity) &&
    (source === "all" || event.source === source),
  );
  const pagination = usePagination(visible);
  const latest = events[0];
  const health = latest && eventAge(latest.timestamp) <= 5 * 60 * 1000
    ? "ONLINE"
    : "CHECK";

  return (
    <div className="monitoring-hud">
      <header className="monitoring-head">
        <div>
          <p className="eyebrow">Internal telemetry</p>
          <h2>Мониторинг системы</h2>
          <small>Серверные, клиентские и Apps Script события · обновление каждые 30 секунд</small>
        </div>
        <div className={`hud-health ${health === "ONLINE" ? "online" : "check"}`}>
          <span />
          <strong>{health}</strong>
        </div>
      </header>
      {error && <p className="monitoring-error" role="alert">{error}</p>}
      <section className="hud-grid">
        <article className="hud-card primary"><span>Событий за 24 часа</span><strong>{summary.last24h}</strong><small>Всего в журнале: {summary.total}</small></article>
        <article className="hud-card danger"><span>Ошибки за 24 часа</span><strong>{summary.errors}</strong><small>Ошибка/критично · {summary.errorRate}% от событий</small></article>
        <article className="hud-card warning"><span>Медленные запросы</span><strong>{summary.slow}</strong><small>Дольше 3 секунд</small></article>
        <article className="hud-card"><span>Авторизация</span><strong>{summary.auth}</strong><small>401 / неудачная авторизация</small></article>
        <article className="hud-card"><span>За 7 дней</span><strong>{summary.last7d}</strong><small>Все уровни</small></article>
        <article className="hud-card"><span>Последний сигнал</span><strong>{latest ? parseDate(latest.timestamp)?.toLocaleTimeString("ru-RU") || "—" : "—"}</strong><small>{latest?.source || "Нет событий"}</small></article>
      </section>
      <div className="hud-controls">
        <label>Уровень<select value={severity} onChange={(event) => setSeverity(event.target.value)}>
          <option value="all">Все</option>
          {Object.entries(SEVERITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Источник<select value={source} onChange={(event) => setSource(event.target.value)}>
          <option value="all">Все</option>
          {summary.sources.map((item) => <option key={item} value={item}>{item}</option>)}
        </select></label>
        <button type="button" className="secondary-button" disabled={loading} onClick={load}>{loading ? "Обновление..." : "Обновить"}</button>
      </div>
      <section className="hud-events">
        {pagination.items.map((event) => (
          <article key={event.id} className={`hud-event ${event.severity}`}>
            <div className="hud-event-head">
              <span className="hud-severity">{SEVERITY_LABELS[event.severity] || event.severity}</span>
              <time>{parseDate(event.timestamp)?.toLocaleString("ru-RU") || "Время неизвестно"}</time>
            </div>
            <strong>{event.type || "Событие"} · {event.source || "unknown"}</strong>
            <p>{event.message || "Без сообщения"}</p>
            <small>
              {event.path ? `Путь: ${event.path} · ` : ""}
              {event.status ? `HTTP ${event.status} · ` : ""}
              {event.durationMs ? `${event.durationMs} ms · ` : ""}
              {event.username ? `Пользователь: ${event.username}` : "Система"}
            </small>
          </article>
        ))}
        {!visible.length && <p className="hud-empty">{loading ? "Загружаем..." : "Событий нет."}</p>}
      </section>
      <PaginationControls pagination={pagination} />
    </div>
  );
}
