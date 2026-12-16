// Торговый цикл MEM: Адена → MEM → CoL → Адена.
// Чистые функции без зависимостей от интерфейса и хранилища.

export interface CycleInput {
  /** Цена покупки 1 MEM, аден (целое). */
  buyPrice: number | null;
  /** Цена продажи 1 MEM, CoL (может быть дробной). */
  memColPrice: number | null;
  /** Цена продажи 1 CoL, аден (целое). */
  colPrice: number | null;
  /** Количество MEM (целое, ≥ 1). */
  qty: number | null;
  /** Комиссия от итоговой выручки, % (0 ≤ x < 100). Пусто — 0%. */
  feePct: number | null;
}

export type Status = 'profit' | 'loss' | 'even';
export type FieldName = keyof CycleInput | 'capital';
export type FieldErrors = Partial<Record<FieldName, string>>;

export interface CycleResult {
  /** Ошибки полей; при ошибке соответствующие показатели — null. */
  errors: FieldErrors;
  /** Ошибка всего расчёта (например, слишком большие числа). */
  error: string | null;
  /** Общая сумма вложений, аден. */
  investment: number | null;
  /** Получено CoL. */
  colReceived: number | null;
  /** Выручка до комиссии, аден. */
  grossRevenue: number | null;
  /** Комиссия, аден. */
  feeAmount: number | null;
  /** Итоговая выручка после комиссии, аден (округлена вниз до целой адены). */
  revenue: number | null;
  /** Общая чистая прибыль, аден. */
  profit: number | null;
  /** Чистая прибыль с одного MEM, аден. */
  profitPerMem: number | null;
  /** Рентабельность, % от вложений. */
  roiPct: number | null;
  status: Status | null;
  /** Минимальная цена продажи CoL для безубыточности, аден (округлена вверх). */
  breakEvenColPrice: number | null;
  /** Минимальная цена продажи MEM в CoL для безубыточности (вверх, до 0,01 CoL). */
  breakEvenMemColPrice: number | null;
  /** Максимальная цена покупки MEM для безубыточности, аден (округлена вниз). */
  breakEvenBuyPrice: number | null;
}

/** Пределы ввода: значения больше не встречаются в игре и теряют точность в расчётах. */
export const LIMITS = {
  /** Цифр в цене в адене. */
  adenDigits: 12,
  /** Цифр в капитале. */
  capitalDigits: 15,
  /** Цифр в количестве MEM. */
  qtyDigits: 7,
  /** Цифр в целой части цены в CoL. */
  colDigits: 6,
  /** Знаков после запятой в цене в CoL. */
  colFrac: 4,
  /** Знаков после запятой в комиссии. */
  feeFrac: 2,
} as const;

// Погрешность двоичной арифметики: 4 × 1 900 000 × 0,95 может дать 7 219 999,999999999.
// Допуск на порядки меньше 1 адены, поэтому округление «в безопасную сторону» не искажается.
const tol = (x: number) => Math.max(1e-9, Math.abs(x) * 1e-12);
export const floorSafe = (x: number) => Math.floor(x + tol(x));
export const ceilSafe = (x: number) => Math.ceil(x - tol(x));
/** Округление вверх до digits знаков после запятой. */
export function ceilTo(x: number, digits: number): number {
  const p = 10 ** digits;
  return ceilSafe(x * p) / p;
}

function positive(v: number | null, integer: boolean): { v: number | null; err?: string } {
  if (v == null) return { v: null };
  if (!Number.isFinite(v) || v < 0) return { v: null, err: 'Недопустимое значение' };
  if (v === 0) return { v: null, err: 'Должно быть больше 0' };
  if (integer && !Number.isInteger(v)) return { v: null, err: 'Только целое число' };
  return { v };
}

/** Проверка полей. Пустая цена — не ошибка (расчёт ещё не заполнен), ноль и отрицательные — ошибка. */
export function validateCycle(inp: CycleInput) {
  const errors: FieldErrors = {};
  const buy = positive(inp.buyPrice, true);
  const rate = positive(inp.memColPrice, false);
  const col = positive(inp.colPrice, true);
  if (buy.err) errors.buyPrice = buy.err;
  if (rate.err) errors.memColPrice = rate.err;
  if (col.err) errors.colPrice = col.err;

  let qty: number | null = null;
  if (inp.qty == null || inp.qty < 1) errors.qty = 'Минимум 1 MEM';
  else if (!Number.isInteger(inp.qty)) errors.qty = 'Только целое число';
  else qty = inp.qty;

  let fee: number | null = inp.feePct ?? 0;
  if (!Number.isFinite(fee) || fee < 0) {
    errors.feePct = 'Недопустимое значение';
    fee = null;
  } else if (fee >= 100) {
    errors.feePct = 'Комиссия должна быть меньше 100%';
    fee = null;
  }
  return { errors, buy: buy.v, rate: rate.v, col: col.v, qty, fee };
}

const EMPTY: Omit<CycleResult, 'errors' | 'error'> = {
  investment: null,
  colReceived: null,
  grossRevenue: null,
  feeAmount: null,
  revenue: null,
  profit: null,
  profitPerMem: null,
  roiPct: null,
  status: null,
  breakEvenColPrice: null,
  breakEvenMemColPrice: null,
  breakEvenBuyPrice: null,
};

/**
 * Расчёт цикла. Каждый показатель считается, как только заполнены нужные для него поля,
 * поэтому, например, максимальная цена покупки видна ещё до ввода цены покупки.
 */
export function calcCycle(inp: CycleInput): CycleResult {
  const { errors, buy, rate, col, qty, fee } = validateCycle(inp);
  /** Доля выручки, остающаяся после комиссии (0 < keep ≤ 1). */
  const keep = fee == null ? null : (100 - fee) / 100;

  const investment = buy != null && qty != null ? buy * qty : null;
  const colReceived = rate != null && qty != null ? rate * qty : null;
  const gross = colReceived != null && col != null ? colReceived * col : null;
  if ((investment ?? 0) > Number.MAX_SAFE_INTEGER || (gross ?? 0) > Number.MAX_SAFE_INTEGER) {
    return { ...EMPTY, errors, error: 'Слишком большие значения для точного расчёта' };
  }

  // Дробную адену получить нельзя: выручка округляется вниз (в пользу осторожной оценки).
  const grossRevenue = gross != null ? floorSafe(gross) : null;
  const revenue = gross != null && keep != null ? floorSafe(gross * keep) : null;
  const feeAmount = grossRevenue != null && revenue != null ? grossRevenue - revenue : null;
  const profit = revenue != null && investment != null ? revenue - investment : null;

  return {
    errors,
    error: null,
    investment,
    colReceived,
    grossRevenue,
    feeAmount,
    revenue,
    profit,
    profitPerMem: profit != null && qty ? profit / qty : null,
    roiPct: profit != null && investment ? (profit / investment) * 100 : null,
    status: profit == null ? null : profit > 0 ? 'profit' : profit < 0 ? 'loss' : 'even',
    // Пороги безубыточности: при цене не хуже порога сделка гарантированно не убыточна.
    // Минимальные цены продажи округляются вверх, максимальная цена покупки — вниз.
    breakEvenColPrice: buy != null && rate != null && keep != null ? ceilSafe(buy / (rate * keep)) : null,
    breakEvenMemColPrice: buy != null && col != null && keep != null ? ceilTo(buy / (col * keep), 2) : null,
    breakEvenBuyPrice: rate != null && col != null && keep != null ? floorSafe(rate * col * keep) : null,
  };
}

export interface CapitalResult {
  /** Ошибка поля капитала или недостаток средств. */
  error: string | null;
  /** Максимальное количество MEM на имеющийся капитал. */
  maxQty: number | null;
  /** Стоимость закупки maxQty MEM. */
  cost: number | null;
  /** Остаток капитала после закупки. */
  remainder: number | null;
  /** Расчёт цикла для maxQty MEM (потенциальная прибыль). */
  cycle: CycleResult | null;
}

/** Сколько MEM можно купить на капитал и какой будет прибыль при текущих ценах. */
export function calcCapital(capital: number | null, inp: CycleInput): CapitalResult {
  const none: CapitalResult = { error: null, maxQty: null, cost: null, remainder: null, cycle: null };
  if (capital == null) return none;
  if (!Number.isFinite(capital) || capital < 0 || !Number.isInteger(capital)) return { ...none, error: 'Недопустимое значение' };
  const { buy } = validateCycle(inp);
  if (buy == null) return none;
  let maxQty = Math.floor(capital / buy);
  while (maxQty > 0 && maxQty * buy > capital) maxQty--; // защита от погрешности деления
  if (maxQty < 1) return { ...none, maxQty: 0, cost: 0, remainder: capital, error: 'Капитала недостаточно для покупки 1 MEM' };
  const cost = maxQty * buy;
  return { error: null, maxQty, cost, remainder: capital - cost, cycle: calcCycle({ ...inp, qty: maxQty }) };
}

export interface HistorySummary {
  count: number;
  investment: number;
  revenue: number;
  profit: number;
  /** Средневзвешенная рентабельность: суммарная прибыль / суммарные вложения. */
  roiPct: number | null;
  profitable: number;
  losing: number;
}

export function summarize(results: CycleResult[]): HistorySummary {
  const s: HistorySummary = { count: 0, investment: 0, revenue: 0, profit: 0, roiPct: null, profitable: 0, losing: 0 };
  for (const r of results) {
    if (r.profit == null || r.investment == null || r.revenue == null) continue;
    s.count++;
    s.investment += r.investment;
    s.revenue += r.revenue;
    s.profit += r.profit;
    if (r.profit > 0) s.profitable++;
    else if (r.profit < 0) s.losing++;
  }
  s.roiPct = s.investment > 0 ? (s.profit / s.investment) * 100 : null;
  return s;
}

export const STATUS_LABEL: Record<Status, string> = {
  profit: 'Прибыльная сделка',
  loss: 'Убыточная сделка',
  even: 'Сделка без прибыли',
};
