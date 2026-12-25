"use client";

import { useSyncExternalStore } from "react";

// a buyer's shortlist lives on their phone only; no sign-in needed
const KEY = "wg_saved_cars";
export const SAVED_MAX = 24;
export const COMPARE_MAX = 3;

const NONE: string[] = [];
const listeners = new Set<() => void>();
let raw: string | null = null;
let parsed: string[] = NONE;

function read(): string[] {
  let now: string | null = null;
  try {
    now = localStorage.getItem(KEY);
  } catch {}
  if (now !== raw) {
    raw = now;
    try {
      const list: unknown = JSON.parse(now ?? "[]");
      parsed = Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : NONE;
    } catch {
      parsed = NONE;
    }
  }
  return parsed;
}

function write(ids: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids.slice(0, SAVED_MAX)));
  } catch {}
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // another tab saving a car
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// newest saved first
export function useSavedCars() {
  const saved = useSyncExternalStore(subscribe, read, () => NONE);
  return {
    saved,
    isSaved: (id: string) => saved.includes(id),
    toggle: (id: string) => write(read().includes(id) ? read().filter((v) => v !== id) : [id, ...read()]),
    keepOnly: (ids: readonly string[]) => write(read().filter((v) => ids.includes(v))),
  };
}
