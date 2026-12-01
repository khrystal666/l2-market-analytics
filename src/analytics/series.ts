import type { MarketEvent, Observation, Settings } from '../domain/types';
import { DAY, HOUR, dayKey, zonedParts } from '../lib/time';
import { median } from './stats';

export type PriceField = 'sellMin' | 'buyMax';

export interface PricePoint {
  ts: number;
  price: number;
  qty: number | null;
}

export interface RatioPoint extends PricePoint {
  /** Цена / медиана цен в окне ±12 ч (детрендированная цена). null — мало соседей. */
  ratio: number | null;
  ref: number | null;
  /** Локальный час (0-23) и день недели (0=Пн) в поясе анализа. */
  hour: number;
  minute: number;
  weekday: number;
  day: string;
}

export interface ScopeInfo {
  from: number | null;
  stageStart: number | null;
  stageName: string | null;
  clippedByStage: boolean;
}

/** Начало текущей экономической стадии (последнее событие-граница до now). */
export function currentStage(events: MarketEvent[], now: number): MarketEvent | null {
  let best: MarketEvent | null = null;
  for (const e of events) {
    if (e.stageBoundary && e.ts <= now && (!best || e.ts > best.ts)) best = e;
  }
  return best;
}

/** Определяет начало периода анализа с учётом стадий и настроек. */
export function analysisScope(settings: Settings, events: MarketEvent[], now: number, periodDays?: number | null): ScopeInfo {
  const stage = currentStage(events, now);
  const stageStart = stage ? stage.ts : null;
  let from: number | null = null;
  if (periodDays && periodDays > 0) from = now - periodDays * DAY;
  else if (settings.analysisScope === 'days') from = now - settings.analysisDays * DAY;
  else if (settings.analysisScope === 'stage') from = stageStart;
  let clipped = false;
  if (!settings.allowMixStages && stageStart != null && (from == null || from < stageStart)) {
    if (from == null || from < stageStart) clipped = settings.analysisScope !== 'stage' || !!periodDays;
    from = stageStart;
  }
  return { from, stageStart, stageName: stage?.name ?? null, clippedByStage: clipped };
}

/** Фильтр наблюдений: демо-режим + период анализа. */
export function filterObservations(obs: Observation[], demoMode: boolean, from: number | null, to?: number | null): Observation[] {
  return obs.filter((o) => (demoMode ? true : !o.demo) && (from == null || o.ts >= from) && (to == null || o.ts <= to));
}

export function toSeries(obs: Observation[], field: PriceField): PricePoint[] {
  const out: PricePoint[] = [];
  for (const o of obs) {
    const p = o[field];
    if (p == null || !Number.isFinite(p) || p <= 0) continue;
    out.push({ ts: o.ts, price: p, qty: (field === 'sellMin' ? o.sellQty : o.buyQty) ?? null });
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

/**
 * Детрендирование: цена каждого наблюдения делится на медиану цен в центрированном окне
 * ±halfWindowH часов. Так сравниваются цены ВНУТРИ одного торгового цикла, и общий
 * рост/падение рынка не создаёт ложной картины суточных колебаний.
 */
export function withRatios(points: PricePoint[], tz: string, halfWindowH = 12, minNeighbors = 3): RatioPoint[] {
  const n = points.length;
  const out: RatioPoint[] = new Array(n);
  let lo = 0;
  let hi = 0;
  const half = halfWindowH * HOUR;
  for (let i = 0; i < n; i++) {
    const t = points[i].ts;
    while (points[lo].ts < t - half) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < n && points[hi + 1].ts <= t + half) hi++;
    let ref: number | null = null;
    if (hi - lo + 1 >= minNeighbors) {
      const win: number[] = [];
      for (let j = lo; j <= hi; j++) win.push(points[j].price);
      ref = median(win);
    }
    const zp = zonedParts(t, tz);
    out[i] = {
      ...points[i],
      ref,
      ratio: ref ? points[i].price / ref : null,
      hour: zp.hour,
      minute: zp.minute,
      weekday: zp.weekday,
      day: dayKey(t, tz),
    };
  }
  return out;
}

/** Медиана цены за последние `hours` часов до момента `at` (уровень рынка). */
export function trailingLevel(points: PricePoint[], at: number, hours = 24, minPoints = 3): number | null {
  for (const h of [hours, hours * 3, Infinity]) {
    const xs = points.filter((p) => p.ts <= at && p.ts >= at - h * HOUR).map((p) => p.price);
    if (xs.length >= minPoints || (h === Infinity && xs.length)) return median(xs);
  }
  return null;
}

/** Изменение цены за ~24 ч: последняя точка против ближайшей к (last − 24ч) в пределах ±4 ч. */
export function change24h(points: PricePoint[]): number | null {
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  const target = last.ts - 24 * HOUR;
  let best: PricePoint | null = null;
  for (const p of points) {
    if (p.ts >= last.ts) break;
    if (Math.abs(p.ts - target) <= 4 * HOUR && (!best || Math.abs(p.ts - target) < Math.abs(best.ts - target))) best = p;
  }
  if (!best) return null;
  return ((last.price - best.price) / best.price) * 100;
}

export function distinctDays(points: { ts: number }[], tz: string): number {
  const s = new Set<string>();
  for (const p of points) s.add(dayKey(p.ts, tz));
  return s.size;
}

/** Следующий календарный день для ключа YYYY-MM-DD. */
export function nextDayKey(key: string, add = 1): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + add));
  return dt.toISOString().slice(0, 10);
}
