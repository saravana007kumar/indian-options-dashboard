"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type MetricOption = {
  key: string;
  label: string;
};

const STORAGE_KEY = "oi-dashboard-visible-metrics";

type Props = {
  options: MetricOption[];
  selected: string[];
  onChange: (keys: string[]) => void;
};

export function MetricSelector({ options, selected, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const allKeys = options.map((o) => o.key);
  const allSelected = selected.length === allKeys.length;

  const toggle = (key: string) => {
    if (selected.includes(key)) {
      if (selected.length === 1) return;
      onChange(selected.filter((k) => k !== key));
    } else {
      onChange([...selected, key]);
    }
  };

  const selectAll = () => onChange(allKeys);
  const selectCore = () =>
    onChange(["ce", "pe", "net", "pcr", "bias"].filter((k) => allKeys.includes(k)));

  return (
    <div className="relative" ref={panelRef}>
      <Button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="bg-zinc-800 hover:bg-zinc-700"
      >
        Metrics ({selected.length}/{options.length})
        <span className="ml-1.5 text-zinc-400">{open ? "▴" : "▾"}</span>
      </Button>

      {open && (
        <div className="absolute right-0 z-40 mt-2 w-64 rounded-lg border border-terminal-border bg-terminal-panel p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
              Show rows
            </p>
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={selectAll}
                className="text-blue-400 hover:underline"
              >
                All
              </button>
              <button
                type="button"
                onClick={selectCore}
                className="text-blue-400 hover:underline"
              >
                Core
              </button>
            </div>
          </div>

          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {options.map((opt) => {
              const checked = selected.includes(opt.key);
              return (
                <li key={opt.key}>
                  <label
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-zinc-800/80",
                      checked ? "text-zinc-100" : "text-zinc-500"
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(opt.key)}
                      className="h-3.5 w-3.5 rounded border-zinc-600 bg-zinc-900 accent-blue-500"
                    />
                    {opt.label}
                  </label>
                </li>
              );
            })}
          </ul>

          {!allSelected && (
            <p className="mt-2 text-[11px] text-zinc-600">
              At least one metric must stay visible.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function loadVisibleMetrics(allKeys: string[]): string[] {
  if (typeof window === "undefined") return allKeys;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return allKeys;
    const parsed = JSON.parse(raw) as string[];
    const valid = parsed.filter((k) => allKeys.includes(k));
    return valid.length ? valid : allKeys;
  } catch {
    return allKeys;
  }
}

export function saveVisibleMetrics(keys: string[]) {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
}
