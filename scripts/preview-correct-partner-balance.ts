/**
 * READ-ONLY: chronological partner balance (reuse sales for later buys).
 * Customer paid/due ignored. Purchase ownership = current product.shares.
 */
import { defaultAllocations } from "../src/lib/allocations";
import { freightPerSqFt, ratePerTon } from "../src/lib/freight";
import { db } from "../src/lib/db";
import { money } from "../src/lib/calc";
import { Partner } from "../src/models/Partner";
import { Product } from "../src/models/Product";
import { Purchase } from "../src/models/Purchase";
import { Sale } from "../src/models/Sale";
import { Trip } from "../src/models/Trip";

const PARTNER_ID = "6a63988019c2fbb2386beb39";

function rateOf(p?: { sqFtPerTon?: number; tonsPerSqFt?: number }) {
  return Number(p?.sqFtPerTon ?? p?.tonsPerSqFt) || 0;
}

function sharesOf(p: { shares?: { partnerId?: unknown; percent: number }[] }) {
  return (p.shares ?? [])
    .map((s) => ({ partnerId: String(s.partnerId), percent: Number(s.percent) || 0 }))
    .filter((s) => s.partnerId && s.percent > 0);
}

type Ev = { at: number; kind: "buy" | "sale"; amount: number };

function run(events: Ev[]) {
  const sorted = [...events].sort(
    (a, b) => a.at - b.at || (a.kind === "buy" ? -1 : 1)
  );
  let balance = 0;
  let capital = 0;
  let salesIn = 0;
  let spentFromSales = 0;
  let buys = 0;
  for (const e of sorted) {
    if (e.kind === "sale") {
      balance += e.amount;
      salesIn += e.amount;
    } else {
      buys += e.amount;
      const from = Math.min(balance, e.amount);
      balance -= from;
      spentFromSales += from;
      capital += e.amount - from;
    }
  }
  return { balance, capital, salesIn, spentFromSales, buys };
}

async function main() {
  await db();
  const partner = await Partner.findById(PARTNER_ID).lean();
  if (!partner) throw new Error("Partner not found");
  const incomePct = (partner.incomePercent ?? 100) / 100;

  const [products, sales, purchases, trips] = await Promise.all([
    Product.find().lean(),
    Sale.find().lean(),
    Purchase.find().lean(),
    Trip.find().lean(),
  ]);
  const productById = new Map(products.map((p) => [String(p._id), p]));
  const tripById = new Map(trips.map((t) => [String(t._id), t]));

  function buyEvents(includeFreight: boolean): Ev[] {
    const out: Ev[] = [];
    for (const p of purchases) {
      const product = productById.get(String(p.productId));
      if (!product) continue;
      const sh = sharesOf(product).find((s) => s.partnerId === PARTNER_ID);
      if (!sh) continue;
      let frt = 0;
      if (includeFreight && p.tripId) {
        const trip = tripById.get(String(p.tripId));
        if (trip) {
          frt = freightPerSqFt(
            ratePerTon(trip.truckFare || 0, trip.loadingCost || 0, trip.unloadingCost || 0),
            rateOf(product)
          );
        }
      }
      const amount =
        (Number(p.qty) || 0) *
        ((Number(p.unitCost) || 0) + frt) *
        (sh.percent / 100);
      if (amount <= 0) continue;
      out.push({ at: new Date(p.createdAt as Date).getTime(), kind: "buy", amount });
    }
    return out;
  }

  function saleEvents(mode: "revenue" | "revenue+profit"): Ev[] {
    const out: Ev[] = [];
    for (const sale of sales) {
      const product = productById.get(String(sale.productId));
      if (!product) continue;
      const shares = sharesOf(product);
      const allocs = sale.allocations?.length
        ? sale.allocations.map((a: { partnerId?: unknown; qty: number }) => ({
            partnerId: a.partnerId ? String(a.partnerId) : null,
            qty: Number(a.qty) || 0,
          }))
        : defaultAllocations(Number(sale.qty) || 0, { shares });
      const qty = Number(sale.qty) || 0;
      const profitPer = qty > 0 ? (Number(sale.profit) || 0) / qty : 0;
      const at = new Date(sale.createdAt as Date).getTime();
      for (const a of allocs) {
        if (a.partnerId !== PARTNER_ID || a.qty <= 0) continue;
        let amount = a.qty * (Number(sale.unitPrice) || 0);
        if (mode === "revenue+profit") {
          amount += Math.max(0, a.qty * profitPer) * incomePct;
        }
        out.push({ at, kind: "sale", amount });
      }
    }
    return out;
  }

  const variants = [
    { name: "A) sales revenue · buys marble+freight", buys: buyEvents(true), sales: saleEvents("revenue") },
    { name: "B) sales revenue · buys marble only", buys: buyEvents(false), sales: saleEvents("revenue") },
    { name: "C) sales+profit · buys marble+freight", buys: buyEvents(true), sales: saleEvents("revenue+profit") },
    { name: "D) sales+profit · buys marble only", buys: buyEvents(false), sales: saleEvents("revenue+profit") },
  ];

  console.log(`Partner: ${partner.name} · income ${partner.incomePercent ?? 100}%`);
  console.log("Method: chronological — sales credit pool; buys spend pool first; rest = capital");
  console.log("Customer dues ignored.\n");

  for (const v of variants) {
    const r = run([...v.buys, ...v.sales]);
    console.log(v.name);
    console.log(`  AVAILABLE BALANCE  ${money(r.balance)}`);
    console.log(`  capital invested   ${money(r.capital)}`);
    console.log(`  sales credited     ${money(r.salesIn)}`);
    console.log(`  spent from sales   ${money(r.spentFromSales)}`);
    console.log(`  total buys charged ${money(r.buys)}`);
    console.log("");
  }

  // Recommended = B or D based on prior ~190640 target; print exact cents for B and D
  const b = run([...buyEvents(false), ...saleEvents("revenue")]);
  const d = run([...buyEvents(false), ...saleEvents("revenue+profit")]);
  console.log("─".repeat(60));
  console.log(`PRIMARY (sales number reused, marble buys only): ${b.balance}`);
  console.log(`ALT     (sales+profit reused, marble buys only): ${d.balance}`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
