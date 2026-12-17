import { describe, expect, it } from 'vitest';
import { maxBuy, newOverdraws, opMath, simulate, suggestBase, type Cycle, type Flow, type Initial, type Ledger, type Op } from './ledger';
import { buildBackup, parseBackup, sanitizeLedger } from './ledgerStore';
import { cycleSeries, ledgerStats, DAY } from './stats';
import { DEFAULT_INPUTS } from './storage';

const T0 = Date.UTC(2026, 11, 17, 10, 0, 0);
const H = 60 * 60 * 1000;

let seq = 0;
const id = (p: string) => `${p}${++seq}`;

function ledger(initial: Partial<Initial>, base: Cycle['base'] = 'mem'): Ledger {
  return {
    initial: { mem: 0, col: 0, aden: 0, memCost: null, ...initial },
    cycles: [{ id: 'c1', startTs: T0, endTs: null, base }],
    ops: [],
    flows: [],
    settings: { buyFeePct: 2, sellFeePct: 3, directFeePct: 3, ref: { mem: null, col: null } },
  };
}

const op = (cycleId: string, ts: number, type: Op['type'], qty: number, price: number, feePct = 0, extra: Partial<Op> = {}): Op => ({ id: id('o'), cycleId, ts, type, qty, price, feePct, ...extra });
const flow = (cycleId: string, ts: number, kind: Flow['kind'], asset: Flow['asset'], amount: number, unitCost?: number): Flow => ({ id: id('f'), cycleId, ts, kind, asset, amount, ...(unitCost ? { unitCost } : {}) });

/** Пример из задания: 200 MEM → 800 CoL → 1 474 400 000 аден → 206 MEM + 3 560 000 аден. */
function example(memCost: number | null = null): Ledger {
  const l = ledger({ mem: 200, memCost });
  l.ops.push(op('c1', T0 + H, 'sellMem', 200, 4));
  l.ops.push(op('c1', T0 + 2 * H, 'sellCol', 800, 1_900_000, 3));
  l.ops.push(op('c1', T0 + 3 * H, 'buyMem', 206, 7_000_000, 2));
  return l;
}

describe('операции', () => {
  it('продажа MEM за CoL — без комиссии, CoL = количество × цена', () => {
    const m = opMath({ type: 'sellMem', qty: 200, price: 4, feePct: 0 });
    expect(m.d).toEqual({ mem: -200, col: 800, aden: 0 });
    expect(m.fee).toBe(0);
    // фактически полученные CoL, введённые вручную, важнее цены
    expect(opMath({ type: 'sellMem', qty: 3, price: 4.3333, col: 13, feePct: 0 }).col).toBe(13);
  });

  it('продажа CoL за адену: комиссия 3%, получено после комиссии', () => {
    const m = opMath({ type: 'sellCol', qty: 800, price: 1_900_000, feePct: 3 });
    expect(m.gross).toBe(1_520_000_000);
    expect(m.fee).toBe(45_600_000);
    expect(m.net).toBe(1_474_400_000);
    expect(m.d).toEqual({ mem: 0, col: -800, aden: 1_474_400_000 });
  });

  it('покупка MEM за адену: комиссия 2%, 1 MEM обходится в 7 140 000', () => {
    const m = opMath({ type: 'buyMem', qty: 206, price: 7_000_000, feePct: 2 });
    expect(m.gross).toBe(1_442_000_000);
    expect(m.fee).toBe(28_840_000);
    expect(m.net).toBe(1_470_840_000);
    expect(m.net / 206).toBe(7_140_000);
    expect(maxBuy(1_474_400_000, 7_000_000, 2)).toBe(206);
  });

  it('дробная адена: получено — вниз, комиссия покупки — вверх', () => {
    expect(opMath({ type: 'sellCol', qty: 0.5, price: 1_900_001, feePct: 0 }).net).toBe(950_000);
    expect(opMath({ type: 'buyMem', qty: 1, price: 7_000_001, feePct: 1.5 }).fee).toBe(105_001);
  });
});

describe('пример из задания', () => {
  const v = simulate(example(), T0 + 4 * H);
  const c = v.cycles[0];

  it('балансы после цикла: 206 MEM и 3 560 000 аден', () => {
    expect(c.start).toEqual({ mem: 200, col: 0, aden: 0 });
    expect(c.end).toEqual({ mem: 206, col: 0, aden: 3_560_000 });
    expect(v.balance).toEqual({ mem: 206, col: 0, aden: 3_560_000 });
  });

  it('итоги этапов, средние цены и комиссии', () => {
    expect(c.memSold).toBe(200);
    expect(c.colFromMem).toBe(800);
    expect(c.colSold).toBe(800);
    expect(c.adenGross).toBe(1_520_000_000);
    expect(c.sellFee).toBe(45_600_000);
    expect(c.adenNet).toBe(1_474_400_000);
    expect(c.memBought).toBe(206);
    expect(c.buyFee).toBe(28_840_000);
    expect(c.adenSpent).toBe(1_470_840_000);
    expect(c.avg).toEqual({ memCol: 4, memAden: null, memAdenNet: null, colGross: 1_900_000, colNet: 1_843_000, buy: 7_000_000, buyWithFee: 7_140_000 });
    expect(c.fees).toBe(74_440_000);
    expect(c.turnover).toBe(1_520_000_000 + 1_442_000_000);
  });

  it('прирост 6 MEM (3%), без вымышленной прибыли в адене', () => {
    expect(c.trade).toEqual({ mem: 6, col: 0, aden: 3_560_000 });
    expect(c.baseGrowth).toBe(6);
    expect(c.baseGrowthPct).toBeCloseTo(3, 10);
    expect(c.realized.profit).toBeNull();
    expect(c.result).toEqual({ basis: 'base', value: 6, roiPct: 3, status: 'profit' });
  });

  it('все этапы завершены: остаток 3 560 000 меньше цены 1 MEM с комиссией', () => {
    expect(c.stages.map((s) => [s.type, s.state, s.progress])).toEqual([
      ['sellMem', 'done', 1],
      ['sellCol', 'done', 1],
      ['buyMem', 'done', 1],
    ]);
    expect(c.stages[2].remaining).toBe(3_560_000);
    expect(c.pending).toEqual([]);
  });

  it('следующий цикл начинается с 206 MEM и 3 560 000 аден без двойного учёта', () => {
    const l = example();
    l.cycles[0].endTs = T0 + 4 * H;
    l.cycles.push({ id: 'c2', startTs: T0 + 4 * H, endTs: null, base: suggestBase(simulate(l).balance, 'mem') });
    const v2 = simulate(l, T0 + 5 * H);
    expect(v2.cycles[1].start).toEqual({ mem: 206, col: 0, aden: 3_560_000 });
    expect(v2.cycles[1].base).toBe('mem');
    expect(v2.balance).toEqual({ mem: 206, col: 0, aden: 3_560_000 });
    expect(v2.cycles[1].trade).toEqual({ mem: 0, col: 0, aden: 0 });
    expect(v2.cycles[1].stages[0]).toMatchObject({ type: 'sellMem', pool: 206, state: 'todo' });
    // остаток адены прошлого цикла входит в объём этапа покупки
    expect(v2.cycles[1].stages[2]).toMatchObject({ type: 'buyMem', pool: 3_560_000 });
  });

  it('при известной себестоимости — реализованная прибыль в адене', () => {
    const k = simulate(example(7_140_000)).cycles[0];
    expect(k.realized.profit).toBeCloseTo(46_400_000, 4);
    expect(k.realized.costSold).toBeCloseTo(1_428_000_000, 4);
    expect(k.realized.roiPct).toBeCloseTo(3.2493, 3);
    expect(k.result?.basis).toBe('realized');
    expect(k.result?.status).toBe('profit');
    // себестоимость выкупленных MEM — фактические траты с комиссией
    expect(simulate(example(7_140_000)).memCost).toBe(7_140_000);
  });

  it('оценка капитала по справочным ценам — отдельно от прибыли', () => {
    const l = example();
    l.settings.ref = { mem: 7_000_000, col: 1_900_000 };
    const k = simulate(l).cycles[0];
    expect(k.value).toMatchObject({ start: 1_400_000_000, end: 206 * 7_000_000 + 3_560_000, growth: 45_560_000 });
    expect(k.value?.roiPct).toBeCloseTo(3.2543, 3);
    expect(k.realized.profit).toBeNull();
    expect(k.result?.basis).toBe('value');
  });
});

describe('прямая продажа MEM за адену', () => {
  it('комиссия 3% от суммы продажи, адена — вниз', () => {
    const m = opMath({ type: 'sellMemAden', qty: 100, price: 7_500_000, feePct: 3 });
    expect(m.gross).toBe(750_000_000);
    expect(m.fee).toBe(22_500_000);
    expect(m.net).toBe(727_500_000);
    expect(m.d).toEqual({ mem: -100, col: 0, aden: 727_500_000 });
    expect(opMath({ type: 'sellMemAden', qty: 3, price: 1_000_001, feePct: 2.5 }).net).toBe(2_925_002); // 2 925 002,925 → вниз
  });

  /** 200 MEM по 7 000 000: 100 через CoL, 100 напрямую, на всю адену — выкуп. */
  function both(memCost: number | null = 7_000_000): Ledger {
    const l = ledger({ mem: 200, memCost });
    l.ops.push(op('c1', T0 + H, 'sellMem', 100, 4));
    l.ops.push(op('c1', T0 + 2 * H, 'sellMemAden', 100, 7_500_000, 3));
    l.ops.push(op('c1', T0 + 3 * H, 'sellCol', 400, 1_900_000, 3));
    l.ops.push(op('c1', T0 + 4 * H, 'buyMem', 205, 7_000_000, 2));
    return l;
  }

  it('оба маршрута в одном цикле: общий баланс и этапы', () => {
    const c = simulate(both()).cycles[0];
    expect(c.end).toEqual({ mem: 205, col: 0, aden: 1_000_000 });
    expect(c.memSold).toBe(100);
    expect(c.memSoldDirect).toBe(100);
    expect(c.directNet).toBe(727_500_000);
    expect(c.adenNet).toBe(737_200_000);
    expect(c.avg.memAden).toBe(7_500_000);
    expect(c.avg.memAdenNet).toBe(7_275_000);
    expect(c.fees).toBe(22_800_000 + 22_500_000 + 28_700_000);
    expect(c.turnover).toBe(760_000_000 + 750_000_000 + 1_435_000_000);
    const [s1, s2, s3] = c.stages;
    expect([s1.type, s1.pool, s1.processed, s1.received, s1.state]).toEqual(['sellMem', 200, 200, 400, 'done']);
    expect(s1.direct).toEqual({ mem: 100, aden: 727_500_000 });
    expect([s2.pool, s2.state]).toEqual([400, 'done']);
    // выкуп — на адену с обоих маршрутов
    expect(s3.pool).toBe(737_200_000 + 727_500_000);
    expect(s3.state).toBe('done');
    expect(c.baseGrowth).toBe(5);
  });

  it('прибыль реализуется по каждой единице один раз — без двойного учёта', () => {
    const c = simulate(both()).cycles[0];
    // CoL-маршрут: 737 200 000 − 700 000 000; прямой: 727 500 000 − 700 000 000
    expect(c.realized.profit).toBeCloseTo(37_200_000 + 27_500_000, 3);
    expect(c.realized.costSold).toBeCloseTo(1_400_000_000, 3);
    expect(c.realized.partial).toBe(false);
    const rows = c.events.filter((e) => e.kind === 'op' && e.realized != null);
    expect(rows.map((e) => e.kind === 'op' && e.op.type)).toEqual(['sellMemAden', 'sellCol']);
    // купленные MEM получают себестоимость покупки
    expect(simulate(both()).memCost).toBeCloseTo(7_140_000, 6);
  });

  it('без себестоимости — прибыль не выдумывается, статистика видит прямые продажи', () => {
    const v = simulate(both(null));
    expect(v.cycles[0].realized.profit).toBeNull();
    const st = ledgerStats(v, { mem: null, col: null }, T0 + 10 * H);
    expect(st.memSoldDirect).toBe(100);
    expect(st.memUnknown).toBe(100);
    expect(st.colUnknown).toBe(400);
    expect(st.hasRealized).toBe(false);
  });

  it('все MEM проданы напрямую — этап продажи CoL не требуется', () => {
    const l = ledger({ mem: 200 });
    l.ops.push(op('c1', T0 + H, 'sellMemAden', 200, 7_500_000, 3));
    const c = simulate(l).cycles[0];
    expect(c.stages.map((s) => s.state)).toEqual(['done', 'done', 'todo']);
    expect(c.stages[1].pool).toBe(0);
    expect(c.stages[2].pool).toBe(1_455_000_000);
    expect(c.end).toEqual({ mem: 0, col: 0, aden: 1_455_000_000 });
  });

  it('цикл с CoL: адена от прямой продажи в конце не увеличивает этап выкупа', () => {
    const l = ledger({ col: 100 }, 'col');
    l.ops.push(op('c1', T0 + H, 'sellCol', 100, 1_900_000, 0));
    l.ops.push(op('c1', T0 + 2 * H, 'buyMem', 27, 7_000_000, 0));
    l.ops.push(op('c1', T0 + 3 * H, 'sellMemAden', 27, 7_100_000, 0));
    const c = simulate(l).cycles[0];
    expect(c.stages.map((s) => s.type)).toEqual(['sellCol', 'buyMem', 'sellMem']);
    expect(c.stages[1].pool).toBe(190_000_000);
    expect(c.stages[2].direct).toEqual({ mem: 27, aden: 191_700_000 });
  });

  it('прежние данные: комиссия прямой продажи — как у продажи CoL; прогноз проверяется', () => {
    const raw = JSON.parse(JSON.stringify(example()));
    delete raw.settings.directFeePct;
    const opId = raw.ops.find((o: Op) => o.cycleId === raw.cycles[0].id).id;
    const fc = { opId, ts: T0, route: 'col', qty: 200, net: 1_474_400_000, buyback: 206, remainder: 3_560_000, profit: 46_400_000, roiPct: 3.25 };
    raw.cycles[0].forecasts = [fc, { ...fc, opId: 'нет-такой-операции' }, { ...fc, route: 'boat' }];
    const r = sanitizeLedger(raw);
    expect(r.ledger!.settings.directFeePct).toBe(3);
    // остаётся только прогноз существующей операции этого цикла
    expect(r.ledger!.cycles[0].forecasts).toEqual([fc]);
    expect(simulate(r.ledger!).cycles[0].forecasts).toEqual([fc]);
    // удалённая операция уносит свой прогноз
    const noOp = simulate({ ...r.ledger!, ops: r.ledger!.ops.filter((o) => o.id !== opId) });
    expect(noOp.cycles[0].forecasts).toEqual([]);
    raw.cycles[0].forecasts = [{ ts: T0, route: 'boat', qty: 200 }];
    raw.ops.push({ id: 'x1', cycleId: raw.cycles[0].id, ts: T0 + H, type: 'sellMemAden', qty: 1.5, price: 7_000_000, feePct: 3 });
    const r2 = sanitizeLedger(raw);
    expect(r2.ledger!.cycles[0].forecasts).toBeUndefined();
    expect(r2.dropped).toBe(1); // дробное количество MEM
  });
});

describe('частичное исполнение и параллельные этапы', () => {
  it('MEM продаются партиями по разным ценам: средневзвешенная цена', () => {
    const l = ledger({ mem: 200 });
    l.ops.push(op('c1', T0 + 1, 'sellMem', 50, 4), op('c1', T0 + 2, 'sellMem', 100, 4.25), op('c1', T0 + 3, 'sellMem', 50, 4.5));
    const c = simulate(l).cycles[0];
    expect(c.colFromMem).toBe(850);
    expect(c.avg.memCol).toBe(4.25);
    expect(c.end).toEqual({ mem: 0, col: 850, aden: 0 });
    expect(c.stages[0]).toMatchObject({ state: 'done', processed: 200, received: 850 });
    expect(c.stages[1]).toMatchObject({ state: 'todo', pool: 850, remaining: 850 });
    expect(c.pending.map((s) => s.type)).toEqual(['sellCol']);
  });

  it('CoL и MEM — несколькими партиями, этапы идут параллельно', () => {
    const l = ledger({ mem: 200 });
    l.ops.push(
      op('c1', T0 + 1, 'sellMem', 100, 4), // 400 CoL
      op('c1', T0 + 2, 'sellCol', 300, 1_900_000, 3), // 552 900 000
      op('c1', T0 + 3, 'buyMem', 50, 7_000_000, 2), // 357 000 000
      op('c1', T0 + 4, 'sellMem', 100, 4.5), // 450 CoL
      op('c1', T0 + 5, 'sellCol', 550, 1_950_000, 3), // 1 040 362 500
      op('c1', T0 + 6, 'buyMem', 172, 7_100_000, 2),
    );
    const c = simulate(l).cycles[0];
    expect(c.memSold).toBe(200);
    expect(c.colFromMem).toBe(850);
    expect(c.colSold).toBe(850);
    expect(c.adenGross).toBe(570_000_000 + 1_072_500_000);
    expect(c.adenNet).toBe(552_900_000 + 1_040_325_000);
    expect(c.avg.colGross).toBeCloseTo((570_000_000 + 1_072_500_000) / 850, 6);
    expect(c.memBought).toBe(222);
    const spent = 357_000_000 + 172 * 7_100_000 + Math.ceil(172 * 7_100_000 * 0.02);
    expect(c.adenSpent).toBe(spent);
    expect(c.avg.buy).toBeCloseTo((350_000_000 + 172 * 7_100_000) / 222, 6);
    expect(c.end).toEqual({ mem: 222, col: 0, aden: 552_900_000 + 1_040_325_000 - spent });
    expect(c.trade.mem).toBe(22);
    expect(c.stages.every((s) => s.state === 'done')).toBe(true);
  });

  it('прогресс незавершённого этапа', () => {
    const l = ledger({ mem: 200 });
    l.ops.push(op('c1', T0 + 1, 'sellMem', 150, 4), op('c1', T0 + 2, 'sellCol', 200, 1_900_000, 3));
    const c = simulate(l).cycles[0];
    expect(c.stages[0]).toMatchObject({ state: 'active', processed: 150, remaining: 50, progress: 0.75 });
    expect(c.stages[1]).toMatchObject({ state: 'active', pool: 600, processed: 200, remaining: 400 });
    expect(c.stages[2]).toMatchObject({ state: 'todo', pool: 368_600_000 });
    expect(c.pending.map((s) => s.type)).toEqual(['sellMem', 'sellCol', 'buyMem']);
  });

  it('цикл может начинаться с адены или с CoL', () => {
    const a = ledger({ aden: 1_470_840_000 }, 'aden');
    a.ops.push(op('c1', T0 + 1, 'buyMem', 206, 7_000_000, 2), op('c1', T0 + 2, 'sellMem', 206, 4), op('c1', T0 + 3, 'sellCol', 824, 1_900_000, 3));
    const c = simulate(a).cycles[0];
    expect(c.stages.map((s) => s.type)).toEqual(['buyMem', 'sellMem', 'sellCol']);
    expect(c.end).toEqual({ mem: 0, col: 0, aden: 1_518_632_000 });
    expect(c.trade.aden).toBe(47_792_000);
    // MEM куплены за адену — себестоимость известна, прибыль реализована
    expect(c.realized.profit).toBeCloseTo(47_792_000, 4);
    expect(c.result?.basis).toBe('realized');

    const k = ledger({ col: 800 }, 'col');
    expect(simulate(k).cycles[0].stages.map((s) => s.type)).toEqual(['sellCol', 'buyMem', 'sellMem']);
  });

  it('выбор начального актива', () => {
    expect(suggestBase({ mem: 200, col: 0, aden: 0 })).toBe('mem');
    expect(suggestBase({ mem: 0, col: 800, aden: 5 })).toBe('col');
    expect(suggestBase({ mem: 0, col: 0, aden: 1_000_000 })).toBe('aden');
    expect(suggestBase({ mem: 206, col: 0, aden: 3_560_000 }, 'aden')).toBe('aden');
    expect(suggestBase({ mem: 206, col: 0, aden: 0 }, 'aden')).toBe('mem');
  });
});

describe('себестоимость', () => {
  it('часть MEM без известной себестоимости — прибыль только по известной части', () => {
    const l = ledger({ mem: 100, memCost: null });
    l.flows.push(flow('c1', T0, 'deposit', 'mem', 100, 7_000_000));
    l.ops.push(op('c1', T0 + 1, 'sellMem', 200, 4), op('c1', T0 + 2, 'sellCol', 800, 1_900_000, 0));
    const c = simulate(l).cycles[0];
    // половина CoL — от MEM с известной себестоимостью 700 000 000
    expect(c.realized.partial).toBe(true);
    expect(c.realized.profit).toBeCloseTo(760_000_000 - 700_000_000, 4);
    expect(c.result?.basis).toBe('base');
  });
});

describe('пополнения и выводы', () => {
  it('не учитываются как торговая прибыль или убыток', () => {
    const l = example();
    l.cycles[0].endTs = T0 + 4 * H;
    l.cycles.push({ id: 'c2', startTs: T0 + 5 * H, endTs: null, base: 'mem' });
    l.flows.push(flow('c2', T0 + 5 * H, 'withdraw', 'aden', 3_560_000), flow('c2', T0 + 6 * H, 'deposit', 'mem', 10, 7_000_000));
    l.ops.push(op('c2', T0 + 7 * H, 'sellMem', 216, 4));
    const c = simulate(l).cycles[1];
    expect(c.start).toEqual({ mem: 206, col: 0, aden: 3_560_000 });
    expect(c.withdrawals.aden).toBe(3_560_000);
    expect(c.deposits.mem).toBe(10);
    expect(c.flowsNet).toEqual({ mem: 10, col: 0, aden: -3_560_000 });
    expect(c.end).toEqual({ mem: 0, col: 864, aden: 0 });
    expect(c.trade).toEqual({ mem: -216, col: 864, aden: 0 });
    expect(c.baseCapital).toBe(216);
    expect(c.stages[0]).toMatchObject({ pool: 216, state: 'done' });
  });
});

describe('редактирование и пересчёт', () => {
  it('правка операции в прошлом цикле меняет начальный баланс следующего', () => {
    const l = example();
    l.cycles[0].endTs = T0 + 4 * H;
    l.cycles.push({ id: 'c2', startTs: T0 + 5 * H, endTs: null, base: 'mem' });
    expect(simulate(l).cycles[1].start).toEqual({ mem: 206, col: 0, aden: 3_560_000 });
    const edited = { ...l, ops: l.ops.map((o) => (o.type === 'sellMem' ? { ...o, price: 4.25 } : o)) };
    const v = simulate(edited);
    expect(v.cycles[0].end.col).toBe(50); // 850 получено, 800 продано
    expect(v.cycles[1].start).toEqual({ mem: 206, col: 50, aden: 3_560_000 });
    // удаление операции
    const removed = { ...l, ops: l.ops.filter((o) => o.type !== 'buyMem') };
    expect(simulate(removed).cycles[1].start).toEqual({ mem: 0, col: 0, aden: 1_474_400_000 });
  });

  it('отрицательный баланс обнаруживается', () => {
    const l = ledger({ mem: 200 });
    const before = simulate(l);
    const bad = { ...l, ops: [op('c1', T0 + 1, 'sellMem', 250, 4)] };
    const after = simulate(bad);
    expect(after.overdraws).toEqual([{ cycleNo: 1, eventId: bad.ops[0].id, asset: 'mem', value: -50 }]);
    expect(newOverdraws(before, after)).toHaveLength(1);
    // удаление продажи CoL уводит покупку MEM в минус
    const ex = example();
    const noSale = { ...ex, ops: ex.ops.filter((o) => o.type !== 'sellCol') };
    const d = newOverdraws(simulate(ex), simulate(noSale));
    expect(d.map((o) => [o.asset, o.value])).toEqual([['aden', -1_470_840_000]]);
  });
});

describe('статистика', () => {
  function threeCycles(): Ledger {
    const l = example(7_140_000);
    l.cycles[0].endTs = T0 + 4 * H;
    l.cycles.push({ id: 'c2', startTs: T0 + DAY, endTs: T0 + DAY + 3 * H, base: 'mem' }, { id: 'c3', startTs: T0 + 2 * DAY, endTs: null, base: 'mem' });
    // цикл 2: 206 MEM по 3,8 CoL → 782,8 CoL; CoL по 1 800 000 (−3%) — убыток
    l.ops.push(op('c2', T0 + DAY + H, 'sellMem', 206, 3.8), op('c2', T0 + DAY + 2 * H, 'sellCol', 782.8, 1_800_000, 3));
    const aden = 3_560_000 + Math.floor(782.8 * 1_800_000 * 0.97);
    const q = maxBuy(aden, 7_000_000, 2);
    l.ops.push(op('c2', T0 + DAY + 2.5 * H, 'buyMem', q, 7_000_000, 2));
    return l;
  }

  it('счётчики циклов, прирост MEM, прибыль, комиссии, оборот', () => {
    const v = simulate(threeCycles(), T0 + 2 * DAY + H);
    const s = ledgerStats(v, { mem: null, col: null }, T0 + 2 * DAY + H);
    expect(s.completed).toBe(2);
    expect(s.profitable).toBe(1);
    expect(s.losing).toBe(1);
    expect(s.profitablePct).toBe(50);
    const c2 = v.cycles[1];
    expect(c2.result?.basis).toBe('realized');
    expect(c2.result?.status).toBe('loss');
    expect(s.memGrowth).toBe(6 + c2.trade.mem);
    expect(s.realized).toBeCloseTo(46_400_000 + c2.realized.profit!, 4);
    expect(s.fees).toBe(v.cycles[0].fees + c2.fees);
    expect(s.turnover).toBe(v.cycles[0].turnover + c2.turnover);
    expect(s.best?.no).toBe(1);
    expect(s.avgDurationMs).toBe(3.5 * H);
    expect(s.periods.all.realized).toBeCloseTo(s.realized, 4);
    // «сегодня» — только продажи CoL текущих суток
    expect(s.periods.week.cycles).toBe(2);
    const pts = cycleSeries(v);
    expect(pts.map((p) => p.no)).toEqual([1, 2]);
    expect(pts[0].mem).toBe(206);
    expect(pts[1].cumRealized).toBeCloseTo(s.realized, 4);
  });
});

describe('хранение и резервная копия', () => {
  it('недопустимые записи отбрасываются, активный — только последний цикл', () => {
    const l = example();
    const raw = JSON.parse(JSON.stringify(l));
    raw.ops.push({ id: 'x', cycleId: 'c1', ts: T0, type: 'buyMem', qty: 1.5, price: 7_000_000, feePct: 2 });
    raw.ops.push({ id: 'y', cycleId: 'nope', ts: T0, type: 'sellMem', qty: 1, price: 4, feePct: 0 });
    raw.ops.push({ id: 'z', cycleId: 'c1', ts: T0, type: 'sellCol', qty: 1, price: 1, feePct: 100 });
    raw.cycles.push({ id: 'c0', startTs: T0 + H, endTs: null, base: 'col' });
    const r = sanitizeLedger(raw);
    expect(r.dropped).toBe(3);
    expect(r.ledger?.ops).toHaveLength(3);
    expect(r.ledger?.cycles[0].endTs).toBe(T0 + H);
    expect(sanitizeLedger({ initial: { mem: -1, col: 0, aden: 0 }, cycles: [] }).ledger).toBeNull();
  });

  it('экспорт и импорт всех данных', () => {
    const l = example(7_140_000);
    const b = buildBackup(l, { ...DEFAULT_INPUTS, buyPrice: '7 000 000' }, [], T0);
    const text = JSON.stringify(b);
    const p = parseBackup(text);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.ledger).toEqual(l);
    expect(p.inputs.buyPrice).toBe('7 000 000');
    expect(p.exportedAt).toBe(new Date(T0).toISOString());
    expect(simulate(p.ledger!).balance).toEqual({ mem: 206, col: 0, aden: 3_560_000 });
    expect(parseBackup('{').ok).toBe(false);
    expect(parseBackup('{"format":"other"}')).toEqual({ ok: false, error: 'Это не резервная копия MEM Trading Calculator' });
    expect(parseBackup(JSON.stringify({ ...b, version: 99 })).ok).toBe(false);
  });
});
