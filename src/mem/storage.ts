// Хранение последних введённых значений и истории сделок в localStorage.
import { LIMITS, type CycleInput } from './calc';
import { groupDigits } from './format';

export const KEY_INPUTS = 'memcalc.inputs.v2';
export const KEY_DEALS = 'memcalc.deals.v2';
/** Версия 1: одна комиссия от итоговой выручки (продажи CoL). Переносится в v2 автоматически и остаётся как резервная копия. */
export const LEGACY_KEY_INPUTS = 'memcalc.inputs.v1';
export const LEGACY_KEY_DEALS = 'memcalc.deals.v1';

/** Текст полей ввода в том виде, в каком его видит пользователь. */
export interface Inputs {
  buyPrice: string;
  memColPrice: string;
  colPrice: string;
  qty: string;
  /** Комиссия покупки MEM за адену, %. */
  buyFeePct: string;
  /** Комиссия продажи CoL за адену, %. */
  sellFeePct: string;
  capital: string;
}

export const DEFAULT_INPUTS: Inputs = { buyPrice: '', memColPrice: '', colPrice: '', qty: '1', buyFeePct: '0', sellFeePct: '0', capital: '' };

/** Сохранённая сделка: исходные цены; вложения, прибыль и рентабельность пересчитываются при показе. */
export interface Deal {
  id: string;
  /** Дата сделки, мс. */
  ts: number;
  buyPrice: number;
  memColPrice: number;
  colPrice: number;
  qty: number;
  /** Комиссия покупки MEM за адену, %. */
  buyFeePct: number;
  /** Комиссия продажи CoL за адену, %. */
  sellFeePct: number;
}

export function dealInput(d: Deal): CycleInput {
  return { buyPrice: d.buyPrice, memColPrice: d.memColPrice, colPrice: d.colPrice, qty: d.qty, buyFeePct: d.buyFeePct, sellFeePct: d.sellFeePct };
}

export function newId(): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return Date.now().toString(36) + '-' + rnd;
}

function store(): Storage | null {
  try {
    const s = window.localStorage;
    const k = '__memcalc_probe__';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

/** localStorage недоступен (приватный режим некоторых браузеров, изолированный предпросмотр). */
export function storageAvailable(): boolean {
  return store() != null;
}

export function read(key: string): unknown {
  try {
    const raw = store()?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function write(key: string, value: unknown): boolean {
  try {
    const s = store();
    if (!s) return false;
    s.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// ───────── Проверка загруженных данных ─────────

const isStr = (v: unknown): v is string => typeof v === 'string';
const digitsOnly = (v: string, max: number) => {
  const d = v.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, max);
  return d ? groupDigits(d) : '';
};
const decimalOnly = (v: string, maxInt: number, maxFrac: number) => {
  const m = /^(\d*)(?:[.,](\d*))?$/.exec(v.replace(/\s/g, ''));
  if (!m) return '';
  const int = m[1].slice(0, maxInt);
  return m[2] === undefined ? int : `${int || '0'},${m[2].slice(0, maxFrac)}`;
};

/** Восстанавливает поля из сохранённого объекта, отбрасывая всё недопустимое. */
export function sanitizeInputs(raw: unknown): Inputs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = (k: keyof Inputs | 'feePct') => (isStr(o[k]) ? (o[k] as string) : null);
  const r = { ...DEFAULT_INPUTS };
  const b = pick('buyPrice');
  if (b != null) r.buyPrice = digitsOnly(b, LIMITS.adenDigits);
  const m = pick('memColPrice');
  if (m != null) r.memColPrice = decimalOnly(m, LIMITS.colDigits, LIMITS.colFrac);
  const c = pick('colPrice');
  if (c != null) r.colPrice = digitsOnly(c, LIMITS.adenDigits);
  const q = pick('qty');
  if (q != null) r.qty = digitsOnly(q, LIMITS.qtyDigits);
  const bf = pick('buyFeePct');
  if (bf != null) r.buyFeePct = decimalOnly(bf, 3, LIMITS.feeFrac);
  // v1: единственная комиссия бралась с итоговой выручки, то есть с продажи CoL
  const sf = pick('sellFeePct') ?? pick('feePct');
  if (sf != null) r.sellFeePct = decimalOnly(sf, 3, LIMITS.feeFrac);
  const cap = pick('capital');
  if (cap != null) r.capital = digitsOnly(cap, LIMITS.capitalDigits);
  return r;
}

const isFee = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100;
const posNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Проверяет одну сделку; недопустимые записи не загружаются. */
export function sanitizeDeal(raw: unknown): Deal | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!isStr(o.id) || !o.id) return null;
  if (!posNum(o.ts)) return null;
  if (!posNum(o.buyPrice) || !Number.isInteger(o.buyPrice)) return null;
  if (!posNum(o.memColPrice)) return null;
  if (!posNum(o.colPrice) || !Number.isInteger(o.colPrice)) return null;
  if (!posNum(o.qty) || !Number.isInteger(o.qty)) return null;
  // v1: одна комиссия (feePct) с итоговой выручки = комиссия продажи CoL, комиссии покупки не было
  const buyFee = o.buyFeePct === undefined ? 0 : o.buyFeePct;
  const sellFee = o.sellFeePct === undefined ? o.feePct : o.sellFeePct;
  if (!isFee(buyFee) || !isFee(sellFee)) return null;
  return { id: o.id, ts: o.ts, buyPrice: o.buyPrice, memColPrice: o.memColPrice, colPrice: o.colPrice, qty: o.qty, buyFeePct: buyFee, sellFeePct: sellFee };
}

export function sanitizeDeals(raw: unknown): Deal[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Deal[] = [];
  for (const r of raw) {
    const d = sanitizeDeal(r);
    if (d && !seen.has(d.id)) {
      seen.add(d.id);
      out.push(d);
    }
  }
  return out.sort((a, b) => b.ts - a.ts);
}

export function has(key: string): boolean {
  try {
    return store()?.getItem(key) != null;
  } catch {
    return false;
  }
}

/** Последние значения полей; при первом запуске новой версии — из данных v1. */
export const loadInputs = (): Inputs => sanitizeInputs(read(has(KEY_INPUTS) ? KEY_INPUTS : LEGACY_KEY_INPUTS));
export const saveInputs = (v: Inputs): boolean => write(KEY_INPUTS, v);

/** История сделок; при первом запуске новой версии сделки v1 переносятся (v1 не удаляется). */
export function loadDeals(): Deal[] {
  if (has(KEY_DEALS) || !has(LEGACY_KEY_DEALS)) return sanitizeDeals(read(KEY_DEALS));
  const migrated = sanitizeDeals(read(LEGACY_KEY_DEALS));
  write(KEY_DEALS, migrated);
  return migrated;
}
export const saveDeals = (v: Deal[]): boolean => write(KEY_DEALS, v);

export function remove(key: string): boolean {
  try {
    const s = store();
    if (!s) return false;
    s.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
