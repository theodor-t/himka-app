"use client";

import { useEffect } from "react";
import { reportMonitoringEvent } from "./lib/monitoring-client.mjs";

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    reportMonitoringEvent({
      severity: "critical",
      source: "client",
      type: "react_error",
      message: error?.message || "React render error",
      path: window.location.pathname,
      metadata: { stack: String(error?.stack || "").slice(0, 3000) },
    });
  }, [error]);

  return (
    <main className="auth-screen">
      <section className="auth-card">
        <h1>Произошла ошибка приложения</h1>
        <p>Обновите страницу или попробуйте снова.</p>
        <button className="primary-button" type="button" onClick={() => reset()}>
          Повторить
        </button>
      </section>
    </main>
  );
}
