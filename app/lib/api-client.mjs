export async function apiGet(path, options = {}) {
  const response = await fetch(path, {
    cache: "no-store",
    ...options,
  });
  return parseResponse(response);
}

export async function apiPost(path, body, options = {}) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: JSON.stringify(body),
    ...options,
  });
  return parseResponse(response);
}

export async function apiDelete(path, body, options = {}) {
  const response = await fetch(path, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...options,
  });
  return parseResponse(response);
}

async function parseResponse(response) {
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Некорректный ответ сервера (${response.status})`);
  }
  if (!response.ok || payload?.error) {
    const serverError = String(payload?.error || "");
    const friendlyError = serverError.includes("Invalid collection")
      ? "Google Apps Script нужно обновить до новой версии"
      : serverError || `Ошибка сервера (${response.status})`;
    const error = new Error(friendlyError);
    error.status = payload?.status || response.status;
    error.conflict = payload?.conflict || null;
    throw error;
  }
  return payload;
}
