// Статистика по завершённым циклам и всем операциям.

import { ZERO, valueOf, type Bal, type CycleView, type LedgerView, type RefPrices, type ResultBasis } from './ledger';

export const DAY = 24 * 60 * 60 * 1000;

export interface PeriodStat {
  /** Реализованная прибыль по продажам CoL и MEM за адену в периоде, аден. */
  realized: number;
  /** Были ли в периоде продажи с известной себестоимостью. */
  hasRealized: boolean;
  /** Прирост MEM по циклам, завершённым в периоде. */
  memGrowth: number;
  cycles: number;
}

export interface LedgerStats {
  completed: number;
  profitable: number;
  losing: number;
  even: number;
  profitablePct: number | null;
  /** Прирост MEM от торговли по завершённым циклам (без пополнений и выводов). */
  memGrowth: number;
  /** Реализованная прибыль по всем продажам за адену (CoL и прямые продажи MEM) с известной себестоимостью, аден. */
  realized: number;
  hasRealized: boolean;
  /** Продано CoL без известной себестоимости (прибыль по ним не считается). */
  colUnknown: number;
  /** Продано MEM напрямую без известной себестоимости. */
  memUnknown: number;
  /** Уплачено комиссий по всем операциям, аден. */
  fees: number;
  /** Оборот по всем операциям, аден. */
  turnover: number;
  /** Продано MEM за CoL. */
  memSold: number;
  /** Продано MEM напрямую за адену. */
  memSoldDirect: number;
  memBought: number;
  colSold: number;
  /** Средняя рентабельность завершённого цикла, %. */
  avgRoiPct: number | null;
  /** Основания, по которым посчитана рентабельность циклов. */
  roiBases: ResultBasis[];
  /** Средний прирост базового актива за цикл, %. */
  avgBaseGrowthPct: number | null;
  avgDurationMs: number | null;
  periods: { day: PeriodStat; week: PeriodStat; month: PeriodStat; all: PeriodStat };
  /** Самый прибыльный завершённый цикл. */
  best: CycleView | null;
  deposits: Bal;
  withdrawals: Bal;
  balance: Bal;
  /** Текущий капитал по справочным ценам. */
  value: number | null;
}

/** Начало текущих суток (местное время). */
export function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function ledgerStats(v: LedgerView, ref: RefPrices, now = Date.now()): LedgerStats {
  const done = v.cycles.filter((c) => !c.active);
  const withResult = done.filter((c) => c.result);
  const profitable = withResult.filter((c) => c.result!.status === 'profit').length;
  const losing = withResult.filter((c) => c.result!.status === 'loss').length;
  const even = withResult.filter((c) => c.result!.status === 'even').length;

  const bounds = { day: startOfDay(now), week: now - 7 * DAY, month: now - 30 * DAY, all: -Infinity };
  const periods = Object.fromEntries(Object.keys(bounds).map((k) => [k, { realized: 0, hasRealized: false, memGrowth: 0, cycles: 0 } as PeriodStat])) as LedgerStats['periods'];

  let realized = 0;
  let hasRealized = false;
  let colUnknown = 0;
  let memUnknown = 0;
  const deposits = { ...ZERO };
  const withdrawals = { ...ZERO };
  for (const c of v.cycles) {
    for (const e of c.events) {
      if (e.kind === 'flow') continue;
      if (e.op.type !== 'sellCol' && e.op.type !== 'sellMemAden') continue;
      if (e.op.type === 'sellCol') colUnknown += e.op.qty * (1 - e.coverage);
      else memUnknown += e.op.qty * (1 - e.coverage);
      if (e.realized == null) continue;
      realized += e.realized;
      hasRealized = true;
      for (const [k, from] of Object.entries(bounds)) {
        if (e.op.ts >= from) {
          periods[k as keyof typeof bounds].realized += e.realized;
          periods[k as keyof typeof bounds].hasRealized = true;
        }
      }
    }
    for (const a of ['mem', 'col', 'aden'] as const) {
      deposits[a] += c.deposits[a];
      withdrawals[a] += c.withdrawals[a];
    }
  }
  for (const c of done) {
    for (const [k, from] of Object.entries(bounds)) {
      if ((c.cycle.endTs ?? 0) >= from) {
        periods[k as keyof typeof bounds].memGrowth += c.trade.mem;
        periods[k as keyof typeof bounds].cycles++;
      }
    }
  }

  // Самый прибыльный: по прибыли в адене (реализованной или оценочной), иначе по приросту базового актива
  const inAden = withResult.filter((c) => c.result!.basis !== 'base');
  const best = inAden.length
    ? inAden.reduce((a, b) => (b.result!.value > a.result!.value ? b : a))
    : withResult.length
      ? withResult.reduce((a, b) => ((b.result!.roiPct ?? -Infinity) > (a.result!.roiPct ?? -Infinity) ? b : a))
      : null;

  const rois = withResult.filter((c) => c.result!.roiPct != null);
  return {
    completed: done.length,
    profitable,
    losing,
    even,
    profitablePct: withResult.length ? (profitable / withResult.length) * 100 : null,
    memGrowth: done.reduce((s, c) => s + c.trade.mem, 0),
    realized,
    hasRealized,
    colUnknown: Math.round(colUnknown * 1e4) / 1e4,
    memUnknown: Math.round(memUnknown),
    fees: v.cycles.reduce((s, c) => s + c.fees, 0),
    turnover: v.cycles.reduce((s, c) => s + c.turnover, 0),
    memSold: v.cycles.reduce((s, c) => s + c.memSold, 0),
    memSoldDirect: v.cycles.reduce((s, c) => s + c.memSoldDirect, 0),
    memBought: v.cycles.reduce((s, c) => s + c.memBought, 0),
    colSold: v.cycles.reduce((s, c) => s + c.colSold, 0),
    avgRoiPct: mean(rois.map((c) => c.result!.roiPct!)),
    roiBases: [...new Set(rois.map((c) => c.result!.basis))],
    avgBaseGrowthPct: mean(done.filter((c) => c.baseGrowthPct != null && c.opCount > 0).map((c) => c.baseGrowthPct!)),
    avgDurationMs: mean(done.map((c) => c.durationMs)),
    periods,
    best,
    deposits,
    withdrawals,
    balance: v.balance,
    value: ref.mem != null || ref.col != null ? valueOf(v.balance, ref) : null,
  };
}

export interface CyclePoint {
  no: number;
  ts: number;
  /** MEM на конец цикла. */
  mem: number;
  /** Прирост MEM от торговли за цикл. */
  memGrowth: number;
  /** Накопленная реализованная прибыль на конец цикла, аден. */
  cumRealized: number;
  /** Стоимость капитала на конец цикла по справочным ценам цикла. */
  value: number | null;
  buyWithFee: number | null;
  memCol: number | null;
  /** Средняя цена прямой продажи MEM за адену. */
  memAden: number | null;
  colGross: number | null;
  roiPct: number | null;
  basis: ResultBasis | null;
}

/** Точки для графиков: по одной на завершённый цикл. */
export function cycleSeries(v: LedgerView): CyclePoint[] {
  let cum = 0;
  return v.cycles
    .filter((c) => !c.active)
    .map((c) => {
      cum += c.realized.profit ?? 0;
      return {
        no: c.no,
        ts: c.cycle.endTs ?? c.cycle.startTs,
        mem: c.end.mem,
        memGrowth: c.trade.mem,
        cumRealized: cum,
        value: c.value?.end ?? null,
        buyWithFee: c.avg.buyWithFee,
        memCol: c.avg.memCol,
        memAden: c.avg.memAden,
        colGross: c.avg.colGross,
        roiPct: c.result?.roiPct ?? null,
        basis: c.result?.basis ?? null,
      };
    });
}
