// Анализатор торговых маршрутов: как выгоднее реализовать имеющиеся MEM.
//   Маршрут A (через CoL):  MEM → CoL → Адена → MEM
//   Маршрут B (напрямую):   MEM → Адена → MEM
// Суммы считаются теми же правилами, что и фактические операции учёта (opMath): адена от продажи
// округляется вниз, комиссия покупки — вверх. Результат — прогноз по введённым ценам, а не
// гарантированная прибыль. Чистые функции без зависимостей от интерфейса и хранилища.

import { LIMITS, buyCostOf, buyFeeOf, ceilSafe, floorSafe, type Status } from './calc';
import { maxBuy, roundCol, saleOf, type Forecast, type RouteId } from './ledger';

export interface RouteInput {
  /** Количество MEM для продажи. */
  qty: number | null;
  /** Цена прямой продажи 1 MEM за адену. */
  direct: number | null;
  /** Цена продажи 1 MEM в CoL. */
  memCol: number | null;
  /** Цена продажи 1 CoL за адену. */
  col: number | null;
  /** Цена покупки 1 MEM за адену. */
  buy: number | null;
  /** Комиссия прямой продажи MEM, %. */
  feeDirect: number;
  /** Комиссия продажи CoL, %. */
  feeCol: number;
  /** Комиссия покупки MEM, %. */
  feeBuy: number;
  /** Желаемая рентабельность полного цикла, %. */
  target: number | null;
}

export interface RouteResult {
  id: RouteId;
  /** Хватает ли данных для расчёта выручки. */
  ok: boolean;
  /** Маршрут A: получено CoL. */
  colQty: number | null;
  /** Валовая выручка, аден. */
  gross: number | null;
  /** Комиссия продажи, аден. */
  sellFee: number | null;
  /** Чистая выручка, аден. */
  net: number | null;
  /** Чистая выручка с 1 MEM, аден. */
  netPerMem: number | null;
  /** Сколько MEM можно выкупить на чистую выручку с учётом комиссии покупки. */
  buyback: number | null;
  /** Потрачено на выкуп с комиссией, аден. */
  buyCost: number | null;
  buyFee: number | null;
  /** Остаток адены после выкупа. */
  remainder: number | null;
  /** Изменение количества MEM: выкуплено − продано. */
  memDelta: number | null;
  /** Все комиссии маршрута (продажа + выкуп), аден. */
  fees: number | null;
  /** Стоимость обратного выкупа того же количества MEM, аден. */
  replaceCost: number | null;
  /** Потенциальная прибыль цикла: чистая выручка − стоимость обратного выкупа, аден. */
  profit: number | null;
  /** Потенциальная рентабельность полного цикла, %: прибыль / стоимость обратного выкупа. */
  roiPct: number | null;
  status: Status | null;
  /** Максимальная цена обратного выкупа MEM для безубыточного цикла. */
  maxBuyBreakEven: number | null;
  /** Максимальная цена обратного выкупа для желаемой рентабельности. */
  maxBuyTarget: number | null;
}

export type Recommendation = 'col' | 'direct' | 'equal' | 'bothLoss';

export interface Thresholds {
  /** Прямая продажа не хуже маршрута через CoL от этой цены 1 MEM, аден. */
  directParity: number | null;
  /** Маршрут через CoL не хуже прямой продажи от этой цены 1 CoL, аден. */
  colParity: number | null;
  /** Маршрут через CoL не хуже прямой продажи от этой цены 1 MEM в CoL. */
  memColParity: number | null;
  /** Минимальные цены продажи для безубыточного цикла (при текущей цене выкупа). */
  breakEven: SellMins;
  /** То же для желаемой рентабельности. */
  target: SellMins | null;
}

export interface SellMins {
  /** Маршрут B: цена прямой продажи 1 MEM. */
  direct: number | null;
  /** Маршрут A: цена 1 CoL при текущей цене MEM в CoL. */
  col: number | null;
  /** Маршрут A: цена 1 MEM в CoL при текущей цене CoL. */
  memCol: number | null;
}

export interface Comparison {
  a: RouteResult;
  b: RouteResult;
  /** null — не хватает данных хотя бы для одного маршрута. */
  rec: Recommendation | null;
  /** Маршрут с большей чистой выручкой (при равной — null). */
  better: RouteId | null;
  /** Разница лучшего и худшего: аден, % от выручки худшего, выкупленные MEM. */
  diff: { aden: number; pct: number | null; mem: number | null } | null;
  /** Прибыльность неизвестна: нет цены покупки MEM. */
  profitUnknown: boolean;
  thresholds: Thresholds;
}

/** Разница меньше этой доли выручки считается равноценной, %. */
export const EQUAL_TOL_PCT = 0.1;
const PRICE_MAX = 10 ** LIMITS.adenDigits - 1;
/** Цена MEM в CoL — в сотых долях. */
const MEMCOL_MAX = 10 ** (LIMITS.colDigits + 2) - 1;

const valid = (v: number | null): v is number => v != null && Number.isFinite(v) && v > 0;
const fee = (v: number) => (Number.isFinite(v) && v >= 0 && v < 100 ? v : null);

/** Наименьшее целое x из [lo, hi], для которого ok(x); ok монотонна (false … true). null — недостижимо. */
export function minIntWhere(lo: number, hi: number, ok: (x: number) => boolean): number | null {
  if (lo > hi || !ok(hi)) return null;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (ok(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Маршрут B: чистая выручка от прямой продажи qty MEM по цене price. */
export const netDirect = (qty: number, price: number, feePct: number) => saleOf(qty * price, feePct).net;
/** Маршрут A: CoL за qty MEM (как в учёте — до 4 знаков) и чистая выручка от их продажи. */
export const colFor = (qty: number, memCol: number) => roundCol(qty * memCol);
export const netViaCol = (qty: number, memCol: number, colPrice: number, feePct: number) => saleOf(colFor(qty, memCol) * colPrice, feePct).net;

/** Максимальная целая цена покупки 1 MEM, при которой qty MEM стоят с комиссией не больше budget. */
export function maxBuyPrice(qty: number, budget: number, feePct: number): number | null {
  if (!(qty > 0) || !(budget > 0)) return null;
  const over = minIntWhere(1, PRICE_MAX, (p) => buyCostOf(qty, p, feePct) > budget);
  const p = (over ?? PRICE_MAX + 1) - 1;
  return p >= 1 ? p : null;
}

/** Сколько нужно выручить, чтобы цикл дал рентабельность r% к стоимости обратного выкупа. */
export const requiredNet = (replaceCost: number, r: number) => ceilSafe((replaceCost * (100 + r)) / 100);

/** Наибольший бюджет выкупа, при котором чистая выручка net даёт рентабельность не ниже r%. */
const budgetFor = (net: number, r: number) => floorSafe((net * 100) / (100 + r));

function route(id: RouteId, inp: RouteInput): RouteResult {
  const empty: RouteResult = {
    id,
    ok: false,
    colQty: null,
    gross: null,
    sellFee: null,
    net: null,
    netPerMem: null,
    buyback: null,
    buyCost: null,
    buyFee: null,
    remainder: null,
    memDelta: null,
    fees: null,
    replaceCost: null,
    profit: null,
    roiPct: null,
    status: null,
    maxBuyBreakEven: null,
    maxBuyTarget: null,
  };
  const qty = inp.qty;
  if (!valid(qty) || !Number.isInteger(qty)) return empty;
  let sale: { gross: number; fee: number; net: number };
  let colQty: number | null = null;
  if (id === 'direct') {
    const f = fee(inp.feeDirect);
    if (!valid(inp.direct) || f == null) return empty;
    sale = saleOf(qty * inp.direct, f);
  } else {
    const f = fee(inp.feeCol);
    if (!valid(inp.memCol) || !valid(inp.col) || f == null) return empty;
    colQty = colFor(qty, inp.memCol);
    sale = saleOf(colQty * inp.col, f);
  }
  const r: RouteResult = { ...empty, ok: true, colQty, gross: sale.gross, sellFee: sale.fee, net: sale.net, netPerMem: sale.net / qty, fees: sale.fee };
  const fb = fee(inp.feeBuy);
  if (fb == null) return r;
  r.maxBuyBreakEven = maxBuyPrice(qty, sale.net, fb);
  if (inp.target != null && Number.isFinite(inp.target) && inp.target > -100) r.maxBuyTarget = maxBuyPrice(qty, budgetFor(sale.net, inp.target), fb);
  if (!valid(inp.buy)) return r;
  const buyback = maxBuy(sale.net, inp.buy, fb);
  const buyCost = buyCostOf(buyback, inp.buy, fb);
  const replaceCost = buyCostOf(qty, inp.buy, fb);
  r.buyback = buyback;
  r.buyCost = buyCost;
  r.buyFee = buyFeeOf(buyback * inp.buy, fb);
  r.remainder = sale.net - buyCost;
  r.memDelta = buyback - qty;
  r.fees = sale.fee + r.buyFee;
  r.replaceCost = replaceCost;
  r.profit = sale.net - replaceCost;
  r.roiPct = (r.profit / replaceCost) * 100;
  r.status = r.profit > 0 ? 'profit' : r.profit < 0 ? 'loss' : 'even';
  return r;
}

function sellMins(inp: RouteInput, need: number | null): SellMins {
  const none: SellMins = { direct: null, col: null, memCol: null };
  const qty = inp.qty;
  if (need == null || !valid(qty)) return none;
  const fd = fee(inp.feeDirect);
  const fc = fee(inp.feeCol);
  return {
    direct: fd != null ? minIntWhere(1, PRICE_MAX, (p) => netDirect(qty, p, fd) >= need) : null,
    col: fc != null && valid(inp.memCol) ? minIntWhere(1, PRICE_MAX, (p) => netViaCol(qty, inp.memCol!, p, fc) >= need) : null,
    memCol: fc != null && valid(inp.col) ? hundredths(minIntWhere(1, MEMCOL_MAX, (k) => netViaCol(qty, k / 100, inp.col!, fc) >= need)) : null,
  };
}

const hundredths = (k: number | null) => (k == null ? null : k / 100);

/** Сравнение маршрутов, рекомендация и ценовые ориентиры. */
export function compareRoutes(inp: RouteInput): Comparison {
  const a = route('col', inp);
  const b = route('direct', inp);
  const qty = inp.qty;
  const fd = fee(inp.feeDirect);
  const fc = fee(inp.feeCol);

  let rec: Recommendation | null = null;
  let better: RouteId | null = null;
  let diff: Comparison['diff'] = null;
  const profitUnknown = a.profit == null || b.profit == null;
  if (a.ok && b.ok) {
    const na = a.net!;
    const nb = b.net!;
    better = na > nb ? 'col' : nb > na ? 'direct' : null;
    const hi = better === 'direct' ? b : a;
    const lo = better === 'direct' ? a : b;
    diff = {
      aden: Math.abs(na - nb),
      pct: lo.net! > 0 ? (Math.abs(na - nb) / lo.net!) * 100 : null,
      mem: hi.buyback != null && lo.buyback != null ? hi.buyback - lo.buyback : null,
    };
    const equal = na === nb || (Math.abs(na - nb) / Math.max(na, nb)) * 100 < EQUAL_TOL_PCT;
    if (!profitUnknown && a.profit! < 0 && b.profit! < 0) rec = 'bothLoss';
    else if (equal) rec = 'equal';
    else rec = better;
  }

  const thresholds: Thresholds = { directParity: null, colParity: null, memColParity: null, breakEven: { direct: null, col: null, memCol: null }, target: null };
  if (valid(qty)) {
    if (a.ok && fd != null) thresholds.directParity = minIntWhere(1, PRICE_MAX, (p) => netDirect(qty, p, fd) >= a.net!);
    if (b.ok && fc != null && valid(inp.memCol)) thresholds.colParity = minIntWhere(1, PRICE_MAX, (p) => netViaCol(qty, inp.memCol!, p, fc) >= b.net!);
    if (b.ok && fc != null && valid(inp.col)) thresholds.memColParity = hundredths(minIntWhere(1, MEMCOL_MAX, (k) => netViaCol(qty, k / 100, inp.col!, fc) >= b.net!));
    const fb = fee(inp.feeBuy);
    if (valid(inp.buy) && fb != null) {
      const replaceCost = buyCostOf(qty, inp.buy, fb);
      thresholds.breakEven = sellMins(inp, replaceCost);
      if (inp.target != null && Number.isFinite(inp.target) && inp.target > -100) thresholds.target = sellMins(inp, requiredNet(replaceCost, inp.target));
    }
  }
  return { a, b, rec, better, diff, profitUnknown, thresholds };
}

/** Прогноз маршрута без привязки к операции: привязывается при записи сделки. */
export type ForecastDraft = Omit<Forecast, 'opId'>;

/** Прогноз маршрута для сохранения в цикле. */
export function forecastOf(r: RouteResult, qty: number, ts: number): ForecastDraft | null {
  if (!r.ok || r.net == null || r.buyback == null || r.remainder == null || r.profit == null) return null;
  return { ts, route: r.id, qty, net: r.net, buyback: r.buyback, remainder: r.remainder, profit: r.profit, roiPct: r.roiPct };
}

export const ROUTE_LABEL: Record<RouteId, string> = { col: 'Через CoL', direct: 'Напрямую за адену' };
export const ROUTE_PATH: Record<RouteId, string> = { col: 'MEM → CoL → Адена → MEM', direct: 'MEM → Адена → MEM' };

export const REC_TEXT: Record<Recommendation, string> = {
  col: 'Выгоднее продавать MEM за CoL',
  direct: 'Выгоднее продавать MEM напрямую за адену',
  equal: 'Оба маршрута равноценны',
  bothLoss: 'Оба маршрута приводят к уменьшению торгового капитала',
};
