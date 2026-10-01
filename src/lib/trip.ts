import { purchaseFreightPerUnit } from "@/lib/freight";
import { syncPurchaseLedger } from "@/lib/partner-ledger";
import { recalcProduct } from "@/lib/recalc-product";
import { PartnerLedger } from "@/models/PartnerLedger";
import { Product } from "@/models/Product";
import { Purchase } from "@/models/Purchase";
import { Trip } from "@/models/Trip";

/** Apply per-ton trip rates into product landed cost + partner ledgers. */
export async function recomputeTrip(tripId: string) {
  const trip = await Trip.findById(tripId);
  if (!trip) return;

  const lines = await Purchase.find({ tripId });

  const productIds = new Set(lines.map((l) => String(l.productId)));
  const products = await Product.find({ _id: { $in: [...productIds] } }).lean<{
    _id: unknown;
    name: string;
    dimension: string;
    sqFtPerTon?: number;
    tonsPerSqFt?: number;
    shares?: { partnerId: unknown; percent: number }[];
  }[]>();
  const productById = new Map(products.map((p) => [String(p._id), p]));
  for (const pid of productIds) await recalcProduct(pid);

  for (const line of lines) {
    const product = productById.get(String(line.productId));
    const docShares = (line.shares ?? [])
      .map((s) => ({
        partnerId: String(s.partnerId),
        percent: Number(s.percent) || 0,
      }))
      .filter((s) => s.partnerId && s.percent > 0);
    const existing = await PartnerLedger.find({
      purchaseId: String(line._id),
      type: "purchase_share",
    }).lean();
    const shares = (
      docShares.length
        ? docShares
        : existing.length
          ? existing.map((e) => ({
              partnerId: String(e.partnerId),
              percent: line.qty > 0 ? ((e.qty || 0) / line.qty) * 100 : 0,
            }))
          : (product?.shares ?? []).map((s) => ({
              partnerId: String(s.partnerId),
              percent: s.percent,
            }))
    ).filter((s) => s.partnerId && s.percent > 0);
    const label = product ? `${product.name} · ${product.dimension}` : "Trip line";
    await syncPurchaseLedger({
      userId: String(trip.userId),
      purchaseId: String(line._id),
      productId: String(line.productId),
      qty: line.qty,
      unitCost: line.unitCost,
      freightPerUnit: purchaseFreightPerUnit(trip, product),
      shares,
      label,
      occurredAt: line.createdAt as Date,
    });
  }
}
