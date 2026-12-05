// Shared by the browser and the Worker: money maths, currencies, statuses.
// Pure functions only — no DOM, no fetch.

export const CURRENCIES = {
  LYD: { decimals: 3, symbol: "LYD", symbolAr: "د.ل" },
  USD: { decimals: 2, symbol: "USD", symbolAr: "دولار" },
  EUR: { decimals: 2, symbol: "EUR", symbolAr: "يورو" },
  GBP: { decimals: 2, symbol: "GBP", symbolAr: "جنيه" },
  AED: { decimals: 2, symbol: "AED", symbolAr: "د.إ" },
  TND: { decimals: 3, symbol: "TND", symbolAr: "د.ت" },
  EGP: { decimals: 2, symbol: "EGP", symbolAr: "ج.م" },
};

export function decimalsOf(cur) {
  return (CURRENCIES[cur] || { decimals: 2 }).decimals;
}

export function round(x, d) {
  const f = Math.pow(10, d);
  const n = Number(x) || 0;
  return Math.round((n + Math.sign(n) * Number.EPSILON) * f) / f;
}

export function num(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

/**
 * Totals for a document. The discount is taken off before tax and shared
 * across lines in proportion to their amount, so each line is taxed on
 * what the client actually pays for it.
 */
export function computeTotals(doc) {
  const d = decimalsOf(doc.currency);
  const lines = Array.isArray(doc.lines) ? doc.lines : [];
  const nets = lines.map((l) => round(num(l.qty) * num(l.price), d));
  const subtotal = round(nets.reduce((a, b) => a + b, 0), d);

  let discount = 0;
  const dv = Math.max(0, num(doc.discount_value));
  if (doc.discount_type === "pct") discount = round((subtotal * Math.min(dv, 100)) / 100, d);
  else discount = round(Math.min(dv, Math.max(subtotal, 0)), d);

  const factor = subtotal > 0 ? (subtotal - discount) / subtotal : 0;
  const byRate = new Map();
  lines.forEach((l, i) => {
    const rate = num(l.tax);
    if (!rate) return;
    const base = nets[i] * factor;
    const t = byRate.get(rate) || { rate, base: 0, amount: 0 };
    t.base += base;
    byRate.set(rate, t);
  });
  const taxes = [...byRate.values()]
    .sort((a, b) => a.rate - b.rate)
    .map((t) => ({ rate: t.rate, base: round(t.base, d), amount: round((t.base * t.rate) / 100, d) }));
  const tax = round(taxes.reduce((a, t) => a + t.amount, 0), d);
  const total = round(subtotal - discount + tax, d);
  return { nets, subtotal, discount, taxes, tax, total, decimals: d };
}

export function formatMoney(v, cur) {
  const d = decimalsOf(cur);
  return num(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function formatQty(v) {
  return num(v).toLocaleString("en-US", { maximumFractionDigits: 3 });
}

/** YYYY-MM-DD in a given IANA zone (defaults to Libya). */
export function todayIn(tz = "Africa/Tripoli") {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function addDays(iso, n) {
  const [y, m, d] = String(iso).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/**
 * What a document's status means right now.
 * invoices: draft | unpaid | partial | paid | overdue | void
 * quotes:   draft | sent | accepted | declined | converted | expired
 */
export function displayStatus(doc, paid, today) {
  if (doc.kind === "quote") {
    if (doc.status === "sent" && doc.due_date && doc.due_date < today) return "expired";
    return doc.status;
  }
  if (doc.status === "draft" || doc.status === "void") return doc.status;
  const total = num(doc.total);
  const d = decimalsOf(doc.currency);
  const balance = round(total - num(paid), d);
  if (balance <= 0 && total > 0) return "paid";
  if (total <= 0) return "paid";
  if (doc.due_date && doc.due_date < today) return "overdue";
  return num(paid) > 0 ? "partial" : "unpaid";
}

export function formatNumber(prefix, year, seq, pad, yearly) {
  const n = String(seq).padStart(Math.max(1, num(pad) || 1), "0");
  const p = prefix ? prefix + "-" : "";
  return yearly ? `${p}${year}-${n}` : `${p}${n}`;
}
