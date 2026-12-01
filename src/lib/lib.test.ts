import { describe, expect, it } from 'vitest';
import { fmtCompact, parsePrice, parseQty } from './price';
import { HOUR, dayKey, fromDateTimeInputs, toTimeInput, tzOffset, zonedParts, zonedToUtc } from './time';

const v = (s: string) => {
  const r = parsePrice(s);
  return r.ok ? r.value : 'ERR';
};

describe('parsePrice', () => {
  it('suffixes', () => {
    expect(v('15k')).toBe(15_000);
    expect(v('1.5kk')).toBe(1_500_000);
    expect(v('1,5kk')).toBe(1_500_000);
    expect(v('100kk')).toBe(100_000_000);
    expect(v('1kkk')).toBe(1_000_000_000);
    expect(v('15к')).toBe(15_000);
    expect(v('2,5КК')).toBe(2_500_000);
    expect(v('3m')).toBe(3_000_000);
  });
  it('plain numbers and separators', () => {
    expect(v('15 000')).toBe(15_000);
    expect(v('15000')).toBe(15_000);
    expect(v('15,000')).toBe(15_000);
    expect(v('1.234.567')).toBe(1_234_567);
    expect(v('1,234,567.5')).toBe(1_234_567.5);
    expect(v('2.75')).toBe(2.75);
    expect(v('0,35')).toBe(0.35);
  });
  it('batch division', () => {
    expect(v('45kk/10k')).toBe(4_500);
    expect(v('1kk/3')).toBeCloseTo(333_333.3333, 3);
    expect(v('10/0')).toBe('ERR');
  });
  it('empty is null, not zero; garbage is error', () => {
    expect(v('')).toBeNull();
    expect(v('   ')).toBeNull();
    expect(v('abc')).toBe('ERR');
    expect(v('1k5')).toBe('ERR');
    expect(v('-5')).toBe('ERR');
  });
  it('quantity must be integer', () => {
    expect(parseQty('1.5k')).toEqual({ ok: true, value: 1500 });
    expect(parseQty('2.5').ok).toBe(false);
  });
  it('compact format', () => {
    expect(fmtCompact(15_000)).toBe('15k');
    expect(fmtCompact(1_500_000)).toBe('1.5kk');
    expect(fmtCompact(2_300_000_000)).toBe('2.3kkk');
  });
});

describe('time zones & DST', () => {
  it('Rome summer/winter offsets', () => {
    expect(tzOffset(Date.UTC(2026, 6, 1, 12), 'Europe/Rome')).toBe(2 * HOUR);
    expect(tzOffset(Date.UTC(2026, 0, 1, 12), 'Europe/Rome')).toBe(1 * HOUR);
    expect(tzOffset(Date.UTC(2026, 6, 1, 12), 'America/Sao_Paulo')).toBe(-3 * HOUR);
  });
  it('zonedToUtc round-trips across DST changes', () => {
    for (const [y, m, d, h] of [
      [2026, 3, 28, 14],
      [2026, 3, 29, 14],
      [2026, 10, 24, 3],
      [2026, 10, 25, 4],
      [2026, 12, 31, 23],
    ]) {
      const ts = zonedToUtc(y, m, d, h, 30, 'Europe/Rome');
      const p = zonedParts(ts, 'Europe/Rome');
      expect([p.year, p.month, p.day, p.hour, p.minute]).toEqual([y, m, d, h, 30]);
    }
  });
  it('spring-forward gap and fall-back ambiguity', () => {
    // 29.03.2026 02:30 не существует в Риме → после перехода
    const gap = zonedToUtc(2026, 3, 29, 2, 30, 'Europe/Rome');
    expect(zonedParts(gap, 'Europe/Rome').hour).toBe(3);
    // 25.10.2026 02:30 встречается дважды → берётся первый (CEST, UTC+2)
    const amb = zonedToUtc(2026, 10, 25, 2, 30, 'Europe/Rome');
    expect(amb).toBe(Date.UTC(2026, 9, 25, 0, 30));
  });
  it('day boundaries are local', () => {
    const ts = Date.UTC(2026, 6, 1, 22, 30); // 00:30 2 июля в Риме
    expect(dayKey(ts, 'Europe/Rome')).toBe('2026-07-02');
    expect(dayKey(ts, 'America/Sao_Paulo')).toBe('2026-07-01');
    expect(toTimeInput(ts, 'Europe/Rome')).toBe('00:30');
    expect(fromDateTimeInputs('2026-07-02', '00:30', 'Europe/Rome')).toBe(ts);
  });
});
