import type { Listing, Trade } from '../domain/types';
import { DAY, HOUR } from '../lib/time';
import { median } from './stats';

export interface Position {
  itemId: string;
  qty: number;
  /** Остаточная себестоимость запаса (средневзвешенная, вкл. комиссии покупки). */
  costBasis: number;
  avgCost: number | null;
  realized: number;
  boughtQty: number;
  boughtCost: number;
  soldQty: number;
  proceeds: number;
  /** Средняя продолжительность удержания проданных единиц (FIFO), ч. */
  avgHoldH: number | null;
  /** Продано больше, чем куплено (ошибка в журнале). */
  oversold: number;
}

export interface RealizedEvent {
  ts: number;
  itemId: string;
  pnl: number;
}

export interface PortfolioResult {
  positions: Map<string, Position>;
  realizedEvents: RealizedEvent[];
  totalRealized: number;
  totalCostBasis: number;
  totalBought: number;
  avgHoldH: number | null;
  warnings: string[];
}

/**
 * Учёт по средневзвешенной стоимости; длительность удержания — по FIFO-лотам.
 * Реальные сделки никогда не смешиваются с наблюдениями рынка.
 */
export function computePortfolio(trades: Trade[]): PortfolioResult {
  const sorted = [...trades].sort((a, b) => a.ts - b.ts || (a.side === 'buy' ? -1 : 1));
  const positions = new Map<string, Position>();
  const lots = new Map<string, { ts: number; qty: number }[]>();
  const holdSum = new Map<string, { w: number; h: number }>();
  const realizedEvents: RealizedEvent[] = [];
  const warnings: string[] = [];
  let gW = 0;
  let gH = 0;

  for (const t of sorted) {
    let pos = positions.get(t.itemId);
    if (!pos) {
      pos = { itemId: t.itemId, qty: 0, costBasis: 0, avgCost: null, realized: 0, boughtQty: 0, boughtCost: 0, soldQty: 0, proceeds: 0, avgHoldH: null, oversold: 0 };
      positions.set(t.itemId, pos);
    }
    if (t.side === 'buy') {
      const cost = t.qty * t.price + (t.fee || 0);
      pos.qty += t.qty;
      pos.costBasis += cost;
      pos.boughtQty += t.qty;
      pos.boughtCost += cost;
      (lots.get(t.itemId) ?? lots.set(t.itemId, []).get(t.itemId)!).push({ ts: t.ts, qty: t.qty });
    } else {
      const proceeds = t.qty * t.price - (t.fee || 0);
      const coveredQty = Math.min(t.qty, pos.qty);
      const avg = pos.qty > 0 ? pos.costBasis / pos.qty : 0;
      const cogs = avg * coveredQty;
      if (t.qty > pos.qty) {
        pos.oversold += t.qty - pos.qty;
        warnings.push(`Продажа ${t.qty} шт. превышает запас (${pos.qty} шт.) — проверьте журнал.`);
      }
      // выручка за непокрытую часть не считается прибылью (нет себестоимости)
      const coveredProceeds = t.qty > 0 ? proceeds * (coveredQty / t.qty) : 0;
      const pnl = coveredProceeds - cogs;
      pos.realized += pnl;
      pos.costBasis -= cogs;
      pos.qty -= coveredQty;
      if (pos.qty === 0) pos.costBasis = 0;
      pos.soldQty += t.qty;
      pos.proceeds += proceeds;
      realizedEvents.push({ ts: t.ts, itemId: t.itemId, pnl });
      // FIFO для времени удержания
      let rem = coveredQty;
      const q = lots.get(t.itemId) ?? [];
      const hs = holdSum.get(t.itemId) ?? { w: 0, h: 0 };
      while (rem > 0 && q.length) {
        const lot = q[0];
        const take = Math.min(rem, lot.qty);
        const h = (t.ts - lot.ts) / HOUR;
        hs.w += take;
        hs.h += take * h;
        gW += take;
        gH += take * h;
        lot.qty -= take;
        rem -= take;
        if (lot.qty === 0) q.shift();
      }
      holdSum.set(t.itemId, hs);
    }
    pos.avgCost = pos.qty > 0 ? pos.costBasis / pos.qty : null;
  }
  for (const [id, hs] of holdSum) {
    const p = positions.get(id);
    if (p && hs.w > 0) p.avgHoldH = hs.h / hs.w;
  }
  let totalRealized = 0;
  let totalCostBasis = 0;
  let totalBought = 0;
  for (const p of positions.values()) {
    totalRealized += p.realized;
    totalCostBasis += p.costBasis;
    totalBought += p.boughtCost;
  }
  return {
    positions,
    realizedEvents,
    totalRealized,
    totalCostBasis,
    totalBought,
    avgHoldH: gW > 0 ? gH / gW : null,
    warnings,
  };
}

export function realizedSince(events: RealizedEvent[], since: number): number {
  let s = 0;
  for (const e of events) if (e.ts >= since) s += e.pnl;
  return s;
}

export function periodProfits(events: RealizedEvent[], now: number) {
  return {
    day: realizedSince(events, now - DAY),
    week: realizedSince(events, now - 7 * DAY),
    month: realizedSince(events, now - 30 * DAY),
  };
}

/** Нереализованная прибыль по оценочной цене (с учётом комиссии продажи). */
export function unrealized(pos: Position, markPrice: number | null, feePct: number): number | null {
  if (!pos.qty || markPrice == null) return null;
  return pos.qty * markPrice * (1 - feePct / 100) - pos.costBasis;
}

export interface Liquidity {
  known: boolean;
  soldListings: number;
  cancelledListings: number;
  activeListings: number;
  /** Медианное время от выставления до продажи, ч. */
  medianTimeToSellH: number | null;
  /** Доля проданных лотов среди закрытых. */
  sellThrough: number | null;
  /** Медианное время удержания по фактическим сделкам (FIFO), ч. */
  tradeHoldH: number | null;
  sellTrades: number;
}

/** Ликвидность только по ФАКТИЧЕСКИМ данным пользователя. Мало данных → неизвестна. */
export function computeLiquidity(itemId: string, listings: Listing[], trades: Trade[], pos?: Position, minSamples = 2): Liquidity {
  const ls = listings.filter((l) => l.itemId === itemId);
  const sold = ls.filter((l) => l.status === 'sold' && l.closedAt);
  const cancelled = ls.filter((l) => l.status === 'cancelled');
  const sellTrades = trades.filter((t) => t.itemId === itemId && t.side === 'sell').length;
  const tts = sold.map((l) => (l.closedAt! - l.listedAt) / HOUR).filter((h) => h >= 0);
  const closed = sold.length + cancelled.length;
  return {
    known: sold.length >= minSamples || sellTrades >= minSamples,
    soldListings: sold.length,
    cancelledListings: cancelled.length,
    activeListings: ls.filter((l) => l.status === 'active').length,
    medianTimeToSellH: tts.length >= minSamples ? median(tts) : null,
    sellThrough: closed >= minSamples ? sold.length / closed : null,
    tradeHoldH: sellTrades >= minSamples ? pos?.avgHoldH ?? null : null,
    sellTrades,
  };
}
