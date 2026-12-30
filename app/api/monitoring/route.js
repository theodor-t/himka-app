import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getUserRole, SESSION_COOKIE, verifySessionToken } from "../../lib/auth";

const getConfig = () => {
  const scriptUrl = process.env.GOOGLE_SCRIPT_URL;
  const apiKey = process.env.GOOGLE_SCRIPT_API_KEY;
  if (!scriptUrl || !apiKey) throw new Error("Google database is not configured");
  return { scriptUrl, apiKey };
};

function authorized(username, role) {
  return Boolean(username && ["admin", "manager"].includes(role));
}

async function forward(url, options = {}) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "follow",
    ...options,
  });
  const body = await response.text();
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error("Google returned a non-JSON monitoring response");
  }
  if (payload.status >= 400 || payload.error) {
    throw new Error(payload.error || "Monitoring API failed");
  }
  return payload;
}

export async function GET() {
  try {
    const username = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
    const role = getUserRole(username);
    if (!authorized(username, role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { scriptUrl, apiKey } = getConfig();
    const url = new URL(scriptUrl);
    url.searchParams.set("key", apiKey);
    url.searchParams.set("action", "listMonitoringEvents");
    const payload = await forward(url);
    return NextResponse.json({ events: Array.isArray(payload.events) ? payload.events : [] });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const username = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
    const role = getUserRole(username);
    if (!authorized(username, role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    let event;
    try {
      event = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid monitoring event" }, { status: 400 });
    }
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      return NextResponse.json({ error: "Invalid monitoring event" }, { status: 400 });
    }
    const { scriptUrl, apiKey } = getConfig();
    const url = new URL(scriptUrl);
    url.searchParams.set("key", apiKey);
    url.searchParams.set("action", "recordMonitoringEvent");
    const payload = await forward(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...event,
        id: event.id || `monitor:${crypto.randomUUID()}`,
        timestamp: event.timestamp || new Date().toISOString(),
        username: event.username || username,
      }),
    });
    return NextResponse.json(payload);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
