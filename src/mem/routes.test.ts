import { describe, expect, it } from 'vitest';
import { buyCostOf } from './calc';
import { simulate, type Ledger, type Op } from './ledger';
import { buildBackup, parseBackup } from './ledgerStore';
import { EMPTY_FIELDS, bestHours, hourlyStats, sanitizeRouteStore, snapshotOf, type RouteStore, type Snapshot } from './routeLog';
import { DEFAULT_INPUTS } from './storage';
import { compareRoutes, forecastOf, maxBuyPrice, minIntWhere, netDirect, netViaCol, requiredNet, type RouteInput } from './routes';

/** Пример: 200 MEM; через CoL — 4 CoL × 1 900 000 (3%); напрямую — 7 500 000 (3%); выкуп 7 000 000 (2%). */
const base: RouteInput = { qty: 200, direct: 7_500_000, memCol: 4, col: 1_900_000, buy: 7_000_000, feeDirect: 3, feeCol: 3, feeBuy: 2, target: null };
const cmp = (o: Partial<RouteInput> = {}) => compareRoutes({ ...base, ...o });

describe('маршрут A: MEM → CoL → Адена → MEM', () => {
  it('выручка, комиссии, выкуп и остаток', () => {
    const a = cmp().a;
    expect(a.colQty).toBe(800);
    expect(a.gross).toBe(1_520_000_000);
    expect(a.sellFee).toBe(45_600_000);
    expect(a.net).toBe(1_474_400_000);
    expect(a.netPerMem).toBe(7_372_000);
    expect(a.buyback).toBe(206);
    expect(a.buyCost).toBe(1_470_840_000);
    expect(a.buyFee).toBe(28_840_000);
    expect(a.remainder).toBe(3_560_000);
    expect(a.memDelta).toBe(6);
    expect(a.fees).toBe(45_600_000 + 28_840_000);
  });

  it('рентабельность полного цикла — к стоимости обратного выкупа того же количества', () => {
    const a = cmp().a;
    expect(a.replaceCost).toBe(1_428_000_000);
    expect(a.profit).toBe(46_400_000);
    expect(a.roiPct).toBeCloseTo(3.2493, 4);
    expect(a.status).toBe('profit');
  });
});

describe('маршрут B: MEM → Адена → MEM', () => {
  it('выручка, комиссия, выкуп и остаток', () => {
    const b = cmp().b;
    expect(b.colQty).toBeNull();
    expect(b.gross).toBe(1_500_000_000);
    expect(b.sellFee).toBe(45_000_000);
    expect(b.net).toBe(1_455_000_000);
    expect(b.buyback).toBe(203);
    expect(b.remainder).toBe(1_455_000_000 - 203 * 7_140_000);
    expect(b.memDelta).toBe(3);
    expect(b.profit).toBe(27_000_000);
    expect(b.roiPct).toBeCloseTo((27_000_000 / 1_428_000_000) * 100, 8);
  });

  it('комиссии маршрутов независимы', () => {
    expect(cmp({ feeDirect: 0 }).b.net).toBe(1_500_000_000);
    expect(cmp({ feeDirect: 0 }).a.net).toBe(1_474_400_000);
    expect(cmp({ feeCol: 0 }).a.net).toBe(1_520_000_000);
    expect(cmp({ feeCol: 0 }).b.net).toBe(1_455_000_000);
    expect(cmp({ feeBuy: 0 }).a.buyback).toBe(210); // 1 474 400 000 / 7 000 000
  });
});

describe('рекомендация', () => {
  it('через CoL выгоднее: разница в адене, процентах и MEM', () => {
    const c = cmp();
    expect(c.rec).toBe('col');
    expect(c.better).toBe('col');
    expect(c.diff!.aden).toBe(19_400_000);
    expect(c.diff!.pct).toBeCloseTo((19_400_000 / 1_455_000_000) * 100, 8);
    expect(c.diff!.mem).toBe(3);
  });

  it('напрямую выгоднее при высокой цене прямой продажи', () => {
    const c = cmp({ direct: 7_700_000 });
    expect(c.b.net).toBe(1_493_800_000);
    expect(c.rec).toBe('direct');
    expect(c.diff!.aden).toBe(19_400_000);
  });

  it('равноценны: одинаковая выручка или разница меньше 0,1%', () => {
    expect(cmp({ direct: 7_600_000 }).rec).toBe('equal');
    expect(cmp({ direct: 7_600_000 }).better).toBeNull();
    expect(cmp({ direct: 7_599_000 }).rec).toBe('equal'); // −194 000 аден, 0,013%
    expect(cmp({ direct: 7_590_000 }).rec).toBe('col'); // −1 940 000 аден, 0,13%
  });

  it('оба маршрута убыточны — лучший не выдаётся за прибыльный', () => {
    const c = cmp({ buy: 7_500_000 });
    expect(c.rec).toBe('bothLoss');
    expect(c.better).toBe('col'); // менее убыточный
    expect(c.a.profit!).toBeLessThan(0);
    expect(c.b.profit!).toBeLessThan(0);
    expect(c.a.buyback).toBe(192);
    expect(c.a.memDelta).toBe(-8);
    expect(c.a.status).toBe('loss');
  });

  it('один маршрут прибыльный, другой убыточный — рекомендуется прибыльный', () => {
    const c = cmp({ direct: 7_300_000 }); // B: 1 416 200 000 < 1 428 000 000
    expect(c.b.profit!).toBeLessThan(0);
    expect(c.a.profit!).toBeGreaterThan(0);
    expect(c.rec).toBe('col');
  });

  it('без цены выкупа — сравнение только по выручке, прибыльность неизвестна', () => {
    const c = cmp({ buy: null });
    expect(c.profitUnknown).toBe(true);
    expect(c.rec).toBe('col');
    expect(c.a.buyback).toBeNull();
    expect(c.a.maxBuyBreakEven).toBe(7_227_450);
  });

  it('нет данных одного маршрута — рекомендации нет, второй посчитан', () => {
    const c = cmp({ direct: null });
    expect(c.rec).toBeNull();
    expect(c.a.ok).toBe(true);
    expect(c.b.ok).toBe(false);
    expect(compareRoutes({ ...base, qty: null }).a.ok).toBe(false);
    expect(compareRoutes({ ...base, feeCol: 100 }).a.ok).toBe(false);
  });
});

describe('ценовые ориентиры', () => {
  const t = cmp().thresholds;

  it('паритет маршрутов: цена прямой продажи, цена CoL, цена MEM в CoL', () => {
    expect(t.directParity).toBe(7_600_000);
    expect(netDirect(200, 7_600_000, 3)).toBeGreaterThanOrEqual(1_474_400_000);
    expect(netDirect(200, 7_599_999, 3)).toBeLessThan(1_474_400_000);
    expect(t.colParity).toBe(1_875_000);
    expect(netViaCol(200, 4, 1_874_999, 3)).toBeLessThan(1_455_000_000);
    expect(t.memColParity).toBe(3.95);
    expect(netViaCol(200, 3.94, 1_900_000, 3)).toBeLessThan(1_455_000_000);
  });

  it('максимальная цена выкупа для безубыточного завершения каждого маршрута', () => {
    const c = cmp();
    expect(c.a.maxBuyBreakEven).toBe(7_227_450);
    expect(buyCostOf(200, 7_227_450, 2)).toBeLessThanOrEqual(1_474_400_000);
    expect(buyCostOf(200, 7_227_451, 2)).toBeGreaterThan(1_474_400_000);
    const pb = c.b.maxBuyBreakEven!;
    expect(buyCostOf(200, pb, 2)).toBeLessThanOrEqual(1_455_000_000);
    expect(buyCostOf(200, pb + 1, 2)).toBeGreaterThan(1_455_000_000);
    // при этой цене выкупа цикл действительно не убыточен
    expect(compareRoutes({ ...base, buy: c.a.maxBuyBreakEven }).a.profit!).toBeGreaterThanOrEqual(0);
    expect(compareRoutes({ ...base, buy: c.a.maxBuyBreakEven! + 1 }).a.profit!).toBeLessThan(0);
  });

  it('минимальные цены продажи для безубыточности', () => {
    const be = t.breakEven;
    expect(be.direct).toBe(7_360_825);
    expect(be.col).toBe(1_840_207);
    expect(be.memCol).toBe(3.88);
    expect(cmp({ direct: be.direct }).b.profit!).toBeGreaterThanOrEqual(0);
    expect(cmp({ direct: be.direct! - 1 }).b.profit!).toBeLessThan(0);
    expect(cmp({ col: be.col }).a.profit!).toBeGreaterThanOrEqual(0);
    expect(cmp({ col: be.col! - 1 }).a.profit!).toBeLessThan(0);
    expect(cmp({ memCol: 3.87 }).a.profit!).toBeLessThan(0);
  });

  it('желаемая рентабельность: минимальные цены продажи и максимальная цена выкупа', () => {
    for (const target of [3, 5, 10]) {
      const c = cmp({ target });
      const tg = c.thresholds.target!;
      expect(cmp({ target, direct: tg.direct }).b.roiPct!).toBeGreaterThanOrEqual(target - 1e-9);
      expect(cmp({ target, direct: tg.direct! - 1 }).b.roiPct!).toBeLessThan(target);
      expect(cmp({ target, col: tg.col }).a.roiPct!).toBeGreaterThanOrEqual(target - 1e-9);
      expect(cmp({ target, col: tg.col! - 1 }).a.roiPct!).toBeLessThan(target);
      expect(cmp({ target, memCol: tg.memCol }).a.roiPct!).toBeGreaterThanOrEqual(target - 1e-9);
      expect(cmp({ target, memCol: Math.round((tg.memCol! - 0.01) * 100) / 100 }).a.roiPct!).toBeLessThan(target);
      const mb = c.a.maxBuyTarget!;
      expect(cmp({ target, buy: mb }).a.roiPct!).toBeGreaterThanOrEqual(target - 1e-9);
      expect(cmp({ target, buy: mb + 1 }).a.roiPct!).toBeLessThan(target);
    }
    expect(requiredNet(1_428_000_000, 5)).toBe(1_499_400_000);
  });

  it('недостижимый ориентир — null, а не выдуманное число', () => {
    expect(maxBuyPrice(200, 100, 2)).toBeNull();
    expect(minIntWhere(1, 10, () => false)).toBeNull();
    expect(minIntWhere(1, 10, (x) => x >= 7)).toBe(7);
  });

  it('проверка перебором: пороги минимальны, рекомендация согласована с выручкой', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
    for (let i = 0; i < 300; i++) {
      const inp: RouteInput = {
        qty: 1 + rnd(500),
        direct: 1_000_000 + rnd(9_000_000),
        memCol: (100 + rnd(600)) / 100,
        col: 500_000 + rnd(2_500_000),
        buy: 1_000_000 + rnd(9_000_000),
        feeDirect: rnd(1000) / 100,
        feeCol: rnd(1000) / 100,
        feeBuy: rnd(1000) / 100,
        target: rnd(20),
      };
      const c = compareRoutes(inp);
      const q = inp.qty!;
      expect(c.a.net).toBe(netViaCol(q, inp.memCol!, inp.col!, inp.feeCol));
      expect(c.b.net).toBe(netDirect(q, inp.direct!, inp.feeDirect));
      const d = c.thresholds.directParity!;
      expect(netDirect(q, d, inp.feeDirect)).toBeGreaterThanOrEqual(c.a.net!);
      if (d > 1) expect(netDirect(q, d - 1, inp.feeDirect)).toBeLessThan(c.a.net!);
      const be = c.thresholds.breakEven.direct!;
      expect(netDirect(q, be, inp.feeDirect)).toBeGreaterThanOrEqual(c.b.replaceCost!);
      if (be > 1) expect(netDirect(q, be - 1, inp.feeDirect)).toBeLessThan(c.b.replaceCost!);
      for (const r of [c.a, c.b]) {
        expect(r.buyCost!).toBeLessThanOrEqual(r.net!);
        expect(buyCostOf(r.buyback! + 1, inp.buy!, inp.feeBuy)).toBeGreaterThan(r.net!);
        expect(r.profit).toBe(r.net! - r.replaceCost!);
      }
      if (c.rec === 'bothLoss') expect(c.a.profit! < 0 && c.b.profit! < 0).toBe(true);
      if (c.rec === 'col') expect(c.a.net!).toBeGreaterThan(c.b.net!);
      if (c.rec === 'direct') expect(c.b.net!).toBeGreaterThan(c.a.net!);
    }
  });
});

describe('интеграция с учётом', () => {
  function run(ops: Omit<Op, 'id' | 'cycleId'>[]) {
    const l: Ledger = {
      initial: { mem: 200, col: 0, aden: 0, memCost: null },
      cycles: [{ id: 'c1', startTs: Date.UTC(2026, 11, 17), endTs: null, base: 'mem' }],
      ops: ops.map((o, i) => ({ ...o, id: `o${i}`, cycleId: 'c1' })),
      flows: [],
      settings: { buyFeePct: 2, sellFeePct: 3, directFeePct: 3, ref: { mem: null, col: null } },
    };
    return simulate(l).cycles[0];
  }
  const ts = Date.UTC(2026, 11, 17, 12);

  it('маршрут A, записанный операциями, даёт тот же баланс, что и прогноз', () => {
    const a = cmp().a;
    const cv = run([
      { ts, type: 'sellMem', qty: 200, price: 4, feePct: 0 },
      { ts: ts + 1, type: 'sellCol', qty: a.colQty!, price: 1_900_000, feePct: 3 },
      { ts: ts + 2, type: 'buyMem', qty: a.buyback!, price: 7_000_000, feePct: 2 },
    ]);
    expect(cv.end).toEqual({ mem: a.buyback, col: 0, aden: a.remainder });
    expect(cv.fees).toBe(a.fees);
  });

  it('маршрут B, записанный операциями, даёт тот же баланс, что и прогноз', () => {
    const b = cmp().b;
    const cv = run([
      { ts, type: 'sellMemAden', qty: 200, price: 7_500_000, feePct: 3 },
      { ts: ts + 1, type: 'buyMem', qty: b.buyback!, price: 7_000_000, feePct: 2 },
    ]);
    expect(cv.end).toEqual({ mem: b.buyback, col: 0, aden: b.remainder });
    expect(cv.fees).toBe(b.fees);
    expect(cv.stages.map((s) => s.state)).toEqual(['done', 'done', 'done']);
  });

  it('прогноз для цикла', () => {
    const f = forecastOf(cmp().a, 200, ts)!;
    expect(f).toEqual({ ts, route: 'col', qty: 200, net: 1_474_400_000, buyback: 206, remainder: 3_560_000, profit: 46_400_000, roiPct: cmp().a.roiPct });
    expect(forecastOf(cmp({ buy: null }).a, 200, ts)).toBeNull();
  });
});

describe('снимки цен', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 17, h, m).getTime();
  let n = 0;
  const snap = (ts: number, o: Partial<RouteInput>) => {
    const inp = { ...base, ...o };
    return snapshotOf(inp, compareRoutes(inp), ts, `s${++n}`)!;
  };

  it('в снимке — цены, комиссии, результаты и рекомендация', () => {
    const s = snap(at(10), {});
    expect(s).toMatchObject({ qty: 200, direct: 7_500_000, memCol: 4, col: 1_900_000, buy: 7_000_000, feeDirect: 3, feeCol: 3, feeBuy: 2, netA: 1_474_400_000, netB: 1_455_000_000, buybackA: 206, buybackB: 203, rec: 'col', adv: 'col' });
  });

  it('по часам суток: где чаще выгоднее CoL, где — напрямую, когда дешевле выкуп', () => {
    const list: Snapshot[] = [
      snap(at(9, 5), {}),
      snap(at(9, 40), { direct: 7_700_000 }),
      snap(at(9, 50), {}),
      snap(at(14, 0), { direct: 7_800_000, buy: 6_900_000 }),
      snap(at(14, 30), { direct: 7_750_000, buy: 6_950_000 }),
      snap(at(21, 0), { direct: 7_600_000, buy: 7_500_000 }),
    ];
    const h = hourlyStats(list);
    expect(h.map((x) => x.hour)).toEqual([9, 14, 21]);
    expect(h[0]).toMatchObject({ n: 3, colWins: 2, directWins: 1 });
    expect(h[1]).toMatchObject({ n: 2, colWins: 0, directWins: 2, avgBuy: 6_925_000 });
    expect(h[2]).toMatchObject({ n: 1, colWins: 0, directWins: 0, bothLoss: 1 });
    expect(h[0].avgRoiA).toBeCloseTo(cmp().a.roiPct!, 8);
    const best = bestHours(h);
    expect(best.col!.hour).toBe(9);
    expect(best.direct!.hour).toBe(14);
    expect(best.buy!.hour).toBe(14);
  });

  it('хранение: повреждённые снимки отбрасываются, результаты пересчитываются из цен', () => {
    const good = snap(at(12), {});
    const tampered = { ...snap(at(13), {}), netA: 1, rec: 'direct' };
    const r = sanitizeRouteStore({
      fields: { qty: '200', direct: '<script>', col: '1 900 000' },
      snapshots: [good, tampered, { id: 'x', ts: 5, qty: 1 }, { ...good }, 'junk'],
    });
    expect(r.store.snapshots.length).toBe(2);
    expect(r.store.snapshots[1].netA).toBe(1_474_400_000);
    expect(r.store.snapshots[1].rec).toBe('col');
    expect(r.dropped).toBe(3);
    expect(r.store.fields).toMatchObject({ qty: '200', direct: '', col: '1 900 000' });
  });

  it('резервная копия: снимки и поля анализатора переносятся, копия прежней версии их не затирает', () => {
    const store: RouteStore = { fields: { ...EMPTY_FIELDS, qty: '200', direct: '7 500 000', target: '5' }, snapshots: [snap(at(8), {}), snap(at(20), { direct: 7_700_000 })] };
    const json = JSON.stringify(buildBackup(null, DEFAULT_INPUTS, [], at(23), store));
    const r = parseBackup(json);
    expect(r.ok && r.routes).toEqual(store);
    // копия прежней версии — без раздела анализатора
    const old = JSON.parse(json);
    delete old.routes;
    const r2 = parseBackup(JSON.stringify(old));
    expect(r2.ok && r2.routes).toBeUndefined();
    // повреждённый снимок пропускается и учитывается в отчёте
    old.routes = { ...store, snapshots: [...store.snapshots, { id: 'bad', ts: at(9), qty: -1 }] };
    const r3 = parseBackup(JSON.stringify(old));
    expect(r3.ok && r3.routes?.snapshots.length).toBe(2);
    expect(r3.ok && r3.dropped).toBe(1);
  });
});
