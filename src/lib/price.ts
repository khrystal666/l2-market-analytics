// Парсинг и форматирование цен в адене.
// Поддержка: 15k, 1.5kk, 1,5кк, 100kk, 1kkk, "15 000", 2.75, а также пересчёт партии:
// "45kk/10k" = цена партии / количество = 4 500 за единицу.

export type ParseResult = { ok: true; value: number | null } | { ok: false; error: string };

const MULT: Record<number, number> = { 0: 1, 1: 1e3, 2: 1e6, 3: 1e9 };

function parseSingle(raw: string): number | null | 'err' {
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  // кириллическая «к» и латинская «k», а также m/b как синонимы kk/kkk
  s = s.replace(/к/g, 'k').replace(/м/g, 'm');
  s = s.replace(/[\s  _']/g, '');
  let suffixK = 0;
  const m = s.match(/^([0-9.,]+)(k{0,3}|m|b)$/);
  if (!m) return 'err';
  let num = m[1];
  const suf = m[2];
  if (suf === 'm') suffixK = 2;
  else if (suf === 'b') suffixK = 3;
  else suffixK = suf.length;

  // Разделители: если есть и точка и запятая — последний считается десятичным.
  const lastDot = num.lastIndexOf('.');
  const lastComma = num.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decSep = lastDot > lastComma ? '.' : ',';
    const thouSep = decSep === '.' ? ',' : '.';
    num = num.split(thouSep).join('').replace(decSep, '.');
  } else if (lastComma >= 0) {
    // "1,5" -> 1.5 ; "15,000" (ровно 3 цифры после и без суффикса) -> 15000
    const parts = num.split(',');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && suffixK === 0 && parts[0].length <= 3)) {
      num = parts.join('');
    } else {
      num = num.replace(',', '.');
    }
  } else if ((num.match(/\./g) || []).length > 1) {
    num = num.split('.').join('');
  }
  if (!/^\d*\.?\d*$/.test(num) || num === '' || num === '.') return 'err';
  const v = parseFloat(num) * MULT[suffixK];
  if (!Number.isFinite(v)) return 'err';
  return v;
}

/** Разбирает строку цены. Пустая строка → value=null (поле не заполнено, НЕ ноль). */
export function parsePrice(input: string | null | undefined): ParseResult {
  if (input == null) return { ok: true, value: null };
  const s = String(input).trim();
  if (!s) return { ok: true, value: null };
  const slash = s.split('/');
  if (slash.length > 2) return { ok: false, error: 'Слишком много символов «/»' };
  const a = parseSingle(slash[0]);
  if (a === 'err' || a === null) return { ok: false, error: 'Неверный формат цены' };
  let v = a;
  if (slash.length === 2) {
    const b = parseSingle(slash[1]);
    if (b === 'err' || b === null || b === 0) return { ok: false, error: 'Неверное количество после «/»' };
    v = a / b;
  }
  if (v < 0) return { ok: false, error: 'Цена не может быть отрицательной' };
  if (v > 1e15) return { ok: false, error: 'Слишком большое значение' };
  // округление до 4 знаков, чтобы избежать артефактов плавающей точки
  return { ok: true, value: Math.round(v * 10000) / 10000 };
}

/** Разбор целого количества (поддерживает k-сокращения). */
export function parseQty(input: string | null | undefined): ParseResult {
  const r = parsePrice(input);
  if (!r.ok || r.value === null) return r;
  if (!Number.isInteger(Math.round(r.value * 1000) / 1000)) return { ok: false, error: 'Количество должно быть целым' };
  return { ok: true, value: Math.round(r.value) };
}

const fmtCache = new Map<number, Intl.NumberFormat>();
function nf(maxFrac: number): Intl.NumberFormat {
  let f = fmtCache.get(maxFrac);
  if (!f) {
    f = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: maxFrac, minimumFractionDigits: 0 });
    fmtCache.set(maxFrac, f);
  }
  return f;
}

/** Полный формат: 1 500 000 (дробные — до 2 знаков, мелкие — до 4). */
export function fmtPrice(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const frac = abs >= 1000 ? 0 : abs >= 10 ? 2 : 4;
  return nf(frac).format(v);
}

/** Компактный формат в стиле игроков: 15k, 1.5kk, 2.3kkk. */
export function fmtCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  const trim = (n: number, d: number) => {
    const s = n.toFixed(d);
    return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  };
  if (abs >= 1e9) return sign + trim(abs / 1e9, abs >= 1e11 ? 0 : 2) + 'kkk';
  if (abs >= 1e6) return sign + trim(abs / 1e6, abs >= 1e8 ? 0 : 2) + 'kk';
  if (abs >= 1e4) return sign + trim(abs / 1e3, abs >= 1e5 ? 0 : 1) + 'k';
  return sign + fmtPrice(abs);
}

export function fmtPct(v: number | null | undefined, digits = 1, withSign = true): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = v.toFixed(digits);
  return (withSign && v > 0 ? '+' : '') + s + '%';
}

export function fmtInt(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return nf(0).format(Math.round(v));
}

/** Строка для поля ввода (без группировки, компактно, без потерь точности). */
export function priceToInput(v: number | null | undefined): string {
  if (v == null) return '';
  if (v >= 1e6 && Number.isInteger(v / 1e4)) return String(v / 1e6).replace(/\.0+$/, '') + 'kk';
  if (v >= 1e4 && Number.isInteger(v / 10)) return String(v / 1e3) + 'k';
  return String(v);
}
