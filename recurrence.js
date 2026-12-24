// Datas são sempre texto "AAAA-MM-DD".
export const UNITS = ["day", "week", "month"];

export function localToday(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function isDate(value) {
  if (typeof value !== "string" || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const addDays = (date, count) => new Date(Date.parse(date + "T00:00:00Z") + count * 86_400_000).toISOString().slice(0, 10);

function add(start, unit, amount) {
  const [y, m, d] = start.split("-").map(Number);
  if (unit === "month") {
    const lastDay = new Date(Date.UTC(y, m + amount, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + amount, Math.min(d, lastDay))).toISOString().slice(0, 10);
  }
  return addDays(start, unit === "week" ? amount * 7 : amount);
}

// Primeira ocorrência depois de `after`. Conta sempre a partir de `start`,
// para que "todo dia 31" volte ao 31 depois de um mês curto.
export function nextDue(start, unit, every, after) {
  let n = 1;
  let date = add(start, unit, every);
  while (date <= after) date = add(start, unit, every * ++n);
  return date;
}
