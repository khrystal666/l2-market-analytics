import { useEffect, useMemo, useState } from 'react';
import { buildMarket, type MarketSnapshot } from '../analytics/market';
import type { AppData, Item } from '../domain/types';
import { useStore, visibleData } from './store';

/** Текущее время, обновляется раз в intervalMs (для «давности» и сигналов). */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Данные с учётом демо-режима (стабильная ссылка, пока данные не меняются). */
export function useAppData(): AppData {
  const categories = useStore((s) => s.categories);
  const items = useStore((s) => s.items);
  const observations = useStore((s) => s.observations);
  const trades = useStore((s) => s.trades);
  const listings = useStore((s) => s.listings);
  const events = useStore((s) => s.events);
  const settings = useStore((s) => s.settings);
  return useMemo(
    () => visibleData({ categories, items, observations, trades, listings, events, settings }),
    [categories, items, observations, trades, listings, events, settings],
  );
}

// Кэш расчёта рынка: несколько компонентов на странице не пересчитывают одно и то же.
let cache: { key: string; data: AppData; snap: MarketSnapshot } | null = null;

export function useMarket(opts: { periodDays?: number | null; includeInactive?: boolean } = {}): MarketSnapshot {
  const data = useAppData();
  const now = useNow(60_000);
  const minute = Math.floor(now / 60_000);
  return useMemo(() => {
    const key = `${minute}|${opts.periodDays ?? ''}|${opts.includeInactive ? 1 : 0}`;
    if (cache && cache.key === key && cache.data === data) return cache.snap;
    const snap = buildMarket(data, minute * 60_000, opts);
    cache = { key, data, snap };
    return snap;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, minute, opts.periodDays, opts.includeInactive]);
}

export function useItemMap(): Map<string, Item> {
  const items = useStore((s) => s.items);
  return useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
}

export function useLocalPref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem('l2ma.' + key);
      return raw != null ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = (nv: T) => {
    setV(nv);
    try {
      localStorage.setItem('l2ma.' + key, JSON.stringify(nv));
    } catch {
      /* недоступно */
    }
  };
  return [v, set];
}
