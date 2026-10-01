"use client";

import { useEffect, useMemo, useState } from "react";
import { inDateRange, money, sqft } from "@/lib/calc";
import type { PartnerLedgerEntry, Trip } from "@/lib/types";
import { useShop } from "@/lib/store";

const DEBIT = new Set(["payout", "loss_share", "purchase_share"]);
const INVEST = new Set(["investment", "ownership_share"]);

function sumType(entries: PartnerLedgerEntry[], type: string) {
  return entries.filter((e) => e.type === type).reduce((s, e) => s + e.amount, 0);
}

function ymd(d: Date) {
  const x = new Date(d);
  x.setHours(12, 0, 0, 0);
  return x.toISOString().slice(0, 10);
}

function addDays(base: Date, n: number) {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

function presets() {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const yearStart = new Date(today.getFullYear(), 0, 1);
  const weekStart = addDays(today, -((today.getDay() + 6) % 7));
  return [
    { id: "today", label: "Today", from: ymd(today), to: ymd(today) },
    { id: "week", label: "This week", from: ymd(weekStart), to: ymd(today) },
    { id: "month", label: "This month", from: ymd(monthStart), to: ymd(today) },
    { id: "30", label: "30 days", from: ymd(addDays(today, -29)), to: ymd(today) },
    { id: "year", label: "This year", from: ymd(yearStart), to: ymd(today) },
    { id: "all", label: "All time", from: "", to: "" },
  ] as const;
}

function Row({
  label,
  value,
  muted,
  strong,
}: {
  label: string;
  value: string;
  muted?: boolean;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 border-b border-zinc-100 py-3 last:border-0 ${
        strong ? "border-t border-zinc-200 bg-zinc-50 -mx-1 px-1 rounded-lg" : ""
      }`}
    >
      <span
        className={
          strong ? "text-base font-semibold text-zinc-900" : "text-base text-zinc-700"
        }
      >
        {label}
      </span>
      <span
        className={`tabular-nums tracking-tight ${
          strong
            ? "text-lg font-bold text-zinc-900"
            : muted
              ? "text-base font-medium text-zinc-600"
              : "text-base font-semibold text-zinc-900"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function fmtPeriod(from: string, to: string) {
  const opt: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
  if (from && to) {
    return `${new Date(from + "T12:00:00").toLocaleDateString(undefined, opt)} – ${new Date(to + "T12:00:00").toLocaleDateString(undefined, opt)}`;
  }
  if (from) return `From ${new Date(from + "T12:00:00").toLocaleDateString(undefined, opt)}`;
  if (to) return `Until ${new Date(to + "T12:00:00").toLocaleDateString(undefined, opt)}`;
  return "All time";
}

export default function ReportsPage() {
  const shop = useShop();
  const month = presets().find((p) => p.id === "month")!;
  const [from, setFrom] = useState(month.from);
  const [to, setTo] = useState(month.to);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [ledgers, setLedgers] = useState<Record<string, PartnerLedgerEntry[]>>({});

  useEffect(() => {
    fetch("/api/trips")
      .then((r) => (r.ok ? r.json() : []))
      .then(setTrips)
      .catch(() => setTrips([]));
  }, []);

  useEffect(() => {
    if (!shop.ready || !shop.partners.length) {
      setLedgers({});
      return;
    }
    let cancelled = false;
    Promise.all(
      shop.partners.map(async (p) => {
        const res = await fetch(`/api/partners/${p.id}/ledger`);
        if (!res.ok) return [p.id, [] as PartnerLedgerEntry[]] as const;
        const data = await res.json();
        return [p.id, (data.entries ?? []) as PartnerLedgerEntry[]] as const;
      })
    )
      .then((rows) => {
        if (cancelled) return;
        setLedgers(Object.fromEntries(rows));
      })
      .catch(() => {
        if (!cancelled) setLedgers({});
      });
    return () => {
      cancelled = true;
    };
  }, [shop.ready, shop.partners]);

  const r = useMemo(() => {
    const sales = shop.sales.filter((x) => inDateRange(x.date, from, to));
    const purchases = shop.purchases.filter((x) => inDateRange(x.date, from, to));
    const periodTrips = trips.filter((x) => inDateRange(x.date, from, to));
    const expenses = shop.expenses.filter((x) => inDateRange(x.spentAt || x.date, from, to));

    const revenue = sales.reduce((s, x) => s + x.total, 0);
    const cogs = sales.reduce((s, x) => s + x.costTotal, 0);
    const gross = sales.reduce((s, x) => s + x.profit, 0);
    const collected = sales.reduce((s, x) => s + (x.amountPaid || 0), 0);
    const due = sales.reduce((s, x) => s + Math.max(0, x.total - (x.amountPaid || 0)), 0);
    const qtySold = sales.reduce((s, x) => s + x.qty, 0);

    const purchaseSpend = purchases.reduce((s, x) => s + x.total, 0);
    const qtyBought = purchases.reduce((s, x) => s + x.qty, 0);

    const truck = periodTrips.reduce((s, t) => s + t.truckFare * t.tons, 0);
    const handling = periodTrips.reduce((s, t) => s + (t.loadingCost + t.unloadingCost) * t.tons, 0);
    const freight = periodTrips.reduce((s, t) => s + t.expensesTotal, 0);
    const tons = periodTrips.reduce((s, t) => s + t.tons, 0);

    const overhead = expenses.reduce((s, x) => s + x.amount, 0);
    const byCat = new Map<string, number>();
    for (const e of expenses) {
      byCat.set(e.category || "Other", (byCat.get(e.category || "Other") || 0) + e.amount);
    }
    const cats = [...byCat.entries()].sort((a, b) => b[1] - a[1]);

    const partners = shop.partners
      .map((p) => {
        const entries = (ledgers[p.id] ?? []).filter((e) => inDateRange(e.date, from, to));
        let credit = 0;
        let debit = 0;
        let invested = 0;
        for (const e of entries) {
          if (INVEST.has(e.type)) invested += e.amount;
          else if (DEBIT.has(e.type)) debit += e.amount;
          else credit += e.amount;
        }
        return {
          id: p.id,
          name: p.name,
          incomePercent: p.incomePercent ?? 100,
          profit: sumType(entries, "sale_share"),
          surplus: sumType(entries, "surplus_share"),
          loss: sumType(entries, "loss_share"),
          payout: sumType(entries, "payout"),
          invested,
          purchase: sumType(entries, "purchase_share"),
          net: credit - debit,
          entries: entries.length,
        };
      })
      .filter((p) => p.entries > 0)
      .sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name));

    const partnerProfit = partners.reduce((s, p) => s + p.profit, 0);
    const partnerPayout = partners.reduce((s, p) => s + p.payout, 0);
    const partnerNet = partners.reduce((s, p) => s + p.net, 0);
    const partnerInvested = partners.reduce((s, p) => s + p.invested, 0);

    return {
      sales,
      purchases,
      periodTrips,
      expenses,
      revenue,
      cogs,
      gross,
      margin: revenue > 0 ? (gross / revenue) * 100 : 0,
      collected,
      due,
      qtySold,
      purchaseSpend,
      qtyBought,
      truck,
      handling,
      freight,
      tons,
      overhead,
      cats,
      result: gross - overhead,
      partners,
      partnerProfit,
      partnerPayout,
      partnerNet,
      partnerInvested,
    };
  }, [shop.sales, shop.purchases, shop.expenses, shop.partners, trips, ledgers, from, to]);

  const activePreset = presets().find((p) => p.from === from && p.to === to)?.id;

  if (!shop.ready) {
    return (
      <div className="flex h-40 items-center justify-center text-lg text-zinc-700">Loading…</div>
    );
  }

  const periodLabel = fmtPeriod(from, to);
  const resultTone = r.result >= 0 ? "text-teal-900" : "text-rose-800";

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="border-b border-zinc-200 pb-5">
        <h1 className="text-3xl font-bold tracking-tight text-zinc-900 sm:text-4xl">Period report</h1>
        <p className="mt-2 text-lg font-medium text-zinc-700">{periodLabel}</p>
      </header>

      <div className="rounded-2xl border-2 border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
        <p className="mb-3 text-base font-semibold text-zinc-900">Choose dates</p>
        <div className="flex flex-wrap gap-2.5">
          {presets().map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setFrom(p.from);
                setTo(p.to);
              }}
              className={`min-h-11 rounded-xl px-4 py-2.5 text-base font-semibold transition ${
                activePreset === p.id
                  ? "bg-teal-800 text-white shadow-sm"
                  : "bg-zinc-100 text-zinc-800 ring-1 ring-zinc-200 hover:bg-zinc-200"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-5 grid grid-cols-1 gap-4 sm:max-w-lg sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-base font-semibold text-zinc-800">From</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="min-h-12 w-full rounded-xl border-2 border-zinc-300 px-3 py-2.5 text-base text-zinc-900"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-base font-semibold text-zinc-800">To</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="min-h-12 w-full rounded-xl border-2 border-zinc-300 px-3 py-2.5 text-base text-zinc-900"
            />
          </label>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { k: "Revenue", v: money(r.revenue) },
          { k: "Gross profit", v: money(r.gross) },
          { k: "Operating result", v: money(r.result), accent: true },
          { k: "Overheads", v: money(r.overhead) },
        ].map((c) => (
          <div
            key={c.k}
            className={`rounded-2xl border-2 px-5 py-5 shadow-sm ${
              c.accent ? "border-teal-700 bg-teal-50" : "border-zinc-200 bg-white"
            }`}
          >
            <p className={`text-base font-semibold ${c.accent ? "text-teal-900" : "text-zinc-700"}`}>
              {c.k}
            </p>
            <p
              className={`mt-2 text-2xl font-bold tabular-nums tracking-tight sm:text-3xl ${
                c.accent ? resultTone : "text-zinc-900"
              }`}
            >
              {c.v}
            </p>
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border-2 border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-xl font-bold text-zinc-900">Trading</h2>
          <p className="mt-1 text-base text-zinc-600">
            {r.sales.length} sales · {sqft(r.qtySold)} sold
          </p>
          <div className="mt-2">
            <Row label="Sales revenue" value={money(r.revenue)} />
            <Row label="Cost of goods sold" value={money(r.cogs)} muted />
            <Row label="Gross profit" value={money(r.gross)} strong />
            <Row label="Gross margin" value={`${r.margin.toFixed(1)}%`} />
            <Row label="Collected" value={money(r.collected)} />
            <Row label="Still due" value={money(r.due)} />
          </div>
        </section>

        <section className="rounded-2xl border-2 border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-xl font-bold text-zinc-900">Goods in</h2>
          <p className="mt-1 text-base text-zinc-600">
            {r.purchases.length} purchases · {sqft(r.qtyBought)} bought
          </p>
          <div className="mt-2">
            <Row label="Purchase spend" value={money(r.purchaseSpend)} />
            <Row label="Trips" value={String(r.periodTrips.length)} />
            <Row label="Tons moved" value={r.tons.toLocaleString("en-PK", { maximumFractionDigits: 2 })} />
            <Row label="Truck fare" value={money(r.truck)} />
            <Row label="Loading / unloading" value={money(r.handling)} />
            <Row label="Total freight" value={money(r.freight)} strong />
          </div>
          <p className="mt-4 text-base leading-relaxed text-zinc-600">
            Freight is already in landed cost. Shown here as cash spent — not subtracted again.
          </p>
        </section>

        <section className="rounded-2xl border-2 border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-xl font-bold text-zinc-900">Overheads</h2>
          <p className="mt-1 text-base text-zinc-600">{r.expenses.length} expenses</p>
          <div className="mt-2">
            {r.cats.length === 0 ? (
              <p className="py-3 text-base text-zinc-600">No expenses in this period.</p>
            ) : (
              r.cats.map(([cat, amt]) => <Row key={cat} label={cat} value={money(amt)} />)
            )}
            <Row label="Total overheads" value={money(r.overhead)} strong />
          </div>
        </section>

        <section className="rounded-2xl border-2 border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-xl font-bold text-zinc-900">Result</h2>
          <p className="mt-1 text-base text-zinc-600">Gross profit minus overheads</p>
          <div className="mt-2">
            <Row label="Gross profit" value={money(r.gross)} />
            <Row label="Overheads" value={money(r.overhead)} muted />
            <Row label={r.result >= 0 ? "Profit" : "Loss"} value={money(r.result)} strong />
          </div>
        </section>
      </div>

      <section className="rounded-2xl border-2 border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-xl font-bold text-zinc-900">Partners</h2>
        <p className="mt-1 text-base text-zinc-600">
          {r.partners.length} partner{r.partners.length === 1 ? "" : "s"} with activity in this period
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { k: "Profit share", v: money(r.partnerProfit) },
            { k: "Payouts", v: money(r.partnerPayout) },
            { k: "Cash net", v: money(r.partnerNet) },
            { k: "Capital in", v: money(r.partnerInvested) },
          ].map((c) => (
            <div key={c.k} className="rounded-xl bg-zinc-50 px-4 py-3 ring-1 ring-zinc-200">
              <p className="text-base font-semibold text-zinc-700">{c.k}</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-zinc-900">{c.v}</p>
            </div>
          ))}
        </div>

        {r.partners.length === 0 ? (
          <p className="mt-5 text-base text-zinc-600">No partner ledger activity in this period.</p>
        ) : (
          <>
            <div className="mt-5 space-y-4">
              {r.partners.map((p) => (
                <div key={p.id} className="rounded-xl border-2 border-zinc-200 bg-zinc-50/60 px-4 py-4 sm:px-5">
                  <p className="text-lg font-bold text-zinc-900">
                    {p.name}
                    <span className="ml-2 text-base font-semibold text-zinc-600">
                      · income {p.incomePercent}%
                    </span>
                  </p>
                  <div className="mt-1 grid gap-x-8 sm:grid-cols-2">
                    <Row label="Profit share" value={money(p.profit)} />
                    <Row label="Payouts" value={money(p.payout)} />
                    <Row label="Surplus" value={money(p.surplus)} muted />
                    <Row label="Loss" value={money(p.loss)} muted />
                    <Row label="Cash net" value={money(p.net)} strong />
                    <Row label="Capital in" value={money(p.invested)} muted />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-5 text-base leading-relaxed text-zinc-600">
              Cash net = profit + surplus − loss − payouts. Capital in is separate and does not reduce cash balance.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
