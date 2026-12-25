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
    const error = new Error(payload?.error || `Ошибка сервера (${response.status})`);
    error.status = payload?.status || response.status;
    error.conflict = payload?.conflict || null;
    throw error;
  }
  return payload;
}
