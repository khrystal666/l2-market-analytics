// Хранение учёта торговых циклов в localStorage, проверка загруженных данных,
// резервная копия всех данных приложения в JSON.

import { ASSETS, type Asset, type Cycle, type Flow, type Forecast, type Initial, type Ledger, type Op, type OpType, type RefPrices, type Settings } from './ledger';
import { sanitizeRouteStore, type RouteStore } from './routeLog';
import { has, read, remove, sanitizeDeals, sanitizeInputs, write, type Deal, type Inputs } from './storage';

export const KEY_LEDGER = 'memcalc.ledger.v1';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): v is number => fin(v) && v > 0 && v < 1e15;
const posInt = (v: unknown): v is number => pos(v) && Number.isInteger(v);
const nonNeg = (v: unknown): v is number => fin(v) && v >= 0 && v < 1e15;
const nonNegInt = (v: unknown): v is number => nonNeg(v) && Number.isInteger(v);
const isFee = (v: unknown): v is number => fin(v) && v >= 0 && v < 100;
const isTs = (v: unknown): v is number => posInt(v) && v > 946684800000; // после 2000 года
const isAsset = (v: unknown): v is Asset => ASSETS.includes(v as Asset);
const OP_TYPES: OpType[] = ['sellMem', 'sellMemAden', 'sellCol', 'buyMem'];
/** Не больше 4 знаков после запятой (количество CoL, цена MEM в CoL). */
const frac4 = (v: number) => Math.abs(Math.round(v * 1e4) - v * 1e4) < 1e-6;

function sanitizeRef(raw: unknown): RefPrices {
  const o = isObj(raw) ? raw : {};
  return { mem: posInt(o.mem) ? o.mem : null, col: posInt(o.col) ? o.col : null };
}

function sanitizeInitial(raw: unknown): Initial | null {
  if (!isObj(raw)) return null;
  if (!nonNegInt(raw.mem) || !nonNeg(raw.col) || !frac4(raw.col) || !nonNegInt(raw.aden)) return null;
  return { mem: raw.mem, col: raw.col, aden: raw.aden, memCost: pos(raw.memCost) ? raw.memCost : null };
}

function sanitizeSettings(raw: unknown): Settings {
  const o = isObj(raw) ? raw : {};
  const sellFeePct = isFee(o.sellFeePct) ? o.sellFeePct : 0;
  return {
    buyFeePct: isFee(o.buyFeePct) ? o.buyFeePct : 0,
    sellFeePct,
    // учёт прежней версии: комиссия прямой продажи MEM по умолчанию как у продажи CoL
    directFeePct: isFee(o.directFeePct) ? o.directFeePct : sellFeePct,
    ref: sanitizeRef(o.ref),
  };
}

const MAX_FORECASTS = 100;

function sanitizeForecast(raw: unknown): Forecast | null {
  if (!isObj(raw)) return null;
  const { opId, ts, route, qty, net, buyback, remainder, profit, roiPct } = raw;
  if (!isStr(opId) || !isTs(ts) || (route !== 'col' && route !== 'direct') || !posInt(qty) || !nonNegInt(net) || !nonNegInt(buyback) || !nonNeg(remainder) || !fin(profit)) return null;
  return { opId, ts, route, qty, net, buyback, remainder, profit, roiPct: fin(roiPct) ? roiPct : null };
}

function sanitizeForecasts(raw: unknown): Forecast[] {
  if (!Array.isArray(raw)) return [];
  const out: Forecast[] = [];
  for (const r of raw) {
    const f = sanitizeForecast(r);
    if (f && !out.some((x) => x.opId === f.opId)) out.push(f);
  }
  return out.slice(-MAX_FORECASTS);
}

function sanitizeOp(raw: unknown, cycles: Set<string>): Op | null {
  if (!isObj(raw)) return null;
  const { id, cycleId, ts, type, qty, price, col, feePct } = raw;
  if (!isStr(id) || !isStr(cycleId) || !cycles.has(cycleId) || !isTs(ts) || !OP_TYPES.includes(type as OpType)) return null;
  const t = type as OpType;
  if (t === 'sellCol' ? !pos(qty) || !frac4(qty) : !posInt(qty)) return null;
  if (t === 'sellMem' ? !pos(price) || !frac4(price) : !posInt(price)) return null;
  const op: Op = { id, cycleId, ts, type: t, qty: qty as number, price: price as number, feePct: 0 };
  if (t === 'sellMem') {
    if (col !== undefined) {
      if (!pos(col) || !frac4(col)) return null;
      op.col = col;
    }
  } else {
    if (!isFee(feePct)) return null;
    op.feePct = feePct;
  }
  return op;
}

function sanitizeFlow(raw: unknown, cycles: Set<string>): Flow | null {
  if (!isObj(raw)) return null;
  const { id, cycleId, ts, kind, asset, amount, unitCost } = raw;
  if (!isStr(id) || !isStr(cycleId) || !cycles.has(cycleId) || !isTs(ts)) return null;
  if (kind !== 'deposit' && kind !== 'withdraw') return null;
  if (!isAsset(asset)) return null;
  if (asset === 'col' ? !pos(amount) || !frac4(amount) : !posInt(amount)) return null;
  const f: Flow = { id, cycleId, ts, kind, asset, amount: amount as number };
  if (kind === 'deposit' && asset !== 'aden' && pos(unitCost)) f.unitCost = unitCost;
  return f;
}

export interface SanitizeReport {
  ledger: Ledger | null;
  /** Сколько записей отброшено как недопустимые. */
  dropped: number;
}

/** Восстанавливает учёт из сохранённого объекта; недопустимые записи отбрасываются. */
export function sanitizeLedger(raw: unknown): SanitizeReport {
  if (!isObj(raw)) return { ledger: null, dropped: 0 };
  const initial = sanitizeInitial(raw.initial);
  if (!initial || !Array.isArray(raw.cycles)) return { ledger: null, dropped: 0 };
  let dropped = 0;

  const cycles: Cycle[] = [];
  const ids = new Set<string>();
  for (const c of raw.cycles) {
    if (!isObj(c) || !isStr(c.id) || ids.has(c.id) || !isTs(c.startTs) || !isAsset(c.base) || !(c.endTs === null || c.endTs === undefined || isTs(c.endTs))) {
      dropped++;
      continue;
    }
    ids.add(c.id);
    const cycle: Cycle = { id: c.id, startTs: c.startTs, endTs: isTs(c.endTs) ? Math.max(c.endTs, c.startTs) : null, base: c.base };
    if (c.ref !== undefined) cycle.ref = sanitizeRef(c.ref);
    const fc = sanitizeForecasts(c.forecasts);
    if (fc.length) cycle.forecasts = fc;
    cycles.push(cycle);
  }
  if (!cycles.length) return { ledger: null, dropped };
  // Активным может быть только последний цикл
  for (let i = 0; i < cycles.length - 1; i++) {
    if (cycles[i].endTs == null) cycles[i].endTs = Math.max(cycles[i].startTs, cycles[i + 1].startTs);
  }

  const seen = new Set<string>();
  const ops: Op[] = [];
  for (const r of Array.isArray(raw.ops) ? raw.ops : []) {
    const op = sanitizeOp(r, ids);
    if (!op || seen.has(op.id)) dropped++;
    else (seen.add(op.id), ops.push(op));
  }
  const flows: Flow[] = [];
  for (const r of Array.isArray(raw.flows) ? raw.flows : []) {
    const f = sanitizeFlow(r, ids);
    if (!f || seen.has(f.id)) dropped++;
    else (seen.add(f.id), flows.push(f));
  }
  // прогноз хранится, только пока есть операция цикла, с которой он записан
  for (const c of cycles) {
    if (!c.forecasts) continue;
    const own = new Set(ops.filter((o) => o.cycleId === c.id).map((o) => o.id));
    const kept = c.forecasts.filter((f) => own.has(f.opId));
    if (kept.length) c.forecasts = kept;
    else delete c.forecasts;
  }
  return { ledger: { initial, cycles, ops, flows, settings: sanitizeSettings(raw.settings) }, dropped };
}

export function loadLedger(): Ledger | null {
  return sanitizeLedger(read(KEY_LEDGER)).ledger;
}

/** null — учёт сброшен. */
export function saveLedger(l: Ledger | null): boolean {
  return l ? write(KEY_LEDGER, l) : remove(KEY_LEDGER);
}

// ───────── Резервная копия ─────────

export const BACKUP_FORMAT = 'mem-trading-backup';
export const BACKUP_VERSION = 1;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  ledger: Ledger | null;
  calculator: { inputs: Inputs; deals: Deal[] };
  /** Анализатор маршрутов: поля и снимки цен (в копиях прежних версий отсутствует). */
  routes?: RouteStore | null;
}

export function buildBackup(ledger: Ledger | null, inputs: Inputs, deals: Deal[], now = Date.now(), routes: RouteStore | null = null): Backup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date(now).toISOString(), ledger, calculator: { inputs, deals }, routes };
}

export type ParsedBackup =
  | {
      ok: true;
      ledger: Ledger | null;
      inputs: Inputs;
      deals: Deal[];
      /** undefined — в копии нет данных анализатора (копия прежней версии): текущие остаются. */
      routes: RouteStore | null | undefined;
      exportedAt: string | null;
      dropped: number;
    }
  | { ok: false; error: string };

/** Разбор файла резервной копии с проверкой всех записей. */
export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Файл не является JSON' };
  }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) return { ok: false, error: 'Это не резервная копия MEM Trading Calculator' };
  if (!fin(raw.version) || raw.version > BACKUP_VERSION) return { ok: false, error: 'Копия создана более новой версией приложения — обновите страницу' };
  let dropped = 0;
  let ledger: Ledger | null = null;
  if (raw.ledger != null) {
    const r = sanitizeLedger(raw.ledger);
    if (!r.ledger) return { ok: false, error: 'Данные учёта циклов в копии повреждены' };
    ledger = r.ledger;
    dropped += r.dropped;
  }
  const calc = isObj(raw.calculator) ? raw.calculator : {};
  const deals = sanitizeDeals(calc.deals);
  dropped += Array.isArray(calc.deals) ? calc.deals.length - deals.length : 0;
  let routes: RouteStore | null | undefined;
  if (raw.routes === null) routes = null;
  else if (raw.routes !== undefined) {
    const r = sanitizeRouteStore(raw.routes);
    routes = r.store;
    dropped += r.dropped;
  }
  return { ok: true, ledger, inputs: sanitizeInputs(calc.inputs), deals, routes, exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : null, dropped };
}

export const hasLedger = () => has(KEY_LEDGER);
