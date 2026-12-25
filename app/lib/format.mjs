export function parseDate(value) {
  if (!value) return null;
  const eu = String(value).match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?$/);
  if (eu) {
    const [, day, month, year, hours = "0", minutes = "0"] = eu;
    const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes));
    return date.getFullYear() === Number(year) &&
      date.getMonth() === Number(month) - 1 &&
      date.getDate() === Number(day)
      ? date
      : null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function dateTimeText(value) {
  const date = parseDate(value);
  if (!date) return "";
  const pad = (number) => String(number).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function localDateTimeValue(value = new Date()) {
  const date = parseDate(value) || new Date(value);
  if (!date) return "";
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function amountToCents(value) {
  const amount = typeof value === "number" ? value : Number(value);
  return Number.isFinite(amount) ? Math.round((amount + Number.EPSILON) * 100) : 0;
}

export function centsToAmount(cents) {
  return Math.round(cents) / 100;
}

export function money(value) {
  const amount = centsToAmount(amountToCents(value));
  return `${amount.toLocaleString("ru-RU", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  })} MDL`;
}
