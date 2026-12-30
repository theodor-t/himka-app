import { parseDate } from "./format.mjs";

function localDateKey(value) {
  const date = parseDate(value);
  if (!date) return "";
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function matchesOrderDate(value, orderTab, selectedDate, todayDateKey) {
  const targetDate = selectedDate || (orderTab === "today" ? todayDateKey : "");
  return !targetDate || localDateKey(value) === targetDate;
}
