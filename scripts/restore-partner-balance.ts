/**
 * One-time: restore partner cash balance after stock-share edits.
 * Freezes purchase ownership on each Purchase doc, restores target balance.
 *
 *   npx tsx --env-file=.env scripts/restore-partner-balance.ts
 */
import { chronologicalBalance } from "../src/lib/partner-balance";
import { money } from "../src/lib/calc";
import { db } from "../src/lib/db";
import { Partner } from "../src/models/Partner";
import { PartnerLedger } from "../src/models/PartnerLedger";
import { Purchase } from "../src/models/Purchase";

/** Balance before stock % edits (sales+profit, landed buys, chrono). */
const TARGET_BALANCE: Record<string, number> = {
  "6a63988019c2fbb2386beb39": 162_915.9,
};

const RESET_NOTE = "Balance reset — stock share edits do not affect cash balance";

async function main() {
  await db();

  const purchases = await Purchase.find().lean();
  let frozen = 0;
  for (const p of purchases) {
    if (p.shares?.length) continue;
    const rows = await PartnerLedger.find({
      purchaseId: p._id,
      type: "purchase_share",
    }).lean();
    if (!rows.length) continue;
    const shares = rows
      .map((e) => ({
        partnerId: e.partnerId,
        percent: p.qty > 0 ? ((e.qty || 0) / p.qty) * 100 : 0,
      }))
      .filter((s) => s.percent > 0);
    if (!shares.length) continue;
    await Purchase.updateOne({ _id: p._id }, { $set: { shares } });
    frozen++;
  }
  console.log(`Frozen ownership on ${frozen} purchase(s)`);

  for (const [partnerId, target] of Object.entries(TARGET_BALANCE)) {
    const partner = await Partner.findById(partnerId).lean();
    if (!partner) {
      console.warn(`Partner ${partnerId} not found`);
      continue;
    }

    await PartnerLedger.deleteMany({
      partnerId,
      type: "adjustment",
      note: RESET_NOTE,
    });

    const entries = await PartnerLedger.find({ partnerId }).lean();
    const { balance } = chronologicalBalance(entries);
    const delta = target - balance;
    if (Math.abs(delta) < 0.01) {
      console.log(`${partner.name}: already ${money(balance)}`);
      continue;
    }

    await PartnerLedger.create({
      userId: partner.userId,
      partnerId,
      type: "adjustment",
      amount: delta,
      note: RESET_NOTE,
    });

    const after = chronologicalBalance(
      await PartnerLedger.find({ partnerId }).lean()
    );
    console.log(
      `${partner.name}: ${money(balance)} → ${money(after.balance)} (adjustment ${money(delta)})`
    );
  }

  console.log("Done.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
