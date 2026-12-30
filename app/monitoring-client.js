"use client";

import { useEffect } from "react";
import { reportMonitoringEvent } from "./lib/monitoring-client.mjs";

export default function MonitoringClient() {
  useEffect(() => {
    const onError = (event) => {
      reportMonitoringEvent({
        severity: "error",
        source: "client",
        type: "window_error",
        message: event.message || "Window error",
        metadata: {
          filename: event.filename,
          line: event.lineno,
          column: event.colno,
          stack: String(event.error?.stack || "").slice(0, 3000),
        },
      });
    };
    const onUnhandled = (event) => {
      const reason = event.reason;
      reportMonitoringEvent({
        severity: "error",
        source: "client",
        type: "unhandled_rejection",
        message: reason?.message || String(reason || "Unhandled rejection"),
        metadata: { stack: String(reason?.stack || "").slice(0, 3000) },
      });
    };
    const heartbeat = () => {
      reportMonitoringEvent({
        severity: "info",
        source: "client",
        type: "client_heartbeat",
        message: "Client application is active",
        metadata: {
          userAgent: navigator.userAgent,
          viewport: `${window.innerWidth}x${window.innerHeight}`,
        },
      });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandled);
    heartbeat();
    const timer = window.setInterval(heartbeat, 5 * 60 * 1000);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandled);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
