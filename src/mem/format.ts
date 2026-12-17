// Ввод и отображение чисел MEM-калькулятора.
// Адена — только целые числа без сокращений k/kk/kkk, разряды разделяются пробелами.

/** Неразрывный пробел: число не переносится на две строки. */
const NBSP = '\u00A0';
const MINUS = '−';

/** Разделение разрядов: "7000000" → "7 000 000". */
export function groupDigits(digits: string, sep = ' '): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

function sign(v: number, plus: boolean): string {
  if (v < 0) return MINUS;
  return plus && v > 0 ? '+' : '';
}

/** Сумма в адене: целое число, разряды через пробел, без сокращений. */
export function fmtAden(v: number | null | undefined, opts: { plus?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const r = Math.round(v);
  if (r === 0) return '0';
  return sign(r, !!opts.plus) + groupDigits(String(Math.abs(r)), NBSP);
}

/** Дробное число (CoL, проценты): до maxFrac знаков, десятичная запятая. */
export function fmtDecimal(v: number | null | undefined, maxFrac = 4, opts: { plus?: boolean; minFrac?: number } = {}): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const minFrac = opts.minFrac ?? 0;
  const p = 10 ** maxFrac;
  const r = Math.round(Math.abs(v) * p) / p;
  let [int, frac = ''] = r.toFixed(maxFrac).split('.');
  frac = frac.replace(/0+$/, '');
  if (frac.length < minFrac) frac = frac.padEnd(minFrac, '0');
  const body = groupDigits(int, NBSP) + (frac ? ',' + frac : '');
  return (r === 0 ? '' : sign(v, !!opts.plus)) + body;
}

/** Количество CoL. */
export function fmtCol(v: number | null | undefined): string {
  return fmtDecimal(v, 4);
}

/** Проценты с двумя знаками: 8,57%. */
export function fmtPct(v: number | null | undefined, opts: { plus?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return fmtDecimal(v, 2, { plus: opts.plus, minFrac: 2 }) + '%';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Дата сделки: 16.12.2026 22:40 (локальное время браузера). */
export function fmtDateTime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Значение для <input type="datetime-local">. */
export function toDateTimeLocal(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDateTimeLocal(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

// ───────── Очистка ввода ─────────

export type FieldKind = 'int' | 'decimal';

export interface SanitizeOpts {
  kind: FieldKind;
  /** Максимум цифр в целой части. */
  maxDigits: number;
  /** Максимум знаков после запятой (для decimal). */
  maxFrac?: number;
}

export type SanitizeResult = { ok: true; text: string } | { ok: false; reason: string };

const SPACES = /[\s\u00A0\u202F\u2009']/g;

/**
 * Приводит набранный текст к допустимому виду или отклоняет ввод с понятной причиной.
 * int: только цифры, разряды — пробелами ("7000000" → "7 000 000").
 * decimal: цифры и один разделитель (запятая или точка).
 */
export function sanitizeInput(raw: string, o: SanitizeOpts): SanitizeResult {
  if (/[-−–]/.test(raw)) return { ok: false, reason: 'Отрицательные значения недопустимы' };
  if (/[kкmмbб]/i.test(raw)) return { ok: false, reason: 'Без сокращений k / kk / kkk — введите число полностью' };
  let s = raw.replace(SPACES, '');
  if (/[^\d.,]/.test(s)) return { ok: false, reason: 'Допустимы только цифры' };

  if (o.kind === 'int') {
    if (/[.,]/.test(s)) {
      // "7.000.000" / "7,000,000" — разделители разрядов; "7,5" — дробь, недопустима
      if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
      else return { ok: false, reason: 'Только целое число' };
    }
    s = s.replace(/^0+(?=\d)/, '');
    if (s.length > o.maxDigits) return { ok: false, reason: 'Слишком большое значение' };
    return { ok: true, text: groupDigits(s) };
  }

  const seps = s.match(/[.,]/g) ?? [];
  if (seps.length > 1) return { ok: false, reason: 'Только один десятичный разделитель' };
  let [int, frac] = seps.length ? s.split(/[.,]/) : [s, undefined];
  int = int.replace(/^0+(?=\d)/, '');
  if (int === '' && frac !== undefined) int = '0';
  if (int.length > o.maxDigits) return { ok: false, reason: 'Слишком большое значение' };
  if (frac !== undefined && frac.length > (o.maxFrac ?? 2)) return { ok: false, reason: `Не больше ${o.maxFrac ?? 2} знаков после запятой` };
  return { ok: true, text: frac === undefined ? int : `${int}${seps[0]}${frac}` };
}

/** Число из поля ввода; пустое поле → null. */
export function parseField(text: string): number | null {
  const s = text.replace(SPACES, '').replace(',', '.');
  if (s === '' || s === '.') return null;
  const v = Number(s);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/** Текст для поля ввода из числа (для редактирования сохранённой сделки). */
export function toField(v: number, kind: FieldKind): string {
  if (kind === 'int') return groupDigits(String(Math.round(v)));
  return String(v).replace('.', ',');
}

/** Продолжительность: «45 мин», «2 ч 15 мин», «3 д 4 ч». */
export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'меньше минуты';
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} ч ${min % 60} мин` : `${h} ч`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} д ${h % 24} ч` : `${d} д`;
}

/** Только дата: 17.12.2026. */
export function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Короткая дата и время: 17.12 14:05. */
export function fmtShort(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Значение для <input type="date">. */
export function toDateInput(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Начало дня из <input type="date"> (местное время). */
export function fromDateInput(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

/** Количество актива: MEM и адена — целые с разрядами, CoL — до 4 знаков. */
export function fmtAmount(asset: 'mem' | 'col' | 'aden', v: number | null | undefined, opts: { plus?: boolean } = {}): string {
  return asset === 'col' ? fmtDecimal(v, 4, opts) : fmtAden(v, opts);
}
