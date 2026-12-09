"use client";

import { useEffect, useRef, useState } from "react";
import { datePresets, type PeriodId } from "@/lib/calc";

export function PeriodSelect({
  value,
  onChange,
}: {
  value: PeriodId | "";
  onChange: (id: PeriodId, from: string, to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const presets = datePresets();
  const selected = presets.find((p) => p.id === value);
  const label = selected?.label ?? "Custom";

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className={`input flex w-full items-center justify-between gap-2.5 text-left text-base ${
          open ? "border-teal-600 ring-2 ring-teal-600/15" : ""
        }`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-teal-50 text-teal-800">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4" aria-hidden>
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <path d="M16 2v4M8 2v4M3 10h18" />
            </svg>
          </span>
          <span className="truncate font-semibold text-zinc-900">{label}</span>
        </span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className={`h-4 w-4 shrink-0 text-zinc-400 transition ${open ? "rotate-180 text-teal-700" : ""}`}
          aria-hidden
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul
          role="listbox"
          className="absolute z-40 mt-1.5 w-full overflow-hidden rounded-xl border border-zinc-200 bg-white py-1 shadow-xl ring-1 ring-zinc-950/5"
        >
          {presets.map((p) => {
            const active = p.id === value;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-semibold transition ${
                    active
                      ? "bg-teal-50 text-teal-900"
                      : "text-zinc-800 hover:bg-zinc-50"
                  }`}
                  onClick={() => {
                    onChange(p.id, p.from, p.to);
                    setOpen(false);
                  }}
                >
                  {p.label}
                  {active && (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4 text-teal-700" aria-hidden>
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
