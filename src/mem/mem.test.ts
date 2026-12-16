import { describe, expect, it } from 'vitest';
import { calcCapital, calcCycle, ceilTo, summarize, type CycleInput } from './calc';
import { fmtAden, fmtCol, fmtPct, parseField, sanitizeInput } from './format';
import { DEFAULT_INPUTS, sanitizeDeals, sanitizeInputs } from './storage';

const sp = (s: string) => s.replace(/\u00A0/g, ' ');
const base: CycleInput = { buyPrice: 7_000_000, memColPrice: 4, colPrice: 1_900_000, qty: 100, feePct: 0 };

describe('MEM-цикл: эталонный пример', () => {
  const r = calcCycle(base);
  it('считает все показатели', () => {
    expect(r.investment).toBe(700_000_000);
    expect(r.colReceived).toBe(400);
    expect(r.revenue).toBe(760_000_000);
    expect(r.profitPerMem).toBe(600_000);
    expect(r.profit).toBe(60_000_000);
    expect(r.roiPct).toBeCloseTo(8.5714, 4);
    expect(r.breakEvenColPrice).toBe(1_750_000);
    expect(r.breakEvenBuyPrice).toBe(7_600_000);
    // 7 000 000 / 1 900 000 = 3,6842… → вверх до 3,69 CoL
    expect(r.breakEvenMemColPrice).toBe(3.69);
    expect(r.status).toBe('profit');
    expect(r.feeAmount).toBe(0);
  });
  it('отображает как в задании', () => {
    expect(sp(fmtAden(r.investment))).toBe('700 000 000');
    expect(fmtCol(r.colReceived)).toBe('400');
    expect(sp(fmtAden(r.revenue))).toBe('760 000 000');
    expect(sp(fmtAden(r.profitPerMem))).toBe('600 000');
    expect(sp(fmtAden(r.profit))).toBe('60 000 000');
    expect(fmtPct(r.roiPct)).toBe('8,57%');
    expect(fmtPct(r.roiPct, { plus: true })).toBe('+8,57%');
    expect(sp(fmtAden(r.breakEvenColPrice))).toBe('1 750 000');
    expect(sp(fmtAden(r.breakEvenBuyPrice))).toBe('7 600 000');
  });
});

describe('MEM-цикл: статусы', () => {
  it('убыток, ноль, прибыль', () => {
    expect(calcCycle({ ...base, buyPrice: 8_000_000 }).status).toBe('loss');
    expect(calcCycle({ ...base, buyPrice: 7_600_000 }).status).toBe('even');
    expect(calcCycle({ ...base, buyPrice: 7_600_000 }).profit).toBe(0);
    expect(calcCycle({ ...base, colPrice: 1_750_000 }).status).toBe('even');
    expect(calcCycle({ ...base, buyPrice: 7_599_999 }).status).toBe('profit');
  });
  it('убыток показывается со знаком минус', () => {
    const r = calcCycle({ ...base, buyPrice: 8_000_000 });
    expect(r.profit).toBe(-40_000_000);
    expect(sp(fmtAden(r.profit, { plus: true }))).toBe('−40 000 000');
    expect(fmtPct(r.roiPct, { plus: true })).toBe('−5,00%');
  });
});

describe('MEM-цикл: комиссия и безопасное округление порогов', () => {
  it('комиссия уменьшает выручку', () => {
    const r = calcCycle({ ...base, feePct: 5 });
    expect(r.grossRevenue).toBe(760_000_000);
    expect(r.feeAmount).toBe(38_000_000);
    expect(r.revenue).toBe(722_000_000);
    expect(r.profit).toBe(22_000_000);
    expect(r.breakEvenBuyPrice).toBe(7_220_000); // без артефакта 7 219 999
  });
  it('пороги округляются в безопасную сторону', () => {
    const r = calcCycle({ ...base, feePct: 5 });
    // 7 000 000 / (4 × 0,95) = 1 842 105,26… → 1 842 106
    expect(r.breakEvenColPrice).toBe(1_842_106);
    // 7 000 000 / (1 900 000 × 0,95) = 3,8781… → 3,88
    expect(r.breakEvenMemColPrice).toBe(3.88);
    // 4 × 1 900 000 × 0,97 = 7 371 999,99… в двоичной арифметике → ровно 7 372 000
    expect(calcCycle({ ...base, feePct: 3 }).breakEvenBuyPrice).toBe(7_372_000);
    // 3,7 × 1 900 000 × 0,9 = 6 327 000
    expect(calcCycle({ ...base, memColPrice: 3.7, feePct: 10 }).breakEvenBuyPrice).toBe(6_327_000);
  });
  it('на пороге сделка никогда не убыточна', () => {
    for (const fee of [0, 0.5, 1, 2.5, 3, 5, 7.77, 10, 33.33]) {
      for (const rate of [1, 2.5, 3.7, 4, 4.1234, 7.33]) {
        for (const buy of [999_999, 7_000_000, 6_543_211]) {
          const inp = { buyPrice: buy, memColPrice: rate, colPrice: 1_900_000, qty: 37, feePct: fee };
          const r = calcCycle(inp);
          // по мин. цене CoL
          const atCol = calcCycle({ ...inp, colPrice: r.breakEvenColPrice! });
          expect(atCol.profit!).toBeGreaterThanOrEqual(0);
          expect(calcCycle({ ...inp, colPrice: r.breakEvenColPrice! - 1 }).profit!).toBeLessThan(0);
          // по мин. цене MEM в CoL
          expect(calcCycle({ ...inp, memColPrice: r.breakEvenMemColPrice! }).profit!).toBeGreaterThanOrEqual(0);
          // по макс. цене покупки
          expect(calcCycle({ ...inp, buyPrice: r.breakEvenBuyPrice! }).profit!).toBeGreaterThanOrEqual(0);
          expect(calcCycle({ ...inp, buyPrice: r.breakEvenBuyPrice! + 1, qty: 1 }).profit!).toBeLessThan(0);
        }
      }
    }
  });
  it('ceilTo', () => {
    expect(ceilTo(3.6842, 2)).toBe(3.69);
    expect(ceilTo(3.7, 2)).toBe(3.7);
    expect(ceilTo(4, 2)).toBe(4);
  });
});

describe('MEM-цикл: проверка ввода и деление на ноль', () => {
  it('пустые поля — показатели не считаются, ошибок нет', () => {
    const r = calcCycle({ buyPrice: null, memColPrice: null, colPrice: null, qty: 1, feePct: null });
    expect(r.errors).toEqual({});
    expect(r.profit).toBeNull();
    expect(r.roiPct).toBeNull();
    expect(r.breakEvenColPrice).toBeNull();
  });
  it('частичный ввод: считается всё, что возможно', () => {
    const r = calcCycle({ buyPrice: null, memColPrice: 4, colPrice: 1_900_000, qty: 100, feePct: 0 });
    expect(r.breakEvenBuyPrice).toBe(7_600_000);
    expect(r.revenue).toBe(760_000_000);
    expect(r.investment).toBeNull();
    expect(r.profit).toBeNull();
  });
  it('нули — ошибка, а не деление на ноль', () => {
    const r = calcCycle({ buyPrice: 0, memColPrice: 0, colPrice: 0, qty: 0, feePct: 0 });
    expect(r.errors.buyPrice).toBeTruthy();
    expect(r.errors.memColPrice).toBeTruthy();
    expect(r.errors.colPrice).toBeTruthy();
    expect(r.errors.qty).toBeTruthy();
    for (const v of Object.values(r)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    expect(r.breakEvenColPrice).toBeNull();
    expect(r.breakEvenMemColPrice).toBeNull();
  });
  it('отрицательные значения и комиссия ≥ 100% отклоняются', () => {
    const r = calcCycle({ ...base, buyPrice: -5, feePct: 100 });
    expect(r.errors.buyPrice).toBeTruthy();
    expect(r.errors.feePct).toBeTruthy();
    expect(r.revenue).toBeNull();
    expect(r.breakEvenBuyPrice).toBeNull();
    expect(calcCycle({ ...base, feePct: -1 }).errors.feePct).toBeTruthy();
  });
  it('дробное количество и дробная адена отклоняются', () => {
    expect(calcCycle({ ...base, qty: 1.5 }).errors.qty).toBeTruthy();
    expect(calcCycle({ ...base, buyPrice: 7_000_000.5 }).errors.buyPrice).toBeTruthy();
  });
  it('слишком большие числа не дают неточного результата', () => {
    const r = calcCycle({ ...base, buyPrice: 999_999_999_999, qty: 9_999_999 });
    expect(r.error).toBeTruthy();
    expect(r.profit).toBeNull();
  });
  it('пустая комиссия = 0%', () => {
    expect(calcCycle({ ...base, feePct: null }).profit).toBe(60_000_000);
  });
});

describe('Капитал', () => {
  it('максимальное количество и потенциальная прибыль', () => {
    const c = calcCapital(750_000_000, base);
    expect(c.maxQty).toBe(107);
    expect(c.cost).toBe(749_000_000);
    expect(c.remainder).toBe(1_000_000);
    expect(c.cycle!.profit).toBe(107 * 600_000);
  });
  it('ровно на 100 MEM', () => {
    expect(calcCapital(700_000_000, base).maxQty).toBe(100);
    expect(calcCapital(699_999_999, base).maxQty).toBe(99);
  });
  it('капитала не хватает / нет цены', () => {
    expect(calcCapital(1_000, base).error).toBeTruthy();
    expect(calcCapital(1_000, base).maxQty).toBe(0);
    expect(calcCapital(1_000_000, { ...base, buyPrice: null }).maxQty).toBeNull();
    expect(calcCapital(1_000_000, { ...base, buyPrice: 0 }).maxQty).toBeNull();
    expect(calcCapital(null, base).maxQty).toBeNull();
  });
});

describe('История: суммарная прибыль', () => {
  it('суммирует и считает средневзвешенную рентабельность', () => {
    const s = summarize([calcCycle(base), calcCycle({ ...base, buyPrice: 8_000_000 }), calcCycle({ ...base, buyPrice: null })]);
    expect(s.count).toBe(2);
    expect(s.profit).toBe(20_000_000);
    expect(s.investment).toBe(1_500_000_000);
    expect(s.roiPct).toBeCloseTo(1.3333, 4);
    expect(s.profitable).toBe(1);
    expect(s.losing).toBe(1);
  });
});

describe('Ввод чисел', () => {
  const aden = { kind: 'int' as const, maxDigits: 12 };
  const col = { kind: 'decimal' as const, maxDigits: 6, maxFrac: 4 };
  it('разделяет разряды пробелами', () => {
    expect(sanitizeInput('7000000', aden)).toEqual({ ok: true, text: '7 000 000' });
    expect(sanitizeInput('7 000 0001', aden)).toEqual({ ok: true, text: '70 000 001' });
    expect(sanitizeInput('7.000.000', aden)).toEqual({ ok: true, text: '7 000 000' });
    expect(sanitizeInput('007', aden)).toEqual({ ok: true, text: '7' });
    expect(sanitizeInput('', aden)).toEqual({ ok: true, text: '' });
  });
  it('отклоняет сокращения, минус, дроби в адене', () => {
    expect(sanitizeInput('7kk', aden).ok).toBe(false);
    expect(sanitizeInput('7кк', aden).ok).toBe(false);
    expect(sanitizeInput('-7', aden).ok).toBe(false);
    expect(sanitizeInput('7,5', aden).ok).toBe(false);
    expect(sanitizeInput('abc', aden).ok).toBe(false);
    expect(sanitizeInput('1234567890123', aden).ok).toBe(false);
  });
  it('дробная цена в CoL', () => {
    expect(sanitizeInput('3,75', col)).toEqual({ ok: true, text: '3,75' });
    expect(sanitizeInput('3.75', col)).toEqual({ ok: true, text: '3.75' });
    expect(sanitizeInput(',5', col)).toEqual({ ok: true, text: '0,5' });
    expect(sanitizeInput('3,12345', col).ok).toBe(false);
    expect(sanitizeInput('3,1,2', col).ok).toBe(false);
    expect(parseField('3,75')).toBe(3.75);
    expect(parseField('7 000 000')).toBe(7_000_000);
    expect(parseField('')).toBeNull();
  });
});

describe('localStorage: проверка сохранённых данных', () => {
  it('поля ввода', () => {
    expect(sanitizeInputs(null)).toEqual(DEFAULT_INPUTS);
    expect(sanitizeInputs({ buyPrice: '7000000', memColPrice: '4.5', qty: 5, feePct: 'x' }).buyPrice).toBe('7 000 000');
    expect(sanitizeInputs({ memColPrice: '4.5' }).memColPrice).toBe('4,5');
    expect(sanitizeInputs({ qty: 5 }).qty).toBe('1');
    expect(sanitizeInputs({ feePct: 'x' }).feePct).toBe('');
  });
  it('сделки: отбрасывает некорректные, сортирует по дате', () => {
    const ok = { id: 'a', ts: 1000, buyPrice: 7_000_000, memColPrice: 4, colPrice: 1_900_000, qty: 100, feePct: 0 };
    const deals = sanitizeDeals([
      ok,
      { ...ok, id: 'b', ts: 2000 },
      { ...ok, id: 'a' }, // дубликат
      { ...ok, id: 'c', buyPrice: -1 },
      { ...ok, id: 'd', qty: 0 },
      { ...ok, id: 'e', feePct: 100 },
      { ...ok, id: 'f', colPrice: '1' },
      null,
    ]);
    expect(deals.map((d) => d.id)).toEqual(['b', 'a']);
    expect(sanitizeDeals('oops')).toEqual([]);
  });
});
