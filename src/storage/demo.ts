import type { Listing, MarketEvent, Observation, Trade } from '../domain/types';
import { newId } from '../lib/id';
import { DAY, HOUR, zonedParts } from '../lib/time';

// Генератор ДЕМОНСТРАЦИОННЫХ данных. Все записи помечены demo=true и
// исключаются из анализа при выключенном демо-режиме. Это НЕ рыночные данные.

export const DEMO_ITEMS: { id: string; base: number; amp: number; trend: number; noise: number; minH: number; qty: number }[] = [
  { id: 'itm-ancient-adena', base: 3.2, amp: 0.06, trend: 0.002, noise: 0.015, minH: 14, qty: 2_000_000 },
  { id: 'itm-coin-of-luck-col', base: 1_150_000, amp: 0.08, trend: 0.004, noise: 0.02, minH: 13, qty: 40 },
  { id: 'itm-mem-coin', base: 260_000, amp: 0.03, trend: -0.003, noise: 0.03, minH: 15, qty: 120 },
  { id: 'itm-scroll-enchant-weapon-c-grade', base: 38_000, amp: 0.07, trend: 0, noise: 0.02, minH: 14, qty: 300 },
  { id: 'itm-scroll-enchant-weapon-b-grade', base: 410_000, amp: 0.09, trend: -0.006, noise: 0.025, minH: 15, qty: 60 },
  { id: 'itm-scroll-enchant-armor-b-grade', base: 72_000, amp: 0.05, trend: 0.003, noise: 0.02, minH: 14, qty: 250 },
  { id: 'itm-blessed-scroll-enchant-weapon-b-grade', base: 9_800_000, amp: 0.04, trend: 0.01, noise: 0.04, minH: 12, qty: 4 },
  { id: 'itm-gemstone-b', base: 9_500, amp: 0.02, trend: 0, noise: 0.03, minH: 10, qty: 5_000 },
  { id: 'itm-mid-grade-life-stone-level-52', base: 145_000, amp: 0.06, trend: 0.002, noise: 0.025, minH: 14, qty: 35 },
  { id: 'itm-high-grade-life-stone-level-52', base: 1_900_000, amp: 0.05, trend: 0, noise: 0.05, minH: 16, qty: 6 },
  { id: 'itm-giants-codex', base: 3_400_000, amp: 0.03, trend: -0.002, noise: 0.03, minH: 14, qty: 12 },
];

/** Детерминированный ГПСЧ, чтобы демо выглядело одинаково. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function generateDemo(now: number, days = 21) {
  const r = rng(42);
  const observations: Observation[] = [];
  const start = now - days * DAY;
  const round = (v: number) => (v < 100 ? Math.round(v * 100) / 100 : Math.round(v / 10) * 10);
  for (const it of DEMO_ITEMS) {
    for (let d = 0; d < days; d++) {
      // 6–9 наблюдений в день в случайные часы (как при ручном внесении)
      const n = 6 + Math.floor(r() * 4);
      const hours = new Set<number>();
      while (hours.size < n) hours.add(Math.floor(r() * 24));
      for (const h of hours) {
        const ts = start + d * DAY + h * HOUR + Math.floor(r() * 50) * 60000;
        if (ts > now) continue;
        const romeHour = zonedParts(ts, 'Europe/Rome').hour;
        const level = it.base * (1 + it.trend * d) * (new Date(ts).getUTCDay() % 6 === 0 ? 1.01 : 1);
        const shape = 1 - it.amp * Math.cos(((romeHour - it.minH) / 24) * 2 * Math.PI);
        const noise = 1 + (r() - 0.5) * 2 * it.noise;
        const outlier = r() < 0.02 ? 0.85 : 1;
        const sellMin = round(level * shape * noise * outlier);
        const buyMax = r() < 0.8 ? round(sellMin * (0.9 + r() * 0.05)) : null;
        observations.push({
          id: newId('o'),
          itemId: it.id,
          ts,
          sellMin,
          buyMax,
          sellQty: Math.max(1, Math.round(it.qty * (0.3 + r()))),
          buyQty: buyMax ? Math.max(1, Math.round(it.qty * 0.5 * r())) : null,
          demo: true,
          createdAt: now,
        });
      }
    }
  }
  // свежая точка для части товаров, чтобы были актуальные сигналы
  for (const it of DEMO_ITEMS.slice(0, 7)) {
    const last = observations.filter((o) => o.itemId === it.id).sort((a, b) => b.ts - a.ts)[0];
    if (last && now - last.ts > HOUR) {
      const f = 0.9 + r() * 0.2;
      observations.push({ ...last, id: newId('o'), ts: now - Math.floor(r() * 40) * 60000, sellMin: round(last.sellMin! * f), buyMax: last.buyMax ? round(last.buyMax * f) : null });
    }
  }

  const trades: Trade[] = [];
  const listings: Listing[] = [];
  const mk = (itemId: string, side: 'buy' | 'sell', daysAgo: number, qty: number, price: number): Trade => ({
    id: newId('t'),
    itemId,
    ts: now - daysAgo * DAY,
    side,
    qty,
    price,
    fee: 0,
    demo: true,
    createdAt: now,
  });
  trades.push(
    mk('itm-scroll-enchant-weapon-c-grade', 'buy', 6.4, 40, 35_500),
    mk('itm-scroll-enchant-weapon-c-grade', 'sell', 5.9, 40, 39_800),
    mk('itm-coin-of-luck-col', 'buy', 4.4, 5, 1_080_000),
    mk('itm-coin-of-luck-col', 'sell', 3.9, 5, 1_230_000),
    mk('itm-mid-grade-life-stone-level-52', 'buy', 2.4, 12, 138_000),
    mk('itm-mid-grade-life-stone-level-52', 'sell', 1.9, 8, 152_000),
    mk('itm-scroll-enchant-armor-b-grade', 'buy', 0.3, 30, 69_000),
  );
  for (const [itemId, ago, hrs, price] of [
    ['itm-scroll-enchant-weapon-c-grade', 6, 9, 39_800],
    ['itm-coin-of-luck-col', 3.9, 11, 1_230_000],
    ['itm-mid-grade-life-stone-level-52', 1.9, 14, 152_000],
  ] as const) {
    listings.push({ id: newId('l'), itemId, listedAt: now - ago * DAY - hrs * HOUR, price, qty: 5, status: 'sold', closedAt: now - ago * DAY, soldQty: 5, demo: true, createdAt: now });
  }
  const events: MarketEvent[] = [
    {
      id: newId('e'),
      name: 'Демо: открытие стадии 2 (C-grade)',
      type: 'stage',
      ts: start - DAY,
      description: 'Демонстрационное событие',
      stageBoundary: true,
      demo: true,
      createdAt: now,
    },
    { id: newId('e'), name: 'Демо: рейты x2 (выходные)', type: 'rates', ts: now - 9 * DAY, description: '', stageBoundary: false, demo: true, createdAt: now },
  ];
  return { observations, trades, listings, events, itemIds: DEMO_ITEMS.map((d) => d.id) };
}
