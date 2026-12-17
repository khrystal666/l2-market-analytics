// Учёт торговых циклов MEM → CoL → Адена → MEM (и прямой маршрут MEM → Адена → MEM).
// Хранятся только факты (начальный баланс, операции, пополнения и выводы); балансы, себестоимость,
// итоги циклов и статистика каждый раз пересчитываются из них. Поэтому правка или удаление
// операции автоматически меняет и конечный баланс её цикла, и начальные балансы всех следующих.
// Чистые функции без зависимостей от интерфейса и хранилища.

import { buyCostOf, buyFeeOf, floorSafe, maxAffordable, type Status } from './calc';

export type Asset = 'mem' | 'col' | 'aden';
export type OpType = 'sellMem' | 'sellMemAden' | 'sellCol' | 'buyMem';
/** Этапы цикла: продажа MEM (за CoL или напрямую за адену), продажа CoL, покупка MEM. */
export type StageType = 'sellMem' | 'sellCol' | 'buyMem';

export interface Bal {
  mem: number;
  col: number;
  aden: number;
}

export const ASSETS: Asset[] = ['mem', 'col', 'aden'];
export const ZERO: Bal = { mem: 0, col: 0, aden: 0 };

/** Фактическая торговая операция. */
export interface Op {
  id: string;
  cycleId: string;
  /** Дата и время операции, мс. */
  ts: number;
  type: OpType;
  /** sellMem, sellMemAden, buyMem — количество MEM (целое); sellCol — количество CoL. */
  qty: number;
  /** sellMem — CoL за 1 MEM; sellMemAden — аден за 1 MEM; sellCol — аден за 1 CoL; buyMem — аден за 1 MEM. */
  price: number;
  /** sellMem: фактически получено CoL (по умолчанию количество × цена). */
  col?: number;
  /** Комиссия, %: sellCol и sellMemAden — от суммы продажи, buyMem — от стоимости покупки; sellMem — без комиссии. */
  feePct: number;
}

export type FlowKind = 'deposit' | 'withdraw';

/** Пополнение или вывод капитала — не торговая прибыль и не убыток. */
export interface Flow {
  id: string;
  cycleId: string;
  ts: number;
  kind: FlowKind;
  asset: Asset;
  amount: number;
  /** Пополнение MEM или CoL: цена приобретения одной штуки в адене, если известна. */
  unitCost?: number | null;
}

/** Справочные рыночные цены для оценки капитала, аден за 1 шт. */
export interface RefPrices {
  mem: number | null;
  col: number | null;
}

/** Маршрут реализации MEM: через CoL (A) или напрямую за адену (B). */
export type RouteId = 'col' | 'direct';

/**
 * Прогноз анализатора маршрутов, перенесённый в цикл вместе с операцией.
 * Рассчитан по ценам на момент анализа и не является гарантированной прибылью.
 */
export interface Forecast {
  /** Операция, записанная вместе с прогнозом: без неё прогноз не показывается. */
  opId: string;
  ts: number;
  route: RouteId;
  /** Количество MEM в расчёте. */
  qty: number;
  /** Ожидаемая чистая выручка, аден. */
  net: number;
  /** Сколько MEM можно выкупить на выручку. */
  buyback: number;
  /** Остаток адены после выкупа. */
  remainder: number;
  /** Выручка − стоимость обратного выкупа того же количества MEM, аден. */
  profit: number;
  roiPct: number | null;
}

export interface Cycle {
  id: string;
  startTs: number;
  /** null — цикл активен. */
  endTs: number | null;
  /** Актив, с которого начинается цикл: определяет порядок этапов. */
  base: Asset;
  /** Справочные цены, указанные при завершении цикла. */
  ref?: RefPrices;
  /** Прогнозы анализатора маршрутов для сделок, перенесённых оттуда (в одном цикле могут быть оба маршрута). */
  forecasts?: Forecast[];
}

export interface Initial {
  mem: number;
  col: number;
  aden: number;
  /** Средняя цена приобретения имеющихся MEM, аден; null — неизвестна. */
  memCost: number | null;
}

export interface Settings {
  /** Комиссия покупки MEM по умолчанию, %. */
  buyFeePct: number;
  /** Комиссия продажи CoL по умолчанию, %. */
  sellFeePct: number;
  /** Комиссия прямой продажи MEM за адену по умолчанию, %. */
  directFeePct: number;
  /** Текущие справочные цены. */
  ref: RefPrices;
}

export interface Ledger {
  initial: Initial;
  /** Циклы в хронологическом порядке; номер цикла — позиция в списке. */
  cycles: Cycle[];
  ops: Op[];
  flows: Flow[];
  settings: Settings;
}

export const ASSET_LABEL: Record<Asset, string> = { mem: 'MEM', col: 'CoL', aden: 'Адена' };
export const ASSET_UNIT: Record<Asset, string> = { mem: 'MEM', col: 'CoL', aden: 'аден' };

export const OP_FROM: Record<OpType, Asset> = { sellMem: 'mem', sellMemAden: 'mem', sellCol: 'col', buyMem: 'aden' };
export const OP_TO: Record<OpType, Asset> = { sellMem: 'col', sellMemAden: 'aden', sellCol: 'aden', buyMem: 'mem' };
export const OP_LABEL: Record<OpType, string> = {
  sellMem: 'Продажа MEM за CoL',
  sellMemAden: 'Продажа MEM напрямую за адену',
  sellCol: 'Продажа CoL за адену',
  buyMem: 'Покупка MEM за адену',
};
export const OP_SHORT: Record<OpType, string> = { sellMem: 'MEM → CoL', sellMemAden: 'MEM → Адена', sellCol: 'CoL → Адена', buyMem: 'Адена → MEM' };

/** Этап, к которому относится операция: обе продажи MEM — один этап. */
export const STAGE_OF: Record<OpType, StageType> = { sellMem: 'sellMem', sellMemAden: 'sellMem', sellCol: 'sellCol', buyMem: 'buyMem' };

/** Порядок этапов цикла в зависимости от начального актива. */
export const STAGE_ORDER: Record<Asset, StageType[]> = {
  mem: ['sellMem', 'sellCol', 'buyMem'],
  col: ['sellCol', 'buyMem', 'sellMem'],
  aden: ['buyMem', 'sellMem', 'sellCol'],
};

/** Типы операций в порядке этапов цикла (для выбора в форме). */
export function opOrder(base: Asset): OpType[] {
  return STAGE_ORDER[base].flatMap((t): OpType[] => (t === 'sellMem' ? ['sellMem', 'sellMemAden'] : [t]));
}

/** Комиссия операции по умолчанию из настроек. */
export function feeOf(type: OpType, s: Settings): number {
  return type === 'sellCol' ? s.sellFeePct : type === 'sellMemAden' ? s.directFeePct : type === 'buyMem' ? s.buyFeePct : 0;
}

// ───────── Округление ─────────

/** CoL — до 4 знаков после запятой (как цена MEM в CoL). */
export const roundCol = (x: number) => Math.round(x * 1e4) / 1e4 + 0;
const EPS = 1e-9;

// ───────── Одна операция ─────────

export interface OpMath {
  /** Изменение балансов. */
  d: Bal;
  /** MEM: продано (sellMem, sellMemAden) или куплено (buyMem). */
  mem: number;
  /** CoL: получено (sellMem) или продано (sellCol). */
  col: number;
  /** Сумма до комиссии, аден: продажи — валовая выручка, buyMem — стоимость покупки. */
  gross: number;
  /** Комиссия, аден. */
  fee: number;
  /** Продажи за адену — фактически получено адены, buyMem — всего потрачено адены с комиссией. */
  net: number;
}

/** CoL, полученные при продаже MEM: введённые вручную или количество × цена. */
export function colReceived(op: Pick<Op, 'qty' | 'price' | 'col'>): number {
  return op.col ?? roundCol(op.qty * op.price);
}

/** Продажа за адену: валовая выручка ⌊количество × цена⌋, на руки ⌊выручка × (1 − комиссия)⌋. */
export function saleOf(exact: number, feePct: number): { gross: number; fee: number; net: number } {
  const gross = floorSafe(exact);
  const net = floorSafe((exact * (100 - feePct)) / 100);
  return { gross, fee: gross - net, net };
}

/**
 * Суммы операции. Дробной адены не бывает: при продаже за адену полученная сумма округляется вниз,
 * комиссия покупки — вверх (как в калькуляторе, в неблагоприятную для трейдера сторону).
 */
export function opMath(op: Pick<Op, 'type' | 'qty' | 'price' | 'col' | 'feePct'>): OpMath {
  switch (op.type) {
    case 'sellMem': {
      const col = colReceived(op);
      return { d: { mem: -op.qty, col, aden: 0 }, mem: op.qty, col, gross: 0, fee: 0, net: 0 };
    }
    case 'sellMemAden': {
      const { gross, fee, net } = saleOf(op.qty * op.price, op.feePct);
      return { d: { mem: -op.qty, col: 0, aden: net }, mem: op.qty, col: 0, gross, fee, net };
    }
    case 'sellCol': {
      const { gross, fee, net } = saleOf(op.qty * op.price, op.feePct);
      return { d: { mem: 0, col: -op.qty, aden: net }, mem: 0, col: op.qty, gross, fee, net };
    }
    case 'buyMem': {
      const gross = op.qty * op.price;
      const fee = buyFeeOf(gross, op.feePct);
      return { d: { mem: op.qty, col: 0, aden: -(gross + fee) }, mem: op.qty, col: 0, gross, fee, net: gross + fee };
    }
  }
}

// ───────── Себестоимость (средневзвешенная) ─────────
// Для MEM и CoL хранится количество, количество с известной себестоимостью и их общая стоимость.
// При продаже MEM за CoL себестоимость переходит к полученным CoL; при продаже CoL за адену
// реализуется прибыль = полученная адена − себестоимость проданных CoL; при прямой продаже MEM
// за адену — полученная адена − себестоимость проданных MEM. Каждая единица реализуется один раз,
// поэтому оба маршрута в одном цикле не дают двойного учёта прибыли. Если себестоимость
// части единиц неизвестна, прибыль по ним не считается (не выдумывается).

interface Pool {
  q: number;
  /** Количество с известной себестоимостью. */
  kq: number;
  /** Себестоимость этого количества, аден. */
  kc: number;
}

function take(p: Pool, s: number): { kq: number; kc: number } {
  const avail = Math.max(0, p.q);
  const part = Math.min(s, avail);
  const f = avail > EPS ? part / avail : 0;
  const kq = p.kq * f;
  const kc = p.kc * f;
  p.kq -= kq;
  p.kc -= kc;
  p.q -= s;
  if (p.q <= EPS) {
    p.kq = 0;
    p.kc = 0;
  }
  return { kq, kc };
}

function put(p: Pool, n: number, knownQty: number, cost: number) {
  if (p.q < 0) {
    // погашение «минуса»: в остаток идёт только то, что превышает долг
    const debt = -p.q;
    const keep = Math.max(0, n - debt);
    const f = n > EPS ? keep / n : 0;
    p.q += n;
    p.kq += knownQty * f;
    p.kc += cost * f;
    return;
  }
  p.q += n;
  p.kq += knownQty;
  p.kc += cost;
}

/** Средняя себестоимость единицы, если она известна для всего остатка. */
function avgCost(p: Pool): number | null {
  if (p.q <= EPS) return null;
  if (p.kq < p.q - 1e-6) return null;
  return p.kc / p.q;
}

// ───────── Результаты ─────────

export interface OpRow {
  kind: 'op';
  op: Op;
  m: OpMath;
  /** Баланс после операции. */
  after: Bal;
  /** Продажи за адену: реализованная прибыль по единицам с известной себестоимостью; null — неизвестна. */
  realized: number | null;
  /** Продажи за адену: доля проданного с известной себестоимостью (0…1). */
  coverage: number;
  /** Продажи за адену: себестоимость проданного с известной себестоимостью. */
  costSold: number;
  /** Активы, баланс которых эта операция увела в минус. */
  overdraw: Asset[];
}

export interface FlowRow {
  kind: 'flow';
  flow: Flow;
  after: Bal;
  overdraw: Asset[];
}

export type EventRow = OpRow | FlowRow;

export type StageState = 'waiting' | 'todo' | 'active' | 'done';

export interface Stage {
  type: StageType;
  from: Asset;
  to: Asset;
  /** Сколько исходного актива нужно обработать на этапе. */
  pool: number;
  /** Сколько уже обработано (продано / потрачено). */
  processed: number;
  /** Сколько осталось. */
  remaining: number;
  /** Сколько получено целевого актива (этап продажи MEM — CoL). */
  received: number;
  /** Этап продажи MEM: продано напрямую за адену. */
  direct: { mem: number; aden: number } | null;
  /** 0…1. */
  progress: number;
  state: StageState;
}

export type ResultBasis = 'realized' | 'value' | 'base';

export interface CycleResultView {
  /** По чему определён результат: реализованная прибыль, оценка капитала или прирост базового актива. */
  basis: ResultBasis;
  /** Значение: аден (realized, value) или количество базового актива (base). */
  value: number;
  roiPct: number | null;
  status: Status;
}

export interface CycleView {
  cycle: Cycle;
  no: number;
  active: boolean;
  /** Баланс на начало цикла (конечный баланс предыдущего). */
  start: Bal;
  /** Баланс на конец (у активного цикла — текущий). */
  end: Bal;
  deposits: Bal;
  withdrawals: Bal;
  /** Пополнения − выводы. */
  flowsNet: Bal;
  /** Изменение от торговли: конец − начало − (пополнения − выводы). */
  trade: Bal;
  events: EventRow[];
  opCount: number;
  /** Продано MEM за CoL. */
  memSold: number;
  colFromMem: number;
  /** Продано MEM напрямую за адену. */
  memSoldDirect: number;
  directGross: number;
  directFee: number;
  directNet: number;
  colSold: number;
  adenGross: number;
  sellFee: number;
  adenNet: number;
  memBought: number;
  buyCost: number;
  buyFee: number;
  adenSpent: number;
  avg: {
    /** Средняя цена продажи MEM, CoL. */
    memCol: number | null;
    /** Средняя цена прямой продажи MEM до комиссии, аден. */
    memAden: number | null;
    /** Фактически получено за 1 MEM при прямой продаже после комиссии, аден. */
    memAdenNet: number | null;
    /** Средняя цена продажи CoL до комиссии, аден. */
    colGross: number | null;
    /** Фактически получено за 1 CoL после комиссии, аден. */
    colNet: number | null;
    /** Средняя цена покупки MEM без комиссии, аден. */
    buy: number | null;
    /** Фактическая стоимость 1 MEM с комиссией, аден. */
    buyWithFee: number | null;
  };
  fees: number;
  /** Торговый оборот: продажи CoL и MEM за адену до комиссии + покупки MEM, аден. */
  turnover: number;
  realized: {
    /** Реализованная прибыль по проданному с известной себестоимостью, аден; null — неизвестна. */
    profit: number | null;
    /** Часть проданного без известной себестоимости. */
    partial: boolean;
    /** Себестоимость проданного (известная часть), аден. */
    costSold: number;
    roiPct: number | null;
  };
  base: Asset;
  /** Базовый актив в обороте: начальный баланс + пополнения − выводы. */
  baseCapital: number;
  baseGrowth: number;
  baseGrowthPct: number | null;
  /** Оценка по справочным ценам (если указаны все нужные). */
  value: { ref: RefPrices; start: number; end: number; growth: number; roiPct: number | null } | null;
  result: CycleResultView | null;
  stages: Stage[];
  /** Этапы, на которых остались необработанные активы. */
  pending: Stage[];
  durationMs: number;
  /** Прогнозы анализатора маршрутов для операций, которые есть в цикле (удалённая операция уносит свой прогноз). */
  forecasts: Forecast[];
}

export interface Overdraw {
  cycleNo: number;
  eventId: string;
  asset: Asset;
  value: number;
}

export interface LedgerView {
  cycles: CycleView[];
  active: CycleView | null;
  last: CycleView | null;
  balance: Bal;
  /** Средняя себестоимость 1 MEM на руках (если известна для всего остатка). */
  memCost: number | null;
  /** Средняя себестоимость 1 CoL на руках. */
  colCost: number | null;
  /** Операции и выводы, после которых баланс стал отрицательным. */
  overdraws: Overdraw[];
  /** Последняя покупка MEM: цена и комиссия (для подсказок). */
  lastBuy: { price: number; feePct: number } | null;
}

const add = (a: Bal, b: Bal): Bal => ({ mem: a.mem + b.mem, col: roundCol(a.col + b.col), aden: a.aden + b.aden });
const sub = (a: Bal, b: Bal): Bal => ({ mem: a.mem - b.mem, col: roundCol(a.col - b.col), aden: a.aden - b.aden });

/** Значение баланса по справочным ценам; null — не хватает цены для имеющегося актива. */
export function valueOf(b: Bal, ref: RefPrices): number | null {
  if (Math.abs(b.mem) > EPS && ref.mem == null) return null;
  if (Math.abs(b.col) > EPS && ref.col == null) return null;
  return b.mem * (ref.mem ?? 0) + b.col * (ref.col ?? 0) + b.aden;
}

const sign = (v: number, eps: number): Status => (v > eps ? 'profit' : v < -eps ? 'loss' : 'even');

/** Минимальный остаток, при котором этап считается незавершённым. */
function stageDust(asset: Asset, lastBuy: LedgerView['lastBuy']): number {
  if (asset === 'aden') return lastBuy ? buyCostOf(1, lastBuy.price, lastBuy.feePct) : 1;
  return 1; // MEM — целые; меньше 1 CoL продать нельзя
}

function stagesOf(base: Asset, start: Bal, flowsNet: Bal, processed: Bal, recv: Record<StageType, Bal>, direct: { mem: number; aden: number }, lastBuy: LedgerView['lastBuy']): Stage[] {
  const order = STAGE_ORDER[base];
  const stages: Stage[] = [];
  // Полученное на предыдущих этапах: первый этап обрабатывает начальный капитал, следующие — ещё и то,
  // что пришло с этапов раньше. Результат последнего этапа — итог цикла, а не объём первого.
  const earlier: Bal = { ...ZERO };
  for (let i = 0; i < order.length; i++) {
    const type = order[i];
    const from = OP_FROM[type];
    const to = OP_TO[type];
    const pool = Math.max(0, start[from] + flowsNet[from] + earlier[from], processed[from]);
    const done = processed[from];
    const remaining = from === 'col' ? roundCol(pool - done) : pool - done;
    const dust = stageDust(from, lastBuy);
    const finished = remaining < dust - EPS;
    let state: StageState;
    if (pool <= EPS && done <= EPS) state = 'waiting';
    else if (finished) state = 'done';
    else if (done > EPS) state = 'active';
    else state = 'todo';
    const progress = state === 'done' ? 1 : pool > EPS ? Math.min(1, done / pool) : 0;
    stages.push({ type, from, to, pool, processed: done, remaining: Math.max(0, remaining), received: recv[type][to], direct: type === 'sellMem' ? { ...direct } : null, progress, state });
    earlier.mem += recv[type].mem;
    earlier.col = roundCol(earlier.col + recv[type].col);
    earlier.aden += recv[type].aden;
  }
  // Этап без объёма ждёт предыдущий; если все предыдущие завершены и обрабатывать нечего — он тоже завершён.
  for (let i = 0; i < stages.length; i++) {
    if (stages[i].state === 'waiting' && stages.slice(0, i).every((s) => s.state === 'done')) stages[i].state = i === 0 ? 'waiting' : 'done';
  }
  return stages;
}

function cmpEvents(a: { ts: number; ord: number }, b: { ts: number; ord: number }) {
  return a.ts - b.ts || a.ord - b.ord;
}

/** Пересчёт всего учёта: балансы, себестоимость, итоги каждого цикла. */
export function simulate(l: Ledger, now = Date.now()): LedgerView {
  const bal: Bal = { mem: l.initial.mem, col: l.initial.col, aden: l.initial.aden };
  const mem: Pool = { q: l.initial.mem, kq: l.initial.memCost != null ? l.initial.mem : 0, kc: l.initial.memCost != null ? l.initial.mem * l.initial.memCost : 0 };
  const col: Pool = { q: l.initial.col, kq: 0, kc: 0 };
  const overdraws: Overdraw[] = [];
  let lastBuy: LedgerView['lastBuy'] = null;

  // события по циклам: пополнения/выводы раньше операций с той же датой
  const byCycle = new Map<string, { ts: number; ord: number; ev: Op | Flow; kind: 'op' | 'flow' }[]>();
  l.cycles.forEach((c) => byCycle.set(c.id, []));
  l.flows.forEach((f, i) => byCycle.get(f.cycleId)?.push({ ts: f.ts, ord: i, ev: f, kind: 'flow' }));
  l.ops.forEach((o, i) => byCycle.get(o.cycleId)?.push({ ts: o.ts, ord: l.flows.length + i, ev: o, kind: 'op' }));

  const views: CycleView[] = [];
  l.cycles.forEach((cycle, idx) => {
    const no = idx + 1;
    const start: Bal = { ...bal };
    const deposits: Bal = { ...ZERO };
    const withdrawals: Bal = { ...ZERO };
    const processed: Bal = { ...ZERO };
    const recv: Record<StageType, Bal> = { sellMem: { ...ZERO }, sellCol: { ...ZERO }, buyMem: { ...ZERO } };
    const events: EventRow[] = [];
    const t = { memSold: 0, colFromMem: 0, memDirect: 0, directExact: 0, directGross: 0, directFee: 0, directNet: 0, colSold: 0, colGrossExact: 0, adenGross: 0, sellFee: 0, adenNet: 0, memBought: 0, buyCost: 0, buyFee: 0, adenSpent: 0 };
    let realized = 0;
    let costSold = 0;
    // проданные за адену единицы (CoL и MEM) и та их часть, себестоимость которой известна
    let soldUnits = 0;
    let knownUnits = 0;
    let opCount = 0;

    const evs = (byCycle.get(cycle.id) ?? []).sort(cmpEvents);
    for (const e of evs) {
      const before = { ...bal };
      if (e.kind === 'flow') {
        const f = e.ev as Flow;
        const sgn = f.kind === 'deposit' ? 1 : -1;
        (f.kind === 'deposit' ? deposits : withdrawals)[f.asset] += f.amount;
        bal[f.asset] = f.asset === 'col' ? roundCol(bal.col + sgn * f.amount) : bal[f.asset] + sgn * f.amount;
        if (f.asset !== 'aden') {
          const p = f.asset === 'mem' ? mem : col;
          if (f.kind === 'deposit') put(p, f.amount, f.unitCost != null ? f.amount : 0, f.unitCost != null ? f.unitCost * f.amount : 0);
          else take(p, f.amount);
        }
        const overdraw = ASSETS.filter((a) => sgn < 0 && a === f.asset && bal[a] < -EPS);
        overdraw.forEach((a) => overdraws.push({ cycleNo: no, eventId: f.id, asset: a, value: bal[a] }));
        events.push({ kind: 'flow', flow: f, after: { ...bal }, overdraw });
        continue;
      }
      const op = e.ev as Op;
      opCount++;
      const m = opMath(op);
      let opRealized: number | null = null;
      let coverage = 0;
      let opCost = 0;
      if (op.type === 'sellMem') {
        const k = take(mem, op.qty);
        const share = op.qty > 0 ? k.kq / op.qty : 0;
        put(col, m.col, m.col * share, k.kc);
        t.memSold += op.qty;
        t.colFromMem += m.col;
        processed.mem += op.qty;
        recv.sellMem.col = roundCol(recv.sellMem.col + m.col);
      } else if (op.type === 'sellMemAden') {
        const k = take(mem, op.qty);
        coverage = op.qty > 0 ? Math.min(1, k.kq / op.qty) : 0;
        opCost = k.kc;
        if (coverage > 1e-9) opRealized = m.net * coverage - k.kc;
        realized += opRealized ?? 0;
        costSold += k.kc;
        soldUnits += op.qty;
        knownUnits += op.qty * coverage;
        t.memDirect += op.qty;
        t.directExact += op.qty * op.price;
        t.directGross += m.gross;
        t.directFee += m.fee;
        t.directNet += m.net;
        processed.mem += op.qty;
        recv.sellMem.aden += m.net;
      } else if (op.type === 'sellCol') {
        const k = take(col, op.qty);
        coverage = op.qty > 0 ? Math.min(1, k.kq / op.qty) : 0;
        opCost = k.kc;
        if (coverage > 1e-9) opRealized = m.net * coverage - k.kc;
        realized += opRealized ?? 0;
        costSold += k.kc;
        soldUnits += op.qty;
        knownUnits += op.qty * coverage;
        t.colSold += op.qty;
        t.colGrossExact += op.qty * op.price;
        t.adenGross += m.gross;
        t.sellFee += m.fee;
        t.adenNet += m.net;
        processed.col += op.qty;
        recv.sellCol.aden += m.net;
      } else {
        put(mem, op.qty, op.qty, m.net);
        t.memBought += op.qty;
        t.buyCost += m.gross;
        t.buyFee += m.fee;
        t.adenSpent += m.net;
        processed.aden += m.net;
        recv.buyMem.mem += op.qty;
        lastBuy = { price: op.price, feePct: op.feePct };
      }
      const next = add(bal, m.d);
      bal.mem = next.mem;
      bal.col = next.col;
      bal.aden = next.aden;
      const overdraw = ASSETS.filter((a) => m.d[a] < 0 && bal[a] < -EPS && bal[a] < before[a]);
      overdraw.forEach((a) => overdraws.push({ cycleNo: no, eventId: op.id, asset: a, value: bal[a] }));
      events.push({ kind: 'op', op, m, after: { ...bal }, realized: opRealized, coverage, costSold: opCost, overdraw });
    }

    const end: Bal = { ...bal };
    const flowsNet = sub(deposits, withdrawals);
    const trade = sub(sub(end, start), flowsNet);
    const base = cycle.base;
    const baseCapital = start[base] + flowsNet[base];
    const baseGrowth = trade[base];
    const realizedKnown = soldUnits > EPS && knownUnits > EPS;
    const partial = realizedKnown && knownUnits < soldUnits - 1e-6;
    const realizedView = {
      profit: realizedKnown ? realized : null,
      partial,
      costSold,
      roiPct: realizedKnown && costSold > EPS ? (realized / costSold) * 100 : null,
    };

    const active = cycle.endTs == null;
    const ref = active ? l.settings.ref : (cycle.ref ?? { mem: null, col: null });
    const capital = add(start, flowsNet);
    const vStart = valueOf(capital, ref);
    const vEnd = valueOf(end, ref);
    const vGrowth = valueOf(trade, ref);
    const value = vStart != null && vEnd != null && vGrowth != null && (ref.mem != null || ref.col != null) ? { ref, start: vStart, end: vEnd, growth: vGrowth, roiPct: vStart > EPS ? (vGrowth / vStart) * 100 : null } : null;

    const baseEps = base === 'col' ? 1e-6 : 0.5;
    let result: CycleResultView | null = null;
    if (opCount > 0) {
      if (realizedView.profit != null && !partial) {
        result = { basis: 'realized', value: realizedView.profit, roiPct: realizedView.roiPct, status: sign(Math.round(realizedView.profit), 0.5) };
      } else if (value) {
        result = { basis: 'value', value: value.growth, roiPct: value.roiPct, status: sign(Math.round(value.growth), 0.5) };
      } else {
        result = { basis: 'base', value: baseGrowth, roiPct: baseCapital > EPS ? (baseGrowth / baseCapital) * 100 : null, status: sign(baseGrowth, baseEps) };
      }
    }

    const stages = stagesOf(base, start, flowsNet, processed, recv, { mem: t.memDirect, aden: t.directNet }, lastBuy);
    const opIds = new Set(events.flatMap((e) => (e.kind === 'op' ? [e.op.id] : [])));
    views.push({
      forecasts: (cycle.forecasts ?? []).filter((f) => opIds.has(f.opId)),
      cycle,
      no,
      active,
      start,
      end,
      deposits,
      withdrawals,
      flowsNet,
      trade,
      events,
      opCount,
      memSold: t.memSold,
      colFromMem: roundCol(t.colFromMem),
      memSoldDirect: t.memDirect,
      directGross: t.directGross,
      directFee: t.directFee,
      directNet: t.directNet,
      colSold: roundCol(t.colSold),
      adenGross: t.adenGross,
      sellFee: t.sellFee,
      adenNet: t.adenNet,
      memBought: t.memBought,
      buyCost: t.buyCost,
      buyFee: t.buyFee,
      adenSpent: t.adenSpent,
      avg: {
        memCol: t.memSold > 0 ? t.colFromMem / t.memSold : null,
        memAden: t.memDirect > 0 ? t.directExact / t.memDirect : null,
        memAdenNet: t.memDirect > 0 ? t.directNet / t.memDirect : null,
        colGross: t.colSold > EPS ? t.colGrossExact / t.colSold : null,
        colNet: t.colSold > EPS ? t.adenNet / t.colSold : null,
        buy: t.memBought > 0 ? t.buyCost / t.memBought : null,
        buyWithFee: t.memBought > 0 ? t.adenSpent / t.memBought : null,
      },
      fees: t.sellFee + t.directFee + t.buyFee,
      turnover: t.adenGross + t.directGross + t.buyCost,
      realized: realizedView,
      base,
      baseCapital,
      baseGrowth,
      baseGrowthPct: baseCapital > EPS ? (baseGrowth / baseCapital) * 100 : null,
      value,
      result,
      stages,
      pending: stages.filter((s) => s.state === 'todo' || s.state === 'active'),
      durationMs: Math.max(0, (cycle.endTs ?? now) - cycle.startTs),
    });
  });

  const activeView = views.find((v) => v.active) ?? null;
  return {
    cycles: views,
    active: activeView,
    last: views[views.length - 1] ?? null,
    balance: { ...bal },
    memCost: avgCost(mem),
    colCost: avgCost(col),
    overdraws,
    lastBuy,
  };
}

// ───────── Помощники для интерфейса ─────────

/** Начальный актив нового цикла: прежний, если он есть на балансе, иначе MEM → CoL → адена. */
export function suggestBase(b: Bal, prev?: Asset | null): Asset {
  const has = (a: Asset) => (a === 'aden' ? b.aden >= 1 : b[a] >= 1);
  if (prev && has(prev)) return prev;
  if (has('mem')) return 'mem';
  if (has('col')) return 'col';
  return 'aden';
}

/** Ключи «перерасходов» для сравнения до и после изменения. */
export const overdrawKeys = (v: LedgerView) => new Set(v.overdraws.map((o) => `${o.eventId}:${o.asset}`));

/** Новые отрицательные балансы, появившиеся после изменения учёта. */
export function newOverdraws(before: LedgerView, after: LedgerView): Overdraw[] {
  const was = overdrawKeys(before);
  return after.overdraws.filter((o) => !was.has(`${o.eventId}:${o.asset}`));
}

/** Сколько MEM можно купить на имеющуюся адену. */
export const maxBuy = (aden: number, price: number, feePct: number) => maxAffordable(Math.floor(Math.max(0, aden)), price, feePct);

/** Пустой учёт с начальным балансом и первым циклом. */
export function createLedger(initial: Initial, settings: Settings, cycle: Cycle): Ledger {
  return { initial, cycles: [cycle], ops: [], flows: [], settings };
}
