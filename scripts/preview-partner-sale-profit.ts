/**
 * Dry-run: recompute partner sale profit from sales (+ cost context).
 * Does NOT write to the database.
 *
 *   npx tsx --env-file=.env scripts/preview-partner-sale-profit.ts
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

type PartnerAgg = {
  name: string;
  incomePercent: number;
  salesCount: number;
  qty: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  saleProfit: number; // after income %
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
      {
        name: p.name as string,
        incomePercent: (p.incomePercent as number) ?? 100,
      },
    ])
  );

  // Context: partner share of purchase marble + freight (not written, just shown)
  const purchaseCtx = new Map<
    string,
    { buy: number; freight: number; lines: number }
  >();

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

    for (const s of shares) {
      const cur = purchaseCtx.get(s.partnerId) || { buy: 0, freight: 0, lines: 0 };
      cur.buy += marble * (s.percent / 100);
      cur.freight += freight * (s.percent / 100);
      cur.lines += 1;
      purchaseCtx.set(s.partnerId, cur);
    }
  }

  const agg = new Map<string, PartnerAgg>();
  for (const [id, p] of partnerById) {
    agg.set(id, {
      name: p.name,
      incomePercent: p.incomePercent,
      salesCount: 0,
      qty: 0,
      revenue: 0,
      cogs: 0,
      grossProfit: 0,
      saleProfit: 0,
    });
  }

  let salesUsed = 0;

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

    const partnerAllocs = allocations.filter((a) => a.partnerId && a.qty > 0);
    if (!partnerAllocs.length) continue;

    const qty = Number(sale.qty) || 0;
    const unitPrice = Number(sale.unitPrice) || 0;
    // Recorded sale figures (landed cost already baked into costTotal / profit)
    const profitPerUnit = qty > 0 ? (Number(sale.profit) || 0) / qty : 0;
    const costPerUnit = qty > 0 ? (Number(sale.costTotal) || 0) / qty : 0;

    salesUsed++;

    for (const a of partnerAllocs) {
      const pid = a.partnerId!;
      const partner = partnerById.get(pid);
      if (!partner) continue;
      const row = agg.get(pid);
      if (!row) continue;

      const revenue = a.qty * unitPrice;
      const cogs = a.qty * costPerUnit;
      const gross = a.qty * profitPerUnit;
      const credited = Math.max(0, gross) * (partner.incomePercent / 100);

      row.salesCount += 1;
      row.qty += a.qty;
      row.revenue += revenue;
      row.cogs += cogs;
      row.grossProfit += gross;
      row.saleProfit += credited;
    }
  }

  console.log("READ-ONLY preview — nothing written to DB\n");
  console.log(`Sales with partner share: ${salesUsed}`);
  console.log(`Purchases linked to trips: ${purchases.filter((p) => p.tripId).length}/${purchases.length}`);
  console.log("─".repeat(78));

  for (const [id, row] of agg) {
    const ctx = purchaseCtx.get(id) || { buy: 0, freight: 0, lines: 0 };
    console.log(`\n${row.name} · income ${row.incomePercent}%`);
    console.log(`  Purchase context (ownership share of buys)`);
    console.log(`    Marble cost     ${money(ctx.buy)}`);
    console.log(`    Trip freight    ${money(ctx.freight)}`);
    console.log(`    Landed buys     ${money(ctx.buy + ctx.freight)}  (${ctx.lines} lines)`);
    console.log(`  Sale profit (from sale records)`);
    console.log(`    Partner qty     ${row.qty.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`);
    console.log(`    Sale lines      ${row.salesCount}`);
    console.log(`    Revenue         ${money(row.revenue)}`);
    console.log(`    COGS (landed)   ${money(row.cogs)}`);
    console.log(`    Gross profit    ${money(row.grossProfit)}  (= revenue − COGS)`);
    console.log(`    Sale profit ★   ${money(row.saleProfit)}  (= gross × ${row.incomePercent}% income)`);
  }

  console.log("\n" + "─".repeat(78));
  const total = [...agg.values()].reduce((s, r) => s + r.saleProfit, 0);
  console.log(`All partners · total sale profit (after income %): ${money(total)}`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
