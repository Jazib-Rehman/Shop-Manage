/** Tons for a line: sq ft ÷ (sq ft per ton). e.g. 1909 ft ÷ 5000 ft/ton = 0.3818 t */
export function lineTons(qty: number, sqFtPerTon: number) {
  const rate = Number(sqFtPerTon) || 0;
  return rate > 0 ? (Number(qty) || 0) / rate : 0;
}

/** Combined Rs/ton (truck + loading + unloading). */
export function ratePerTon(truckFare: number, loadingCost: number, unloadingCost: number) {
  return (Number(truckFare) || 0) + (Number(loadingCost) || 0) + (Number(unloadingCost) || 0);
}

/** Line freight total = rate/ton × line tons. */
export function freightShare(perTon: number, itemTons: number) {
  return (Number(perTon) || 0) * (Number(itemTons) || 0);
}

/** Freight Rs per sq ft = rate/ton ÷ sq ft per ton. */
export function freightPerSqFt(perTon: number, sqFtPerTon: number) {
  const rate = Number(sqFtPerTon) || 0;
  return rate > 0 ? (Number(perTon) || 0) / rate : 0;
}

function sqFtPerTonOf(p?: { sqFtPerTon?: number; tonsPerSqFt?: number } | null) {
  return Number(p?.sqFtPerTon ?? p?.tonsPerSqFt) || 0;
}

/** Trip freight per unit for a purchase line (marble + freight = landed). */
export function purchaseFreightPerUnit(
  trip: { truckFare?: number; loadingCost?: number; unloadingCost?: number } | null | undefined,
  product: { sqFtPerTon?: number; tonsPerSqFt?: number } | null | undefined
) {
  if (!trip) return 0;
  return freightPerSqFt(
    ratePerTon(trip.truckFare || 0, trip.loadingCost || 0, trip.unloadingCost || 0),
    sqFtPerTonOf(product)
  );
}
