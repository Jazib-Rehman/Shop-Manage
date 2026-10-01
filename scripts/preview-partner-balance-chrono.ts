/**
 * READ-ONLY chronological partner balance preview.
 *
 * Model:
 *  - Sale of partner qty → + sale revenue (ignore customer paid/due)
 *  - Purchase/freight for partner ownership → spend from balance first;
 *    if balance is short, the rest is new capital investment
 *  - Final "balance" = unused sale proceeds still available to reinvest
 *
 *   npx tsx --env-file=.env scripts/preview-partner-balance-chrono.ts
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

function rateOf(p?: { sqFtPerTon?: number; tonsPerSqFt?: number }) {
  return Number(p?.sqFtPerTon ?? p?.tonsPerSqFt) || 0;
}

function productShares(product: {
  shares?: { partnerId?: unknown; percent: number }[];
}) {
  return (product.shares ?? [])
    .map((s) => ({
      partnerId: String(s.partnerId),
      percent: Number(s.percent) || 0,
    }))
    .filter((s) => s.partnerId && s.percent > 0);
}

type Ev =
  | {
      at: number;
      kind: "purchase";
      partnerId: string;
      amount: number;
      label: string;
    }
  | {
      at: number;
      kind: "sale";
      partnerId: string;
      revenue: number;
      grossProfit: number;
      incomePercent: number;
      label: string;
    };

async function main() {
  await db();

  const [partners, products, sales, purchases, trips] = await Promise.all([
    Partner.find().lean(),
    Product.find().lean(),
    Sale.find().lean(),
    Purchase.find().lean(),
    Trip.find().lean(),
  ]);

  const productById = new Map(products.map((p) => [String(p._id), p]));
  const tripById = new Map(trips.map((t) => [String(t._id), t]));
  const partnerById = new Map(
    partners.map((p) => [
      String(p._id),
      { name: p.name as string, incomePercent: (p.incomePercent as number) ?? 100 },
    ])
  );

  const events: Ev[] = [];

  // Purchases → partner debit using current ownership % (best available)
  for (const p of purchases) {
    const product = productById.get(String(p.productId));
    if (!product) continue;
    const shares = productShares(product);
    if (!shares.length) continue;

    let freightPerUnit = 0;
    if (p.tripId) {
      const trip = tripById.get(String(p.tripId));
      if (trip) {
        freightPerUnit = freightPerSqFt(
          ratePerTon(trip.truckFare || 0, trip.loadingCost || 0, trip.unloadingCost || 0),
          rateOf(product)
        );
      }
    }

    const marble = (Number(p.qty) || 0) * (Number(p.unitCost) || 0);
    const freight = (Number(p.qty) || 0) * freightPerUnit;
    const landed = marble + freight;
    const at = new Date(p.createdAt as Date).getTime();

    for (const s of shares) {
      const amount = landed * (s.percent / 100);
      if (amount <= 0) continue;
      events.push({
        at,
        kind: "purchase",
        partnerId: s.partnerId,
        amount,
        label: `${product.name} · ${product.dimension} · buy ${s.percent}%`,
      });
    }
  }

  // Sales → partner credit = sale revenue for allocated qty (cash reuse number)
  for (const sale of sales) {
    const product = productById.get(String(sale.productId));
    if (!product) continue;
    const shares = productShares(product);
    const allocations =
      sale.allocations?.length
        ? sale.allocations.map((a: { partnerId?: unknown; qty: number }) => ({
            partnerId: a.partnerId ? String(a.partnerId) : null,
            qty: Number(a.qty) || 0,
          }))
        : defaultAllocations(Number(sale.qty) || 0, { shares });

    const qty = Number(sale.qty) || 0;
    const unitPrice = Number(sale.unitPrice) || 0;
    const profitPer = qty > 0 ? (Number(sale.profit) || 0) / qty : 0;
    const at = new Date(sale.createdAt as Date).getTime();

    for (const a of allocations) {
      if (!a.partnerId || a.qty <= 0) continue;
      if (!partnerById.has(a.partnerId)) continue;
      events.push({
        at,
        kind: "sale",
        partnerId: a.partnerId,
        revenue: a.qty * unitPrice,
        grossProfit: a.qty * profitPer,
        incomePercent: partnerById.get(a.partnerId)!.incomePercent,
        label: `${product.name} · ${product.dimension} · sale`,
      });
    }
  }

  events.sort((a, b) => a.at - b.at || (a.kind === "purchase" ? -1 : 1));

  type State = {
    name: string;
    balance: number;
    capital: number;
    salesIn: number;
    spentFromSales: number;
    saleProfit: number;
  };

  const state = new Map<string, State>();
  for (const [id, p] of partnerById) {
    state.set(id, {
      name: p.name,
      balance: 0,
      capital: 0,
      salesIn: 0,
      spentFromSales: 0,
      saleProfit: 0,
    });
  }

  // Variant A: credit full sale revenue; purchases draw balance then capital
  for (const e of events) {
    const s = state.get(e.partnerId);
    if (!s) continue;
    if (e.kind === "sale") {
      s.balance += e.revenue;
      s.salesIn += e.revenue;
      s.saleProfit += Math.max(0, e.grossProfit) * (e.incomePercent / 100);
      continue;
    }
    const cost = e.amount;
    const fromBal = Math.min(s.balance, cost);
    s.balance -= fromBal;
    s.spentFromSales += fromBal;
    s.capital += cost - fromBal;
  }

  // Stock investment snapshot (owned qty × landed)
  const stockInv = new Map<string, number>();
  for (const product of products) {
    const stock = Math.max(0, Number(product.stock) || 0);
    const cost = Number(product.costPrice) || 0;
    for (const sh of productShares(product)) {
      stockInv.set(
        sh.partnerId,
        (stockInv.get(sh.partnerId) || 0) + stock * (sh.percent / 100) * cost
      );
    }
  }

  console.log("READ-ONLY chronological partner balance");
  console.log("Sales credit full partner revenue (ignore customer dues).");
  console.log("Purchases+freight spend balance first; remainder = capital investment.\n");

  for (const [id, s] of state) {
    const stock = stockInv.get(id) || 0;
    // Alternate views often requested
    const balSalesMinusAllBuys = s.salesIn - (s.capital + s.spentFromSales);
    const balSalesPlusProfitMinusBuys =
      s.salesIn + s.saleProfit - (s.capital + s.spentFromSales);
    const balSalesOnlyAfterReuse = s.balance;
    const balRevenueTimesIncomePlusProfit =
      s.salesIn * ((partnerById.get(id)?.incomePercent ?? 100) / 100) + s.saleProfit;
    const balSalesMinusBuysPlusStock =
      s.salesIn - (s.capital + s.spentFromSales) + stock;

    console.log(`${s.name}`);
    console.log("─".repeat(72));
    console.log(`  Capital invested (buys not covered by prior sales)  ${money(s.capital)}`);
    console.log(`  Sale proceeds in                                   ${money(s.salesIn)}`);
    console.log(`  Reinvested from sales                              ${money(s.spentFromSales)}`);
    console.log(`  Sale profit (after income %, informational)        ${money(s.saleProfit)}`);
    console.log(`  Stock still held (ownership × landed)              ${money(stock)}`);
    console.log("");
    console.log(`  ★ Balance (sales unused after reinvest)            ${money(balSalesOnlyAfterReuse)}`);
    console.log(`  · Alt: sales − all buys                            ${money(balSalesMinusAllBuys)}`);
    console.log(`  · Alt: sales + profit − all buys                   ${money(balSalesPlusProfitMinusBuys)}`);
    console.log(`  · Alt: sales − buys + stock held                   ${money(balSalesMinusBuysPlusStock)}`);
    console.log(
      `  · Alt: (sales × income%) + profit                 ${money(balRevenueTimesIncomePlusProfit)}`
    );
    console.log("");
  }

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
