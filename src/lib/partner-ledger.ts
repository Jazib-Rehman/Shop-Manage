import { Partner } from "@/models/Partner";
import { PartnerLedger } from "@/models/PartnerLedger";
import { Product } from "@/models/Product";
import { Purchase } from "@/models/Purchase";
import { Sale } from "@/models/Sale";
import { Trip } from "@/models/Trip";
import { defaultAllocations } from "./allocations";
import { unitSuffix } from "./calc";
import { purchaseFreightPerUnit } from "./freight";

type Alloc = { partnerId: string | null; qty: number };
type Share = { partnerId: string; percent: number };

function stamp(at?: Date) {
  return at ? { createdAt: at, updatedAt: at } : {};
}

function qtyNote(qty: number, unit?: "sqft" | "piece" | null) {
  const suffix = unit ? unitSuffix(unit) : "units";
  const n = unit === "piece" ? qty.toFixed(0) : qty.toFixed(2);
  return `${n} ${suffix}`;
}

/** Partner sale revenue + profit (after income %) → cash balance. */
export async function syncSaleLedger(input: {
  userId: string;
  saleId: string;
  productId: string;
  unitPrice: number;
  /** Actual sale profit per unit (sale.profit / sale.qty). */
  profitPerUnit: number;
  allocations: Alloc[];
  label: string;
  occurredAt?: Date;
}) {
  await PartnerLedger.deleteMany({
    saleId: input.saleId,
    type: { $in: ["sale_share", "sale_revenue"] },
    userId: input.userId,
  });

  const product = await Product.findOne({ _id: input.productId, userId: input.userId }).lean();
  const unit = product?.unit as "sqft" | "piece" | undefined;

  for (const a of input.allocations) {
    if (!a.partnerId || a.qty <= 0) continue;
    const partner = await Partner.findOne({ _id: a.partnerId, userId: input.userId }).lean();
    const incomePct = partner?.incomePercent ?? 100;
    const revenue = a.qty * input.unitPrice;
    const grossProfit = a.qty * input.profitPerUnit;
    const profitAmt = Math.max(0, grossProfit) * (incomePct / 100);

    if (revenue > 0) {
      await PartnerLedger.create({
        userId: input.userId,
        partnerId: a.partnerId,
        type: "sale_revenue",
        amount: revenue,
        qty: a.qty,
        saleId: input.saleId,
        productId: input.productId,
        note: `${input.label} · ${qtyNote(a.qty, unit)} · sold @ ${input.unitPrice}`,
        ...stamp(input.occurredAt),
      });
    }
    if (profitAmt > 0) {
      await PartnerLedger.create({
        userId: input.userId,
        partnerId: a.partnerId,
        type: "sale_share",
        amount: profitAmt,
        qty: a.qty,
        saleId: input.saleId,
        productId: input.productId,
        note: `${input.label} · ${qtyNote(a.qty, unit)} · profit ${grossProfit.toFixed(0)} × ${incomePct}%`,
        ...stamp(input.occurredAt),
      });
    }
  }
}

export async function clearSaleLedger(saleId: string, userId: string) {
  await PartnerLedger.deleteMany({
    saleId,
    type: { $in: ["sale_share", "sale_revenue"] },
    userId,
  });
}

/** Rebuild partner sale ledger rows from stored sale figures. */
export async function resyncMissingSaleLedgers(userId: string) {
  const sales = await Sale.find({ userId }).lean();
  for (const sale of sales) {
    const product = await Product.findOne({ _id: sale.productId, userId }).lean();
    if (!product) continue;
    const shares = (product.shares ?? []).map((s: { partnerId: unknown; percent: number }) => ({
      partnerId: String(s.partnerId),
      percent: s.percent,
    }));
    const allocations =
      sale.allocations?.length
        ? sale.allocations.map((a: { partnerId?: unknown; qty: number }) => ({
            partnerId: a.partnerId ? String(a.partnerId) : null,
            qty: Number(a.qty) || 0,
          }))
        : defaultAllocations(Number(sale.qty) || 0, { shares });
    if (!allocations.some((a) => a.partnerId && a.qty > 0)) continue;

    const qty = Number(sale.qty) || 0;
    const profitPerUnit = qty > 0 ? (Number(sale.profit) || 0) / qty : 0;
    await syncSaleLedger({
      userId,
      saleId: String(sale._id),
      productId: String(sale.productId),
      unitPrice: Number(sale.unitPrice) || 0,
      profitPerUnit,
      allocations,
      label: `${product.name} · ${product.dimension}`,
      occurredAt: sale.createdAt as Date,
    });
  }
}

/** Partner purchase (landed cost) → debit balance (partner's ownership share of the buy). */
export async function syncPurchaseLedger(input: {
  userId: string;
  purchaseId: string;
  productId: string;
  qty: number;
  unitCost: number;
  /** Trip freight per unit; included in landed purchase debit. */
  freightPerUnit?: number;
  shares: Share[];
  label: string;
  occurredAt?: Date;
}) {
  await PartnerLedger.deleteMany({
    purchaseId: input.purchaseId,
    type: { $in: ["purchase_share", "freight_share"] },
    userId: input.userId,
  });
  const landed = input.unitCost + (input.freightPerUnit ?? 0);
  const total = input.qty * landed;

  const product = await Product.findOne({ _id: input.productId, userId: input.userId }).lean();
  const unit = product?.unit as "sqft" | "piece" | undefined;

  for (const s of input.shares) {
    if (!s.partnerId || s.percent <= 0) continue;
    const qty = (s.percent / 100) * input.qty;
    const amount = (s.percent / 100) * total;
    if (amount <= 0) continue;
    await PartnerLedger.create({
      userId: input.userId,
      partnerId: s.partnerId,
      type: "purchase_share",
      amount,
      qty,
      purchaseId: input.purchaseId,
      productId: input.productId,
      note: `${input.label} · landed ${s.percent}% · ${qtyNote(qty, unit)}`,
      ...stamp(input.occurredAt),
    });
  }
}

export async function clearPurchaseLedger(purchaseId: string, userId: string) {
  await PartnerLedger.deleteMany({
    purchaseId,
    type: { $in: ["purchase_share", "freight_share"] },
    userId,
  });
}

/** Loss/surplus on shared stock → hits partner cash balance (after income %). */
export async function syncAdjustmentLedger(input: {
  userId: string;
  adjustmentId: string;
  productId: string;
  type: "loss" | "surplus";
  qty: number;
  unitCost: number;
  label: string;
  occurredAt?: Date;
}) {
  await PartnerLedger.deleteMany({
    stockAdjustmentId: input.adjustmentId,
    userId: input.userId,
  });

  const product = await Product.findOne({ _id: input.productId, userId: input.userId }).lean();
  if (!product) return;
  const unit = product.unit as "sqft" | "piece" | undefined;
  const shares = (product.shares ?? [])
    .map((s: { partnerId: unknown; percent: number }) => ({
      partnerId: String(s.partnerId),
      percent: Number(s.percent) || 0,
    }))
    .filter((s) => s.partnerId && s.percent > 0);

  const ledgerType = input.type === "loss" ? "loss_share" : "surplus_share";
  const value = input.qty * input.unitCost;

  for (const s of shares) {
    const partner = await Partner.findOne({ _id: s.partnerId, userId: input.userId }).lean();
    const incomePct = partner?.incomePercent ?? 100;
    const qty = (s.percent / 100) * input.qty;
    const amount = (s.percent / 100) * value * (incomePct / 100);
    if (amount <= 0) continue;
    await PartnerLedger.create({
      userId: input.userId,
      partnerId: s.partnerId,
      type: ledgerType,
      amount,
      qty,
      stockAdjustmentId: input.adjustmentId,
      productId: input.productId,
      note: `${input.label} · ${input.type} ${s.percent}% · ${qtyNote(qty, unit)} × ${incomePct}%`,
      ...stamp(input.occurredAt),
    });
  }
}

export async function clearAdjustmentLedger(adjustmentId: string, userId: string) {
  await PartnerLedger.deleteMany({ stockAdjustmentId: adjustmentId, userId });
}

/** Inventory ownership allotment → partner investment (stock × cost × share %). */
export async function syncOwnershipInvestment(userId: string, productId: string) {
  await PartnerLedger.deleteMany({
    userId,
    productId,
    type: "ownership_share",
  });

  const product = await Product.findOne({ _id: productId, userId }).lean();
  if (!product) return;

  const stock = Math.max(0, Number(product.stock) || 0);
  const cost = Math.max(0, Number(product.costPrice) || 0);
  if (stock <= 0 || cost <= 0) return;

  const unit = product.unit as "sqft" | "piece" | undefined;
  const label = `${product.name} · ${product.dimension}`;
  const shares = (product.shares ?? [])
    .map((s: { partnerId: unknown; percent: number }) => ({
      partnerId: String(s.partnerId),
      percent: Number(s.percent) || 0,
    }))
    .filter((s) => s.partnerId && s.percent > 0);

  for (const s of shares) {
    const qty = (s.percent / 100) * stock;
    const amount = qty * cost;
    if (amount <= 0) continue;
    await PartnerLedger.create({
      userId,
      partnerId: s.partnerId,
      type: "ownership_share",
      amount,
      qty,
      productId,
      note: `${label} · ownership ${s.percent}% · ${qtyNote(qty, unit)} @ cost`,
    });
  }
}

/** Rebuild purchase_share for one product from current stock ownership %. */
export async function syncProductPurchaseLedgers(userId: string, productId: string) {
  const product = await Product.findOne({ _id: productId, userId }).lean();
  if (!product) return;

  const shares = (product.shares ?? [])
    .map((s: { partnerId: unknown; percent: number }) => ({
      partnerId: String(s.partnerId),
      percent: Number(s.percent) || 0,
    }))
    .filter((s) => s.partnerId && s.percent > 0);
  const label = `${product.name} · ${product.dimension}`;
  const purchases = await Purchase.find({ userId, productId }).lean();

  if (!shares.length) {
    await PartnerLedger.deleteMany({
      userId,
      productId,
      type: { $in: ["purchase_share", "freight_share"] },
    });
    return;
  }

  const tripIds = [
    ...new Set(purchases.filter((p) => p.tripId).map((p) => String(p.tripId))),
  ];
  const trips = tripIds.length ? await Trip.find({ _id: { $in: tripIds } }).lean() : [];
  const tripById = new Map(trips.map((t) => [String(t._id), t]));

  for (const p of purchases) {
    const trip = p.tripId ? tripById.get(String(p.tripId)) : null;
    await syncPurchaseLedger({
      userId,
      purchaseId: String(p._id),
      productId,
      qty: p.qty,
      unitCost: Number(p.unitCost) || 0,
      freightPerUnit: purchaseFreightPerUnit(trip, product),
      shares,
      label,
      occurredAt: p.createdAt as Date,
    });
  }
}

/** Stock ownership change → rebalance purchases (affects balance) + stock allotment. */
export async function syncProductPartnerLedgers(userId: string, productId: string) {
  await syncProductPurchaseLedgers(userId, productId);
  await syncOwnershipInvestment(userId, productId);
}

