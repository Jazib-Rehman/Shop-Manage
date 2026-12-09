/**
 * Backfill partner purchase_share debits from product ownership (landed cost).
 *
 *   npm run resync-purchase-ledger
 */
import { db } from "../src/lib/db";
import { syncPurchaseLedger } from "../src/lib/partner-ledger";
import { purchaseFreightPerUnit } from "../src/lib/freight";
import { Product } from "../src/models/Product";
import { Purchase } from "../src/models/Purchase";
import { Trip } from "../src/models/Trip";

async function main() {
  await db();

  const purchases = await Purchase.find().lean();
  const products = await Product.find().lean();
  const productById = new Map(products.map((p) => [String(p._id), p]));

  const tripIds = [
    ...new Set(
      purchases.filter((p) => p.tripId).map((p) => String(p.tripId))
    ),
  ];
  const trips = tripIds.length
    ? await Trip.find({ _id: { $in: tripIds } }).lean()
    : [];
  const tripById = new Map(trips.map((t) => [String(t._id), t]));

  let synced = 0;
  let skipped = 0;

  for (const p of purchases) {
    const product = productById.get(String(p.productId));
    if (!product) {
      skipped++;
      continue;
    }

    const shares = (product.shares ?? [])
      .map((s: { partnerId?: unknown; percent: number }) => ({
        partnerId: String(s.partnerId),
        percent: Number(s.percent) || 0,
      }))
      .filter((s: { partnerId: string; percent: number }) => s.partnerId && s.percent > 0);

    if (!shares.length) {
      skipped++;
      continue;
    }

    const trip = p.tripId ? tripById.get(String(p.tripId)) : null;
    const freightPerUnit = purchaseFreightPerUnit(trip, product);
    const landed = (Number(p.unitCost) || 0) + freightPerUnit;

    await syncPurchaseLedger({
      userId: String(p.userId),
      purchaseId: String(p._id),
      productId: String(product._id),
      qty: p.qty,
      unitCost: Number(p.unitCost) || 0,
      freightPerUnit,
      shares,
      label: `${product.name} · ${product.dimension}`,
      occurredAt: p.createdAt as Date,
    });
    synced++;
    console.log(
      `  ${product.name} · ${product.dimension}: ${p.qty} @ ${landed.toFixed(2)} landed → ${shares.length} partner(s)`
    );
  }

  console.log(`Done. Synced ${synced}, skipped ${skipped}.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
