import { describe, expect, it } from 'vitest';
import { calcCapital, calcCycle, ceilTo, summarize, type CycleInput } from './calc';
import { fmtAden, fmtCol, fmtPct, parseField, sanitizeInput } from './format';
import { DEFAULT_INPUTS, dealInput, sanitizeDeals, sanitizeInputs } from './storage';

const sp = (s: string) => s.replace(/\u00A0/g, ' ');
const base: CycleInput = { buyPrice: 7_000_000, memColPrice: 4, colPrice: 1_900_000, qty: 100, buyFeePct: 0, sellFeePct: 0 };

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
    expect(r.buyFee).toBe(0);
    expect(r.sellFee).toBe(0);
    expect(r.totalFees).toBe(0);
    expect(r.profitBeforeFees).toBe(60_000_000);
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

describe('MEM-цикл: комиссия продажи CoL и безопасное округление порогов', () => {
  it('комиссия уменьшает выручку', () => {
    const r = calcCycle({ ...base, sellFeePct: 5 });
    expect(r.grossRevenue).toBe(760_000_000);
    expect(r.sellFee).toBe(38_000_000);
    expect(r.revenue).toBe(722_000_000);
    expect(r.profit).toBe(22_000_000);
    expect(r.breakEvenBuyPrice).toBe(7_220_000); // без артефакта 7 219 999
  });
  it('пороги округляются в безопасную сторону', () => {
    const r = calcCycle({ ...base, sellFeePct: 5 });
    // 7 000 000 / (4 × 0,95) = 1 842 105,26… → 1 842 106
    expect(r.breakEvenColPrice).toBe(1_842_106);
    // 7 000 000 / (1 900 000 × 0,95) = 3,8781… → 3,88
    expect(r.breakEvenMemColPrice).toBe(3.88);
    // 4 × 1 900 000 × 0,97 = 7 371 999,99… в двоичной арифметике → ровно 7 372 000
    expect(calcCycle({ ...base, sellFeePct: 3 }).breakEvenBuyPrice).toBe(7_372_000);
    // 3,7 × 1 900 000 × 0,9 = 6 327 000
    expect(calcCycle({ ...base, memColPrice: 3.7, sellFeePct: 10 }).breakEvenBuyPrice).toBe(6_327_000);
  });
  it('на пороге сделка никогда не убыточна', () => {
    for (const fee of [0, 0.5, 1, 2.5, 3, 5, 7.77, 10, 33.33]) {
      for (const rate of [1, 2.5, 3.7, 4, 4.1234, 7.33]) {
        for (const buy of [999_999, 7_000_000, 6_543_211]) {
          const inp = { buyPrice: buy, memColPrice: rate, colPrice: 1_900_000, qty: 37, buyFeePct: 0, sellFeePct: fee };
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
    const r = calcCycle({ buyPrice: null, memColPrice: null, colPrice: null, qty: 1, buyFeePct: null, sellFeePct: null });
    expect(r.errors).toEqual({});
    expect(r.profit).toBeNull();
    expect(r.roiPct).toBeNull();
    expect(r.breakEvenColPrice).toBeNull();
  });
  it('частичный ввод: считается всё, что возможно', () => {
    const r = calcCycle({ buyPrice: null, memColPrice: 4, colPrice: 1_900_000, qty: 100, buyFeePct: 0, sellFeePct: 0 });
    expect(r.breakEvenBuyPrice).toBe(7_600_000);
    expect(r.revenue).toBe(760_000_000);
    expect(r.investment).toBeNull();
    expect(r.profit).toBeNull();
  });
  it('нули — ошибка, а не деление на ноль', () => {
    const r = calcCycle({ buyPrice: 0, memColPrice: 0, colPrice: 0, qty: 0, buyFeePct: 0, sellFeePct: 0 });
    expect(r.errors.buyPrice).toBeTruthy();
    expect(r.errors.memColPrice).toBeTruthy();
    expect(r.errors.colPrice).toBeTruthy();
    expect(r.errors.qty).toBeTruthy();
    for (const v of Object.values(r)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    expect(r.breakEvenColPrice).toBeNull();
    expect(r.breakEvenMemColPrice).toBeNull();
  });
  it('отрицательные значения и комиссия ≥ 100% отклоняются', () => {
    const r = calcCycle({ ...base, buyPrice: -5, sellFeePct: 100, buyFeePct: 100 });
    expect(r.errors.buyPrice).toBeTruthy();
    expect(r.errors.sellFeePct).toBeTruthy();
    expect(r.errors.buyFeePct).toBeTruthy();
    expect(r.revenue).toBeNull();
    expect(r.breakEvenBuyPrice).toBeNull();
    expect(calcCycle({ ...base, sellFeePct: -1 }).errors.sellFeePct).toBeTruthy();
    expect(calcCycle({ ...base, buyFeePct: -1 }).errors.buyFeePct).toBeTruthy();
    expect(calcCycle({ ...base, buyFeePct: 100 }).investment).toBeNull();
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
    expect(calcCycle({ ...base, buyFeePct: null, sellFeePct: null }).profit).toBe(60_000_000);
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
    expect(sanitizeInputs({ buyPrice: '7000000', memColPrice: '4.5', qty: 5, sellFeePct: 'x' }).buyPrice).toBe('7 000 000');
    expect(sanitizeInputs({ memColPrice: '4.5' }).memColPrice).toBe('4,5');
    expect(sanitizeInputs({ qty: 5 }).qty).toBe('1');
    expect(sanitizeInputs({ sellFeePct: 'x' }).sellFeePct).toBe('');
    expect(sanitizeInputs({ buyFeePct: '2.5', sellFeePct: '3' })).toMatchObject({ buyFeePct: '2,5', sellFeePct: '3' });
  });
  it('сделки: отбрасывает некорректные, сортирует по дате', () => {
    const ok = { id: 'a', ts: 1000, buyPrice: 7_000_000, memColPrice: 4, colPrice: 1_900_000, qty: 100, buyFeePct: 2, sellFeePct: 3 };
    const deals = sanitizeDeals([
      ok,
      { ...ok, id: 'b', ts: 2000 },
      { ...ok, id: 'a' }, // дубликат
      { ...ok, id: 'c', buyPrice: -1 },
      { ...ok, id: 'd', qty: 0 },
      { ...ok, id: 'e', sellFeePct: 100 },
      { ...ok, id: 'g', buyFeePct: -1 },
      { ...ok, id: 'f', colPrice: '1' },
      null,
    ]);
    expect(deals.map((d) => d.id)).toEqual(['b', 'a']);
    expect(sanitizeDeals('oops')).toEqual([]);
  });
});

describe('Две комиссии: эталонный пример (покупка 2%, продажа CoL 3%)', () => {
  const r = calcCycle({ ...base, buyFeePct: 2, sellFeePct: 3 });
  it('считает все показатели', () => {
    expect(r.purchaseCost).toBe(700_000_000);
    expect(r.buyFee).toBe(14_000_000);
    expect(r.investment).toBe(714_000_000);
    expect(r.colReceived).toBe(400);
    expect(r.grossRevenue).toBe(760_000_000);
    expect(r.sellFee).toBe(22_800_000);
    expect(r.totalFees).toBe(36_800_000);
    expect(r.revenue).toBe(737_200_000);
    expect(r.profitBeforeFees).toBe(60_000_000);
    expect(r.profit).toBe(23_200_000);
    expect(r.profitPerMem).toBe(232_000);
    expect(r.roiPct).toBeCloseTo(3.2493, 4);
    expect(r.status).toBe('profit');
  });
  it('отображает как в задании', () => {
    expect(sp(fmtAden(r.investment))).toBe('714 000 000');
    expect(sp(fmtAden(r.grossRevenue))).toBe('760 000 000');
    expect(sp(fmtAden(r.buyFee))).toBe('14 000 000');
    expect(sp(fmtAden(r.sellFee))).toBe('22 800 000');
    expect(sp(fmtAden(r.totalFees))).toBe('36 800 000');
    expect(sp(fmtAden(r.revenue))).toBe('737 200 000');
    expect(sp(fmtAden(r.profit))).toBe('23 200 000');
    expect(fmtPct(r.roiPct)).toBe('3,25%');
  });
  it('пороги безубыточности учитывают обе комиссии', () => {
    // 714 000 000 / (400 × 0,97) = 1 840 206,18… → вверх
    expect(r.breakEvenColPrice).toBe(1_840_207);
    // 714 000 000 / (100 × 1 900 000 × 0,97) = 3,8741… → 3,88 CoL
    expect(r.breakEvenMemColPrice).toBe(3.88);
    // 737 200 000 / (100 × 1,02) = 7 227 450,98… → вниз
    expect(r.breakEvenBuyPrice).toBe(7_227_450);
  });
  it('статус и цвет — только по чистой прибыли', () => {
    // до комиссий +4 000 000, после — убыток
    const loss = calcCycle({ ...base, buyPrice: 7_560_000, buyFeePct: 2, sellFeePct: 3 });
    expect(loss.profitBeforeFees).toBe(4_000_000);
    expect(loss.profit!).toBeLessThan(0);
    expect(loss.status).toBe('loss');
    expect(calcCycle({ ...base, buyPrice: 7_227_450, buyFeePct: 2, sellFeePct: 3 }).status).toBe('profit');
    expect(calcCycle({ ...base, buyPrice: 7_227_451, buyFeePct: 2, sellFeePct: 3 }).status).toBe('loss');
  });
  it('комиссия покупки с дробной суммой округляется вверх', () => {
    const x = calcCycle({ ...base, buyPrice: 7_000_001, qty: 1, buyFeePct: 1.5 });
    expect(x.buyFee).toBe(105_001); // 105 000,015
    expect(x.investment).toBe(7_105_002);
  });
  it('на пороге сделка никогда не убыточна (обе комиссии, разное количество)', () => {
    for (const bf of [0, 0.5, 1.5, 2, 3.33, 7.77]) {
      for (const sf of [0, 1, 3, 5.55]) {
        for (const rate of [2.5, 3.7, 4, 4.1234]) {
          for (const qty of [1, 3, 37, 100]) {
            for (const buy of [999_999, 6_543_211, 7_000_000]) {
              const inp = { buyPrice: buy, memColPrice: rate, colPrice: 1_900_000, qty, buyFeePct: bf, sellFeePct: sf };
              const r = calcCycle(inp);
              expect(r.profit).toBe(r.profitBeforeFees! - r.totalFees!);
              expect(calcCycle({ ...inp, colPrice: r.breakEvenColPrice! }).profit!).toBeGreaterThanOrEqual(0);
              expect(calcCycle({ ...inp, colPrice: r.breakEvenColPrice! - 1 }).profit!).toBeLessThan(0);
              expect(calcCycle({ ...inp, memColPrice: r.breakEvenMemColPrice! }).profit!).toBeGreaterThanOrEqual(0);
              expect(calcCycle({ ...inp, buyPrice: r.breakEvenBuyPrice! }).profit!).toBeGreaterThanOrEqual(0);
              expect(calcCycle({ ...inp, buyPrice: r.breakEvenBuyPrice! + 1 }).profit!).toBeLessThan(0);
            }
          }
        }
      }
    }
  });
});

describe('Капитал с комиссией покупки', () => {
  const inp = { ...base, buyFeePct: 2, sellFeePct: 3 };
  it('количество учитывает комиссию покупки', () => {
    const c = calcCapital(750_000_000, inp); // 7 140 000 за MEM с комиссией
    expect(c.maxQty).toBe(105);
    expect(c.cost).toBe(749_700_000);
    expect(c.remainder).toBe(300_000);
    expect(c.cycle!.investment).toBe(749_700_000);
    expect(c.cycle!.profit).toBe(calcCycle({ ...inp, qty: 105 }).profit);
    expect(calcCapital(714_000_000, inp).maxQty).toBe(100);
    expect(calcCapital(713_999_999, inp).maxQty).toBe(99);
  });
  it('граница с округлением комиссии', () => {
    const x = { ...base, buyPrice: 7_000_001, buyFeePct: 1.5 };
    const cost10 = calcCycle({ ...x, qty: 10 }).investment!;
    expect(calcCapital(cost10, x).maxQty).toBe(10);
    expect(calcCapital(cost10 - 1, x).maxQty).toBe(9);
  });
  it('ошибка комиссии покупки — количество не считается', () => {
    expect(calcCapital(1_000_000_000, { ...inp, buyFeePct: 100 }).maxQty).toBeNull();
  });
});

describe('localStorage: перенос данных версии 1 (одна комиссия)', () => {
  it('комиссия v1 становится комиссией продажи CoL, результат сделки не меняется', () => {
    const v1 = { id: 'old', ts: 1000, buyPrice: 7_000_000, memColPrice: 4, colPrice: 1_900_000, qty: 100, feePct: 5 };
    const [d] = sanitizeDeals([v1]);
    expect(d).toMatchObject({ buyFeePct: 0, sellFeePct: 5 });
    expect(d).not.toHaveProperty('feePct');
    const r = calcCycle(dealInput(d));
    expect(r.revenue).toBe(722_000_000);
    expect(r.profit).toBe(22_000_000);
  });
  it('поля ввода v1', () => {
    expect(sanitizeInputs({ buyPrice: '7 000 000', feePct: '5' })).toMatchObject({ buyFeePct: '0', sellFeePct: '5' });
  });
});
