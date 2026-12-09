import type { Customer, Product, Sale, Purchase, SizeUnit } from "./types";

export const money = (n: number) =>
  `Rs ${n.toLocaleString("en-PK", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

const LAST_ENTRY_DATE = "sm-last-entry-date";

/** Local YYYY-MM-DD. */
export function ymd(d: Date | string = new Date()) {
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const x = d instanceof Date ? d : new Date(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

export function parseEntryDate(value?: string | null) {
  const s = value ? ymd(value) : ymd();
  const [y, m, day] = s.split("-").map(Number);
  if (!y || !m || !day) return new Date();
  return new Date(y, m - 1, day, 12, 0, 0);
}

export function lastEntryDate() {
  if (typeof window === "undefined") return ymd();
  return localStorage.getItem(LAST_ENTRY_DATE) || ymd();
}

export function rememberEntryDate(value: string) {
  if (typeof window === "undefined") return;
  localStorage.setItem(LAST_ENTRY_DATE, ymd(value));
}

function addDays(base: Date, n: number) {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

export function datePresets() {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const weekStart = addDays(today, -((today.getDay() + 6) % 7));
  const lastWeekStart = addDays(weekStart, -7);
  const lastWeekEnd = addDays(weekStart, -1);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const lastMonthEnd = addDays(monthStart, -1);
  const yearStart = new Date(today.getFullYear(), 0, 1);
  return [
    { id: "today", label: "Today", from: ymd(today), to: ymd(today) },
    { id: "week", label: "This week", from: ymd(weekStart), to: ymd(today) },
    { id: "lastWeek", label: "Last week", from: ymd(lastWeekStart), to: ymd(lastWeekEnd) },
    { id: "month", label: "This month", from: ymd(monthStart), to: ymd(today) },
    { id: "lastMonth", label: "Last month", from: ymd(lastMonthStart), to: ymd(lastMonthEnd) },
    { id: "30", label: "30 days", from: ymd(addDays(today, -29)), to: ymd(today) },
    { id: "year", label: "This year", from: ymd(yearStart), to: ymd(today) },
    { id: "all", label: "All time", from: "", to: "" },
  ] as const;
}

export type PeriodId = ReturnType<typeof datePresets>[number]["id"];

/** Inclusive YYYY-MM-DD window. Empty from/to = unbounded. */
export function inDateRange(iso: string, from = "", to = "") {
  const d = iso.slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

export type QtyUnit = SizeUnit | null | undefined;

/** "sq ft" | "piece" */
export function unitWord(unit?: QtyUnit, plural = false) {
  if (unit === "piece") return plural ? "pieces" : "piece";
  return "sq ft";
}

/** "ft" | "pc" — short suffix for "/ft" style labels */
export function unitShort(unit?: QtyUnit) {
  return unit === "piece" ? "pc" : "ft";
}

/** "pcs" | "sq ft" — quantity suffix */
export function unitSuffix(unit?: QtyUnit) {
  return unit === "piece" ? "pcs" : "sq ft";
}

export function pricePerLabel(unit?: QtyUnit) {
  return unit === "piece" ? "Price / piece" : "Price / ft";
}

export function costPerLabel(unit?: QtyUnit) {
  return unit === "piece" ? "Cost / piece" : "Cost / sq ft";
}

export function profitPerLabel(unit?: QtyUnit) {
  return unit === "piece" ? "Profit / piece" : "Profit / sq ft";
}

export function qtyLabel(unit?: QtyUnit) {
  return unit === "piece" ? "Qty (pieces)" : "Qty (sq ft)";
}

/** Format a quantity with the product's unit. */
export const qty = (n: number, unit?: QtyUnit) =>
  `${n.toLocaleString("en-PK", { maximumFractionDigits: 2 })} ${unitSuffix(unit)}`;

/** Alias — pass product.unit when known. */
export const sqft = (n: number, unit?: QtyUnit) => qty(n, unit);

export function calcStats(
  products: Product[],
  sales: Sale[],
  purchases: Purchase[],
  customers: Customer[] = []
) {
  const stockValue = products.reduce((s, p) => s + p.stock * p.costPrice, 0);
  const retailValue = products.reduce((s, p) => s + p.stock * p.sellPrice, 0);
  const revenue = sales.reduce((s, x) => s + x.total, 0);
  const cogs = sales.reduce((s, x) => s + x.costTotal, 0);
  const profit = sales.reduce((s, x) => s + x.profit, 0);
  const purchaseSpend = purchases.reduce((s, x) => s + x.total, 0);
  const lowStock = products.filter((p) => p.stock <= p.lowStockAt);
  const unitsInStock = products.reduce((s, p) => s + p.stock, 0);
  const outstanding = sales.filter((x) => x.paymentStatus !== "paid");
  const saleReceivables = outstanding.reduce(
    (s, x) => s + Math.max(0, x.total - (x.amountPaid || 0)),
    0
  );
  const arrears = customers.reduce((s, c) => s + Math.max(0, c.arrears || 0), 0);
  const receivables = saleReceivables + arrears;
  const collected = sales.reduce((s, x) => s + (x.amountPaid || 0), 0);

  return {
    stockValue,
    retailValue,
    revenue,
    cogs,
    profit,
    purchaseSpend,
    lowStock,
    unitsInStock,
    receivables,
    collected,
    unpaid: outstanding,
  };
}
