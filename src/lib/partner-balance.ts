type Entry = { type: string; amount: number; createdAt?: Date | string };

export const PARTNER_CAPITAL = 900_000;

/** Live stock allotment = Σ (stock × costPrice × partner share %). */
export function partnerStockValue(
  products: { stock: number; costPrice: number; shares?: { partnerId: string; percent: number }[] }[],
  partnerId: string
) {
  let stock = 0;
  for (const p of products) {
    const pct = (p.shares ?? []).find((s) => s.partnerId === partnerId)?.percent ?? 0;
    if (!(pct > 0) || !(p.stock > 0)) continue;
    stock += (pct / 100) * p.stock * (Number(p.costPrice) || 0);
  }
  return stock;
}

/** Balance = 900,000 − stock + profit − loss − payouts (all-time). */
export function partnerCashBalance(entries: Entry[], stockOverride?: number) {
  let stock = 0;
  let profit = 0;
  let loss = 0;
  let payout = 0;
  for (const e of entries) {
    if (e.type === "ownership_share" || e.type === "investment") stock += e.amount;
    else if (e.type === "sale_share") profit += e.amount;
    else if (e.type === "loss_share") loss += e.amount;
    else if (e.type === "payout") payout += e.amount;
  }
  if (stockOverride != null) stock = stockOverride;
  return {
    balance: PARTNER_CAPITAL - stock + profit - loss - payout,
    stock,
    profit,
    loss,
    payout,
  };
}

const SKIP = new Set(["investment", "ownership_share", "freight_share"]);
const CREDIT = new Set(["sale_revenue", "sale_share", "surplus_share", "adjustment"]);
const POOL_DEBIT = new Set(["purchase_share"]);

/** Sales pool first; purchases spend pool, remainder = capital. Payouts/loss reduce pool. */
export function chronologicalBalance(entries: Entry[]) {
  const sorted = [...entries]
    .filter((e) => !SKIP.has(e.type))
    .sort((a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime());

  let balance = 0;
  let capital = 0;
  for (const e of sorted) {
    if (CREDIT.has(e.type)) balance += e.amount;
    else if (POOL_DEBIT.has(e.type)) {
      const from = Math.min(balance, e.amount);
      balance -= from;
      capital += e.amount - from;
    } else balance -= e.amount;
  }
  return { balance, capital };
}
