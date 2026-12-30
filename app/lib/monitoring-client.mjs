export function reportMonitoringEvent(event) {
  const body = JSON.stringify({
    ...event,
    timestamp: event.timestamp || new Date().toISOString(),
    path: event.path || (typeof window !== "undefined" ? window.location.pathname : ""),
  });
  if (typeof navigator !== "undefined" && navigator.sendBeacon) {
    const blob = new Blob([body], { type: "application/json" });
    navigator.sendBeacon("/api/monitoring", blob);
    return;
  }
  void fetch("/api/monitoring", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}
