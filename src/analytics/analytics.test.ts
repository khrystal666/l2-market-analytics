import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Observation, type Settings } from '../domain/types';
import { HOUR, zonedToUtc } from '../lib/time';
import { calculate } from './calculator';
import { backtestPair, dailyProfile, enumeratePairs, findBestPair, hoursUntilWindow, inWindow } from './cycle';
import { analyzeItem } from './itemAnalysis';
import { computeLiquidity, computePortfolio, periodProfits, unrealized } from './portfolio';
import { analysisScope, toSeries, withRatios } from './series';
import { computeSignal } from './signals';
import { mean, median, quantile, std } from './stats';

const TZ = 'Europe/Rome';

/** Синтетический ряд: минимум в 14:00, максимум в 03:00 (Рим), опциональный тренд. */
function synth(days: number, opts: { trendPerDay?: number; hours?: number[]; noise?: (i: number) => number; base?: number } = {}): Observation[] {
  const hours = opts.hours ?? [0, 3, 6, 9, 12, 14, 17, 20, 22];
  const base = opts.base ?? 10_000;
  const out: Observation[] = [];
  let i = 0;
  for (let d = 0; d < days; d++) {
    for (const h of hours) {
      const ts = zonedToUtc(2026, 6, 1 + d, h, 0, TZ);
      const level = base * (1 + (opts.trendPerDay ?? 0) * d);
      // косинус с минимумом в 14:00 и максимумом в 02:00
      const shape = 1 - 0.05 * Math.cos(((h - 14) / 24) * 2 * Math.PI);
      const noise = opts.noise ? opts.noise(i) : 0;
      out.push({ id: 'o' + i, itemId: 'x', ts, sellMin: Math.round(level * shape * (1 + noise)), buyMax: Math.round(level * shape * 0.95), createdAt: 0 });
      i++;
    }
  }
  return out;
}

const S: Settings = { ...DEFAULT_SETTINGS, minObservations: 12, minDays: 3, minCycles: 3 };

describe('stats', () => {
  it('median/quantile/std', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(quantile([1, 2, 3, 4, 5], 0.25)).toBe(2);
    expect(mean([2, 4])).toBe(3);
    expect(std([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 2);
  });
});

describe('windows & midnight', () => {
  it('inWindow handles wrap-around', () => {
    const w = { start: 23, len: 3 };
    expect(inWindow(23.5, w)).toBe(true);
    expect(inWindow(0.2, w)).toBe(true);
    expect(inWindow(1.9, w)).toBe(true);
    expect(inWindow(2, w)).toBe(false);
    expect(hoursUntilWindow(20, w)).toBe(3);
    expect(hoursUntilWindow(0.5, w)).toBe(0);
  });

  it('pairs include cross-midnight sequences and never overlap', () => {
    const pts = withRatios(toSeries(synth(5, { hours: Array.from({ length: 24 }, (_, i) => i) }), 'sellMin'), TZ);
    const pairs = enumeratePairs(pts, 4, 0);
    const cross = pairs.find((p) => p.buy.start === 14 && p.sell.start === 3 && p.buy.len === 1 && p.sell.len === 1);
    expect(cross).toBeTruthy();
    expect(cross!.holdH).toBe(13);
    for (const p of pairs) {
      const gap = (p.sell.start - p.buy.start + 24) % 24;
      expect(gap).toBeGreaterThanOrEqual(p.buy.len);
      expect(gap + p.sell.len).toBeLessThanOrEqual(24);
    }
  });

  it('backtest pairs buy day with NEXT-day sell window', () => {
    const pts = withRatios(toSeries(synth(4, { hours: [3, 14] }), 'sellMin'), TZ);
    const bt = backtestPair(pts, pts, { start: 14, len: 1 }, { start: 3, len: 1 }, 0);
    // 4 дня покупок в 14:00, но продажа в 03:00 следующего дня есть только для первых 3
    expect(bt.n).toBe(3);
    for (const c of bt.cycles) {
      expect(c.sellTs).toBeGreaterThan(c.buyTs);
      expect(c.sellTs - c.buyTs).toBe(13 * HOUR);
      expect(c.markupPct).toBeGreaterThan(5);
    }
  });

  it('odd minutes never shift a sell point into the wrong day (float regression)', () => {
    // точки в 12:16 и 02:21 / 01:35 — ранее 02:21 из-за погрешности попадала в окно «вчера»
    const mk = (d: number, h: number, mi: number, p: number): Observation => ({ id: `${d}-${h}-${mi}`, itemId: 'x', ts: zonedToUtc(2026, 11, d, h, mi, TZ), sellMin: p, buyMax: null, createdAt: 0 });
    const obs = [mk(17, 12, 16, 100), mk(19, 2, 21, 120), mk(19, 12, 39, 100), mk(20, 1, 35, 110), mk(18, 7, 0, 105), mk(20, 7, 0, 105)];
    const pts = withRatios(toSeries(obs, 'sellMin'), TZ);
    const bt = backtestPair(pts, pts, { start: 12, len: 2 }, { start: 0, len: 4 }, 0);
    expect(bt.n).toBe(1); // только 19.11 → 20.11; у 17.11 нет продажи 18.11
    expect((bt.cycles[0].sellTs - bt.cycles[0].buyTs) / HOUR).toBeLessThan(24);
  });

  it('fee reduces markup', () => {
    const pts = withRatios(toSeries(synth(4, { hours: [3, 14] }), 'sellMin'), TZ);
    const a = backtestPair(pts, pts, { start: 14, len: 1 }, { start: 3, len: 1 }, 0);
    const b = backtestPair(pts, pts, { start: 14, len: 1 }, { start: 3, len: 1 }, 5);
    expect(b.medianPct!).toBeLessThan(a.medianPct!);
  });
});

describe('cycle detection', () => {
  it('finds cheap ~14:00 and expensive ~02:00 hours from data', () => {
    const pts = withRatios(toSeries(synth(10), 'sellMin'), TZ);
    const best = findBestPair(pts, pts, { maxLen: 4, feePct: 0, minCycles: 3 }).best!;
    const buyHours = Array.from({ length: best.buy.len }, (_, i) => (best.buy.start + i) % 24);
    const sellHours = Array.from({ length: best.sell.len }, (_, i) => (best.sell.start + i) % 24);
    expect(buyHours.some((h) => h >= 12 && h <= 17)).toBe(true);
    expect(sellHours.some((h) => h <= 4 || h >= 22)).toBe(true);
    expect(best.backtest!.winRate).toBe(1);
  });

  it('a strong downward trend does not invert the daily cycle (detrending)', () => {
    // -3% в день: без детренда утренние цены следующего дня выглядели бы «дешевле»
    const pts = withRatios(toSeries(synth(12, { trendPerDay: -0.03 }), 'sellMin'), TZ);
    const prof = dailyProfile(pts, 1);
    const r14 = prof[14].ratioMedian!;
    const r3 = prof[3].ratioMedian!;
    expect(r14).toBeLessThan(r3);
  });

  it('does not invent a cycle from flat noise-free prices', () => {
    const flat: Observation[] = synth(7).map((o) => ({ ...o, sellMin: 5000, buyMax: 4900 }));
    const a = analyzeItem('x', flat, { settings: S, now: flat[flat.length - 1].ts + HOUR });
    expect(a.medianMarkupPct ?? 0).toBeLessThanOrEqual(0);
    const sig = computeSignal(a, S, flat[flat.length - 1].ts + HOUR);
    expect(['WAIT', 'NO_DATA']).toContain(sig.signal);
  });

  it('missing hours stay null in profile (no zero filling)', () => {
    const pts = withRatios(toSeries(synth(5, { hours: [3, 14, 20] }), 'sellMin'), TZ);
    const prof = dailyProfile(pts, 1);
    expect(prof[5].median).toBeNull();
    expect(prof[5].n).toBe(0);
    expect(prof[14].median).not.toBeNull();
  });
});

describe('analysis & signals', () => {
  it('insufficient data → NO_DATA', () => {
    const few = synth(1);
    const now = few[few.length - 1].ts + 10 * 60_000;
    const a = analyzeItem('x', few, { settings: S, now });
    expect(a.sufficient).toBe(false);
    expect(computeSignal(a, S, now).signal).toBe('NO_DATA');
  });

  it('stale data → NO_DATA even with good history', () => {
    const obs = synth(10);
    const now = obs[obs.length - 1].ts + 10 * HOUR;
    const a = analyzeItem('x', obs, { settings: S, now });
    expect(a.sufficient).toBe(true);
    const sig = computeSignal(a, S, now);
    expect(sig.signal).toBe('NO_DATA');
    expect(sig.price).toBeNull();
  });

  it('anomalously cheap fresh price → STRONG_BUY; high price → SELL side', () => {
    const obs = synth(10);
    const lastTs = zonedToUtc(2026, 6, 11, 14, 0, TZ);
    const base = analyzeItem('x', obs, { settings: S, now: lastTs });
    const cheap = [...obs, { id: 'c', itemId: 'x', ts: lastTs, sellMin: Math.round(base.typicalBuy! * 0.85), buyMax: null, createdAt: 0 }];
    const a = analyzeItem('x', cheap, { settings: S, now: lastTs + 60_000 });
    expect(computeSignal(a, S, lastTs + 60_000).signal).toBe('STRONG_BUY');

    const pricey = [...obs, { id: 'p', itemId: 'x', ts: lastTs, sellMin: Math.round(base.targetSell! * 1.2), buyMax: null, createdAt: 0 }];
    const b = analyzeItem('x', pricey, { settings: S, now: lastTs + 60_000 });
    expect(['SELL', 'STRONG_SELL']).toContain(computeSignal(b, S, lastTs + 60_000).signal);
    // при наличии запаса и средней цене — HOLD
    const mid = [...obs, { id: 'm', itemId: 'x', ts: lastTs, sellMin: Math.round(base.typicalBuy! * 1.03), buyMax: null, createdAt: 0 }];
    const c = analyzeItem('x', mid, { settings: S, now: lastTs + 60_000 });
    expect(computeSignal(c, S, lastTs + 60_000, 10).signal).toBe('HOLD');
    expect(computeSignal(c, S, lastTs + 60_000, 0).signal).toBe('WAIT');
  });

  it('reliability is bounded 0..100 and grows with more data', () => {
    const small = synth(3);
    const big = synth(14);
    const r1 = analyzeItem('x', small, { settings: S, now: small[small.length - 1].ts }).reliability.score;
    const r2 = analyzeItem('x', big, { settings: S, now: big[big.length - 1].ts }).reliability.score;
    expect(r1).toBeGreaterThanOrEqual(0);
    expect(r2).toBeLessThanOrEqual(100);
    expect(r2).toBeGreaterThan(r1);
  });

  it('hypothesis 14:00 → 03:00 evaluated from data', () => {
    const obs = synth(7);
    const a = analyzeItem('x', obs, { settings: S, now: obs[obs.length - 1].ts });
    expect(a.hypothesis!.n).toBeGreaterThan(0);
    expect(a.hypothesis!.medianPct!).toBeGreaterThan(0);
  });
});

describe('scope & stages', () => {
  it('excludes previous stage unless mixing allowed', () => {
    const ev = [{ id: 'e', name: 'Stage 2', type: 'stage' as const, ts: 1000, stageBoundary: true, createdAt: 0 }];
    expect(analysisScope({ ...S, analysisScope: 'all' }, ev, 5000).from).toBe(1000);
    expect(analysisScope({ ...S, analysisScope: 'all', allowMixStages: true }, ev, 5000).from).toBeNull();
    expect(analysisScope({ ...S, analysisScope: 'stage' }, [], 5000).from).toBeNull();
  });
});

describe('calculator', () => {
  it('limits by capital and market, computes scenarios', () => {
    const r = calculate({ capital: 1_000_000, buyPrice: 30_000, sellPrice: 36_000, available: null, feePct: 0 });
    expect(r.maxQty).toBe(33);
    expect(r.totalCost).toBe(990_000);
    expect(r.freeAdena).toBe(10_000);
    expect(r.netProfit).toBe(33 * 6000);
    expect(r.scenarios.map((s) => s.soldQty)).toEqual([8, 16, 24, 33]);
    // при продаже 25% денежный результат отрицательный: остальное ещё в запасе
    expect(r.scenarios[0].cashPnl).toBeLessThan(0);
    const m = calculate({ capital: 1_000_000, buyPrice: 30_000, sellPrice: 36_000, available: 10, feePct: 5 });
    expect(m.maxQty).toBe(10);
    expect(m.limitedBy).toBe('market');
    expect(m.revenue).toBeCloseTo(10 * 36_000 * 0.95);
    expect(m.breakEvenSellPrice!).toBeCloseTo(30_000 / 0.95);
  });

  it('handles huge numbers and bad input', () => {
    const r = calculate({ capital: 50e9, buyPrice: 1.5, sellPrice: 1.7, available: null, feePct: 0 });
    expect(r.maxQty).toBe(33_333_333_333);
    expect(calculate({ capital: 0, buyPrice: 1, sellPrice: 2, available: null, feePct: 0 }).valid).toBe(false);
  });
});

describe('portfolio', () => {
  const t = (side: 'buy' | 'sell', qty: number, price: number, h: number, fee = 0) => ({
    id: side + h,
    itemId: 'i',
    ts: h * HOUR,
    side,
    qty,
    price,
    fee,
    createdAt: 0,
  });

  it('weighted average cost, realized pnl and FIFO hold time', () => {
    const p = computePortfolio([t('buy', 10, 100, 0), t('buy', 10, 200, 10), t('sell', 10, 250, 20, 50)]);
    const pos = p.positions.get('i')!;
    expect(pos.qty).toBe(10);
    expect(pos.avgCost).toBe(150);
    expect(pos.realized).toBe(10 * 250 - 50 - 10 * 150);
    expect(pos.avgHoldH).toBe(20); // FIFO: первая партия куплена в 0 ч
    expect(unrealized(pos, 200, 0)).toBe(10 * 200 - 1500);
    const pp = periodProfits(p.realizedEvents, 21 * HOUR);
    expect(pp.day).toBe(pos.realized);
  });

  it('flags overselling', () => {
    const p = computePortfolio([t('buy', 5, 100, 0), t('sell', 8, 120, 1)]);
    expect(p.warnings.length).toBe(1);
    expect(p.positions.get('i')!.qty).toBe(0);
    expect(p.positions.get('i')!.realized).toBeCloseTo(5 * 120 - 500);
  });

  it('liquidity unknown without enough facts', () => {
    const liq = computeLiquidity('i', [], [], undefined);
    expect(liq.known).toBe(false);
    const ls = [0, 1, 2].map((i) => ({ id: 'l' + i, itemId: 'i', listedAt: 0, price: 1, qty: 1, status: 'sold' as const, closedAt: (i + 1) * HOUR, createdAt: 0 }));
    const liq2 = computeLiquidity('i', ls, [], undefined);
    expect(liq2.known).toBe(true);
    expect(liq2.medianTimeToSellH).toBe(2);
  });
});
