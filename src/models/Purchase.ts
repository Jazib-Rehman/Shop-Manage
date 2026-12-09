import { Schema, models, model, Types } from "mongoose";

const ShareSchema = new Schema(
  {
    partnerId: { type: Types.ObjectId, ref: "Partner", required: true },
    percent: { type: Number, required: true, min: 0, max: 100 },
  },
  { _id: false }
);

const PurchaseSchema = new Schema(
  {
    userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
    productId: { type: Types.ObjectId, ref: "Product", required: true },
    qty: { type: Number, required: true },
    unitCost: { type: Number, required: true },
    total: { type: Number, required: true },
    description: { type: String, default: "" },
    tripId: { type: Types.ObjectId, ref: "Trip", default: null },
    date: { type: Date, default: Date.now },
    /** Ownership % at buy time — used for balance, not changed when stock shares edit. */
    shares: { type: [ShareSchema], default: [] },
  },
  { timestamps: true }
);

if (models.Purchase) delete models.Purchase;

export const Purchase = model("Purchase", PurchaseSchema);
