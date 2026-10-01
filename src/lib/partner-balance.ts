type Entry = { type: string; amount: number; createdAt: Date | string };

const SKIP = new Set(["investment", "ownership_share", "freight_share"]);
const CREDIT = new Set(["sale_revenue", "sale_share", "surplus_share", "adjustment"]);
const POOL_DEBIT = new Set(["purchase_share"]);

/** Sales pool first; purchases spend pool, remainder = capital. Payouts/loss reduce pool. */
export function chronologicalBalance(entries: Entry[]) {
  const sorted = [...entries]
    .filter((e) => !SKIP.has(e.type))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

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
