// Снимки рыночных цен анализатора маршрутов: хранение и анализ по времени суток.
// В снимке фиксируются введённые цены и комиссии и результат сравнения на момент сохранения.

import { compareRoutes, type Comparison, type Recommendation, type RouteInput } from './routes';
import { has, read, write } from './storage';

export const KEY_ROUTES = 'memcalc.routes.v1';

/** Поля анализатора — как введены (строки), чтобы сохранять и частично заполненную форму. */
export interface RouteFields {
  qty: string;
  direct: string;
  memCol: string;
  col: string;
  buy: string;
  feeDirect: string;
  feeCol: string;
  feeBuy: string;
  target: string;
}

export const EMPTY_FIELDS: RouteFields = { qty: '', direct: '', memCol: '', col: '', buy: '', feeDirect: '', feeCol: '', feeBuy: '', target: '' };

export interface Snapshot {
  id: string;
  ts: number;
  qty: number;
  direct: number | null;
  memCol: number | null;
  col: number | null;
  buy: number | null;
  feeDirect: number;
  feeCol: number;
  feeBuy: number;
  target: number | null;
  /** Результаты сравнения на момент сохранения. */
  netA: number | null;
  netB: number | null;
  buybackA: number | null;
  buybackB: number | null;
  profitA: number | null;
  profitB: number | null;
  roiA: number | null;
  roiB: number | null;
  rec: Recommendation | null;
  /** Маршрут с заметно большей выручкой (null — равноценны или не хватает данных). */
  adv: 'col' | 'direct' | null;
}

export interface RouteStore {
  fields: RouteFields;
  snapshots: Snapshot[];
}

export function snapshotOf(inp: RouteInput, cmp: Comparison, ts: number, id: string): Snapshot | null {
  if (inp.qty == null || !(cmp.a.ok || cmp.b.ok)) return null;
  return {
    id,
    ts,
    qty: inp.qty,
    direct: inp.direct,
    memCol: inp.memCol,
    col: inp.col,
    buy: inp.buy,
    feeDirect: inp.feeDirect,
    feeCol: inp.feeCol,
    feeBuy: inp.feeBuy,
    target: inp.target,
    netA: cmp.a.net,
    netB: cmp.b.net,
    buybackA: cmp.a.buyback,
    buybackB: cmp.b.buyback,
    profitA: cmp.a.profit,
    profitB: cmp.b.profit,
    roiA: cmp.a.roiPct,
    roiB: cmp.b.roiPct,
    rec: cmp.rec,
    adv: cmp.rec === 'equal' ? null : cmp.better,
  };
}

// ───────── Анализ по часам суток ─────────

export interface HourStat {
  hour: number;
  /** Снимков в этот час. */
  n: number;
  /** Снимков, где заметно выгоднее маршрут через CoL / напрямую. */
  colWins: number;
  directWins: number;
  /** Снимков, где оба маршрута уменьшали капитал. */
  bothLoss: number;
  avgRoiA: number | null;
  avgRoiB: number | null;
  avgBuy: number | null;
  avgDirect: number | null;
  avgCol: number | null;
}

const mean = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Статистика по часам (местное время устройства); только часы, в которые есть снимки. */
export function hourlyStats(snaps: Snapshot[]): HourStat[] {
  const by = new Map<number, Snapshot[]>();
  for (const s of snaps) {
    const h = new Date(s.ts).getHours();
    by.set(h, [...(by.get(h) ?? []), s]);
  }
  return [...by.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([hour, xs]) => ({
      hour,
      n: xs.length,
      colWins: xs.filter((s) => s.adv === 'col').length,
      directWins: xs.filter((s) => s.adv === 'direct').length,
      bothLoss: xs.filter((s) => s.rec === 'bothLoss').length,
      avgRoiA: mean(xs.map((s) => s.roiA)),
      avgRoiB: mean(xs.map((s) => s.roiB)),
      avgBuy: mean(xs.map((s) => s.buy)),
      avgDirect: mean(xs.map((s) => s.direct)),
      avgCol: mean(xs.map((s) => s.col)),
    }));
}

export interface BestHours {
  /** Час, когда чаще всего выгоднее маршрут через CoL. */
  col: HourStat | null;
  /** Час, когда чаще всего выгоднее прямая продажа. */
  direct: HourStat | null;
  /** Час с самой низкой средней ценой покупки MEM. */
  buy: HourStat | null;
}

/** Лучшие часы: по доле снимков с преимуществом маршрута (при равенстве — больше снимков), по цене выкупа. */
export function bestHours(stats: HourStat[]): BestHours {
  const byShare = (k: 'colWins' | 'directWins') =>
    stats
      .filter((h) => h[k] > 0)
      .reduce<HourStat | null>((best, h) => {
        if (!best) return h;
        const a = h[k] / h.n;
        const b = best[k] / best.n;
        return a > b + 1e-12 || (Math.abs(a - b) <= 1e-12 && h.n > best.n) ? h : best;
      }, null);
  const buy = stats.filter((h) => h.avgBuy != null).reduce<HourStat | null>((best, h) => (!best || h.avgBuy! < best.avgBuy! ? h : best), null);
  return { col: byShare('colWins'), direct: byShare('directWins'), buy };
}

export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;

// ───────── Хранение ─────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown, pred: (x: number) => boolean) => (fin(v) && pred(v) ? v : null);
const posPrice = (x: number) => x > 0 && x < 1e13;
const feeOk = (x: number) => x >= 0 && x < 100;
const REC: (Recommendation | null)[] = ['col', 'direct', 'equal', 'bothLoss', null];
/** Не больше 4 знаков после запятой. */
const frac4 = (v: number) => Math.abs(Math.round(v * 1e4) - v * 1e4) < 1e-6;

function sanitizeFields(raw: unknown): RouteFields {
  const o = isObj(raw) ? raw : {};
  const out = { ...EMPTY_FIELDS };
  for (const k of Object.keys(EMPTY_FIELDS) as (keyof RouteFields)[]) {
    const v = o[k];
    // только цифры, пробелы, запятая/точка и минус (желаемая рентабельность может быть отрицательной)
    if (typeof v === 'string' && v.length <= 24 && /^-?[\d\s.,\u00A0]*$/.test(v)) out[k] = v;
  }
  return out;
}

export function sanitizeSnapshot(raw: unknown): Snapshot | null {
  if (!isObj(raw)) return null;
  const { id, ts, qty } = raw;
  if (typeof id !== 'string' || !id || id.length > 100 || !fin(ts) || ts < 946684800000 || !fin(qty) || !Number.isInteger(qty) || qty < 1) return null;
  const memCol = numOrNull(raw.memCol, (x) => posPrice(x) && frac4(x));
  const s: Snapshot = {
    id,
    ts,
    qty,
    direct: numOrNull(raw.direct, posPrice),
    memCol,
    col: numOrNull(raw.col, posPrice),
    buy: numOrNull(raw.buy, posPrice),
    feeDirect: numOrNull(raw.feeDirect, feeOk) ?? 0,
    feeCol: numOrNull(raw.feeCol, feeOk) ?? 0,
    feeBuy: numOrNull(raw.feeBuy, feeOk) ?? 0,
    target: numOrNull(raw.target, (x) => x > -100 && x < 1e6),
    netA: null,
    netB: null,
    buybackA: null,
    buybackB: null,
    profitA: null,
    profitB: null,
    roiA: null,
    roiB: null,
    rec: null,
    adv: null,
  };
  if (s.direct == null && (s.memCol == null || s.col == null)) return null;
  // Результаты пересчитываются из цен снимка теми же формулами — сохранённые числа не доверяются
  const cmp = compareRoutes(s);
  const again = snapshotOf(s, cmp, ts, id);
  if (!again) return null;
  return REC.includes(again.rec) ? again : null;
}

export function sanitizeRouteStore(raw: unknown): { store: RouteStore; dropped: number } {
  const o = isObj(raw) ? raw : {};
  const list = Array.isArray(o.snapshots) ? o.snapshots : [];
  const seen = new Set<string>();
  const snapshots: Snapshot[] = [];
  let dropped = 0;
  for (const r of list) {
    const s = sanitizeSnapshot(r);
    if (!s || seen.has(s.id)) dropped++;
    else (seen.add(s.id), snapshots.push(s));
  }
  snapshots.sort((a, b) => a.ts - b.ts);
  return { store: { fields: sanitizeFields(o.fields), snapshots }, dropped };
}

export const loadRoutes = (): RouteStore | null => (has(KEY_ROUTES) ? sanitizeRouteStore(read(KEY_ROUTES)).store : null);
export const saveRoutes = (s: RouteStore): boolean => write(KEY_ROUTES, s);
