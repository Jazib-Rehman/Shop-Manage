/**
 * Rebuild partner ledger from sales, purchases (landed), adjustments & ownership.
 * Keeps manual payout / adjustment / legacy investment rows.
 *
 *   npm run recalc-partner-balances
 */
import { defaultAllocations } from "../src/lib/allocations";
import { db } from "../src/lib/db";
import { money } from "../src/lib/calc";
import {
  syncAdjustmentLedger,
  syncOwnershipInvestment,
  syncPurchaseLedger,
  syncSaleLedger,
} from "../src/lib/partner-ledger";
import { chronologicalBalance } from "../src/lib/partner-balance";
import { purchaseFreightPerUnit } from "../src/lib/freight";
import { Partner } from "../src/models/Partner";
import { PartnerLedger } from "../src/models/PartnerLedger";
import { Product } from "../src/models/Product";
import { Purchase } from "../src/models/Purchase";
import { Sale } from "../src/models/Sale";
import { StockAdjustment } from "../src/models/StockAdjustment";
import { Trip } from "../src/models/Trip";

const DEBIT = new Set(["payout", "loss_share", "purchase_share"]);
const INVESTMENT = new Set(["investment", "ownership_share"]);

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

async function main() {
  await db();

  const removed = await PartnerLedger.deleteMany({ type: "freight_share" });
  if (removed.deletedCount) console.log(`Removed ${removed.deletedCount} legacy freight_share row(s)`);

  const [partners, products, sales, purchases, trips, adjustments] = await Promise.all([
    Partner.find().lean(),
    Product.find().lean(),
    Sale.find().lean(),
    Purchase.find().lean(),
    Trip.find().lean(),
    StockAdjustment.find().lean(),
  ]);

  const productById = new Map(products.map((p) => [String(p._id), p]));
  const tripById = new Map(trips.map((t) => [String(t._id), t]));

  console.log("1/4 Sales…");
  let saleN = 0;
  for (const s of sales) {
    const product = productById.get(String(s.productId));
    if (!product) continue;
    const shares = productShares(product);
    const allocations =
      s.allocations?.length
        ? s.allocations.map((a: { partnerId?: unknown; qty: number }) => ({
            partnerId: a.partnerId ? String(a.partnerId) : null,
            qty: Number(a.qty) || 0,
          }))
        : defaultAllocations(Number(s.qty) || 0, { shares });
    if (!allocations.some((a) => a.partnerId && a.qty > 0)) continue;
    const qty = Number(s.qty) || 0;
    await syncSaleLedger({
      userId: String(s.userId),
      saleId: String(s._id),
      productId: String(product._id),
      unitPrice: Number(s.unitPrice) || 0,
      profitPerUnit: qty > 0 ? (Number(s.profit) || 0) / qty : 0,
      allocations,
      label: `${product.name} · ${product.dimension}`,
      occurredAt: s.createdAt as Date,
    });
    saleN++;
  }
  console.log(`   ${saleN} sale(s) synced`);

  console.log("2/4 Purchases (landed)…");
  let buyN = 0;
  for (const p of purchases) {
    const product = productById.get(String(p.productId));
    if (!product) continue;
    const shares = productShares(product);
    if (!shares.length) {
      await PartnerLedger.deleteMany({
        purchaseId: p._id,
        type: { $in: ["purchase_share", "freight_share"] },
        userId: p.userId,
      });
      continue;
    }
    const trip = p.tripId ? tripById.get(String(p.tripId)) : null;
    await syncPurchaseLedger({
      userId: String(p.userId),
      purchaseId: String(p._id),
      productId: String(product._id),
      qty: p.qty,
      unitCost: Number(p.unitCost) || 0,
      freightPerUnit: purchaseFreightPerUnit(trip, product),
      shares,
      label: `${product.name} · ${product.dimension}`,
      occurredAt: p.createdAt as Date,
    });
    buyN++;
  }
  console.log(`   ${buyN} purchase(s) synced`);

  console.log("3/4 Stock adjustments…");
  let adjN = 0;
  for (const a of adjustments) {
    const product = productById.get(String(a.productId));
    if (!product || !productShares(product).length) continue;
    await syncAdjustmentLedger({
      userId: String(a.userId),
      adjustmentId: String(a._id),
      productId: String(product._id),
      type: a.type as "loss" | "surplus",
      qty: Number(a.qty) || 0,
      unitCost: Number(product.costPrice) || 0,
      label: `${product.name} · ${product.dimension}`,
      occurredAt: a.createdAt as Date,
    });
    adjN++;
  }
  console.log(`   ${adjN} adjustment(s)`);

  console.log("4/4 Ownership allotments…");
  let ownN = 0;
  for (const product of products) {
    if (!productShares(product).length) {
      await PartnerLedger.deleteMany({
        userId: product.userId,
        productId: product._id,
        type: "ownership_share",
      });
      continue;
    }
    await syncOwnershipInvestment(String(product.userId), String(product._id));
    ownN++;
  }
  console.log(`   ${ownN} product(s)`);

  console.log("\nPartner balances");
  console.log("─".repeat(72));
  for (const partner of partners) {
    const entries = await PartnerLedger.find({
      userId: partner.userId,
      partnerId: partner._id,
    }).lean();

    let credit = 0;
    let debit = 0;
    let invested = 0;
    const b: Record<string, number> = {};
    for (const e of entries) {
      b[e.type] = (b[e.type] || 0) + e.amount;
      if (INVESTMENT.has(e.type)) {
        invested += e.amount;
        continue;
      }
      if (DEBIT.has(e.type)) debit += e.amount;
      else credit += e.amount;
    }
    const { balance, capital } = chronologicalBalance(entries);
    console.log(
      `${partner.name} (${partner.incomePercent ?? 100}%)  balance ${money(balance)} · capital ${money(capital)}`
    );
    console.log(
      `  sales ${money(b.sale_revenue || 0)} · profit ${money(b.sale_share || 0)} · ` +
        `purchases ${money(b.purchase_share || 0)} · ` +
        `payouts ${money(b.payout || 0)} · stock ${money(invested)}`
    );
  }
  console.log("─".repeat(72));
  console.log("Done.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
