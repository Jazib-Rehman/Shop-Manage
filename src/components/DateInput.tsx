"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { parseEntryDate, ymd } from "@/lib/calc";

const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function fmt(value: string) {
  if (!value) return "";
  return parseEntryDate(value).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function monthGrid(view: Date) {
  const y = view.getFullYear();
  const m = view.getMonth();
  const first = new Date(y, m, 1);
  const start = first.getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const cells: (string | null)[] = Array(start).fill(null);
  for (let d = 1; d <= days; d++) cells.push(ymd(new Date(y, m, d)));
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function DateInput({
  value,
  onChange,
  required,
  placeholder = "Select date",
}: {
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const view = useMemo(
    () => (value ? parseEntryDate(value) : new Date()),
    [value]
  );
  const [cursor, setCursor] = useState(view);
  const today = ymd();

  useEffect(() => {
    if (open) setCursor(view);
  }, [open, view]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const cells = monthGrid(cursor);
  const heading = cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className="input flex w-full items-center gap-2.5 text-left text-base"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
          const width = 280;
          const left = Math.min(r.left, window.innerWidth - width - 12);
          const below = r.bottom + 6;
          const top = below + 320 > window.innerHeight ? r.top - 326 : below;
          setPos({ top: Math.max(8, top), left: Math.max(8, left) });
          setOpen((o) => !o);
        }}
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 shrink-0 text-teal-700" aria-hidden>
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        <span className={value ? "font-medium text-zinc-900" : "text-zinc-500"}>
          {value ? fmt(value) : placeholder}
        </span>
      </button>
      {open && (
        <div
          className="fixed z-50 w-[17.5rem] rounded-2xl border border-zinc-200 bg-white p-3 shadow-xl ring-1 ring-zinc-950/5"
          style={{ top: pos.top, left: pos.left }}
        >
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              className="rounded-lg p-1.5 text-zinc-600 hover:bg-zinc-100"
              onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
              aria-label="Previous month"
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><path d="m15 18-6-6 6-6" /></svg>
            </button>
            <p className="text-sm font-bold text-zinc-900">{heading}</p>
            <button
              type="button"
              className="rounded-lg p-1.5 text-zinc-600 hover:bg-zinc-100"
              onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
              aria-label="Next month"
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><path d="m9 18 6-6-6-6" /></svg>
            </button>
          </div>
          <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
            {WEEK.map((d) => (
              <span key={d} className="py-1">{d}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((d, i) => {
              if (!d) return <span key={`e-${i}`} />;
              const selected = d === value;
              const isToday = d === today;
              return (
                <button
                  key={d}
                  type="button"
                  className={`h-8 rounded-lg text-sm font-medium tabular-nums transition ${
                    selected
                      ? "bg-teal-700 text-white shadow-sm"
                      : isToday
                        ? "bg-teal-50 font-bold text-teal-800 ring-1 ring-teal-200"
                        : "text-zinc-800 hover:bg-zinc-100"
                  }`}
                  onClick={() => {
                    onChange(d);
                    setOpen(false);
                  }}
                >
                  {Number(d.slice(8))}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-zinc-100 pt-2">
            <button
              type="button"
              className="rounded-md px-2 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50"
              onClick={() => {
                onChange(today);
                setCursor(new Date());
                setOpen(false);
              }}
            >
              Today
            </button>
            {!required && value && (
              <button
                type="button"
                className="rounded-md px-2 py-1 text-xs font-semibold text-zinc-500 hover:bg-zinc-100"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
