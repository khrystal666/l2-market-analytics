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
  /** Комиссия при покупке MEM за адену, % от стоимости покупки (0 ≤ x < 100). Пусто — 0%. */
  buyFeePct: number | null;
  /** Комиссия при продаже CoL за адену, % от суммы продажи (0 ≤ x < 100). Пусто — 0%. */
  sellFeePct: number | null;
  // Продажа MEM за CoL комиссией не облагается.
}

export type Status = 'profit' | 'loss' | 'even';
export type FieldName = keyof CycleInput | 'capital';
export type FieldErrors = Partial<Record<FieldName, string>>;

export interface CycleResult {
  /** Ошибки полей; при ошибке соответствующие показатели — null. */
  errors: FieldErrors;
  /** Ошибка всего расчёта (например, слишком большие числа). */
  error: string | null;
  /** Стоимость покупки MEM = цена × количество, аден. */
  purchaseCost: number | null;
  /** Комиссия при покупке MEM, аден (округлена вверх до целой адены). */
  buyFee: number | null;
  /** Общие вложения = стоимость покупки + комиссия покупки, аден. */
  investment: number | null;
  /** Получено CoL. */
  colReceived: number | null;
  /** Валовая выручка от продажи CoL до комиссии, аден. */
  grossRevenue: number | null;
  /** Комиссия при продаже CoL, аден. */
  sellFee: number | null;
  /** Чистая выручка = валовая выручка − комиссия продажи, аден (округлена вниз до целой адены). */
  revenue: number | null;
  /** Всего уплачено комиссий, аден. */
  totalFees: number | null;
  /** Прибыль до вычета комиссий = валовая выручка − стоимость покупки, аден. */
  profitBeforeFees: number | null;
  /** Чистая прибыль после вычета обеих комиссий, аден. */
  profit: number | null;
  /** Чистая прибыль с одного MEM, аден. */
  profitPerMem: number | null;
  /** Рентабельность = чистая прибыль / общие вложения, %. */
  roiPct: number | null;
  /** Результат сделки — только по чистой прибыли. */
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
export const ceilSafe = (x: number) => Math.ceil(x - tol(x)) + 0; // + 0: без «−0» при x = 0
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

/** Процент комиссии: пусто — 0%, допустимо 0 ≤ x < 100. */
function feePct(v: number | null): { v: number | null; err?: string } {
  const fee = v ?? 0;
  if (!Number.isFinite(fee) || fee < 0) return { v: null, err: 'Недопустимое значение' };
  if (fee >= 100) return { v: null, err: 'Комиссия должна быть меньше 100%' };
  return { v: fee };
}

/** Проверка полей. Пустая цена — не ошибка (расчёт ещё не заполнен), ноль и отрицательные — ошибка. */
export function validateCycle(inp: CycleInput) {
  const errors: FieldErrors = {};
  const buy = positive(inp.buyPrice, true);
  const rate = positive(inp.memColPrice, false);
  const col = positive(inp.colPrice, true);
  const buyFee = feePct(inp.buyFeePct);
  const sellFee = feePct(inp.sellFeePct);
  if (buy.err) errors.buyPrice = buy.err;
  if (rate.err) errors.memColPrice = rate.err;
  if (col.err) errors.colPrice = col.err;
  if (buyFee.err) errors.buyFeePct = buyFee.err;
  if (sellFee.err) errors.sellFeePct = sellFee.err;

  let qty: number | null = null;
  if (inp.qty == null || inp.qty < 1) errors.qty = 'Минимум 1 MEM';
  else if (!Number.isInteger(inp.qty)) errors.qty = 'Только целое число';
  else qty = inp.qty;

  return { errors, buy: buy.v, rate: rate.v, col: col.v, qty, buyFee: buyFee.v, sellFee: sellFee.v };
}

/** Комиссия покупки в адене: процент от стоимости, дробная часть округляется вверх (не в пользу трейдера). */
export function buyFeeOf(purchaseCost: number, buyFeePct: number): number {
  return ceilSafe((purchaseCost * buyFeePct) / 100);
}

const EMPTY: Omit<CycleResult, 'errors' | 'error'> = {
  purchaseCost: null,
  buyFee: null,
  investment: null,
  colReceived: null,
  grossRevenue: null,
  sellFee: null,
  revenue: null,
  totalFees: null,
  profitBeforeFees: null,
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
 * Комиссии: покупка MEM за адену — % от стоимости покупки; продажа MEM за CoL — без комиссии;
 * продажа CoL за адену — % от суммы продажи.
 */
export function calcCycle(inp: CycleInput): CycleResult {
  const { errors, buy, rate, col, qty, buyFee: bPct, sellFee: sPct } = validateCycle(inp);
  /** Доля выручки, остающаяся после комиссии продажи (0 < keep ≤ 1). */
  const keep = sPct == null ? null : (100 - sPct) / 100;

  const purchaseCost = buy != null && qty != null ? buy * qty : null;
  const colReceived = rate != null && qty != null ? rate * qty : null;
  const gross = colReceived != null && col != null ? colReceived * col : null;
  if ((purchaseCost ?? 0) * 2 > Number.MAX_SAFE_INTEGER || (gross ?? 0) > Number.MAX_SAFE_INTEGER) {
    return { ...EMPTY, errors, error: 'Слишком большие значения для точного расчёта' };
  }

  // Дробной адены не бывает: комиссия покупки округляется вверх, чистая выручка — вниз
  // (обе — в сторону осторожной оценки прибыли).
  const buyFee = purchaseCost != null && bPct != null ? buyFeeOf(purchaseCost, bPct) : null;
  const investment = purchaseCost != null && buyFee != null ? purchaseCost + buyFee : null;
  const grossRevenue = gross != null ? floorSafe(gross) : null;
  const revenue = gross != null && keep != null ? floorSafe(gross * keep) : null;
  const sellFee = grossRevenue != null && revenue != null ? grossRevenue - revenue : null;
  const totalFees = buyFee != null && sellFee != null ? buyFee + sellFee : null;
  const profitBeforeFees = grossRevenue != null && purchaseCost != null ? grossRevenue - purchaseCost : null;
  const profit = revenue != null && investment != null ? revenue - investment : null;

  return {
    errors,
    error: null,
    purchaseCost,
    buyFee,
    investment,
    colReceived,
    grossRevenue,
    sellFee,
    revenue,
    totalFees,
    profitBeforeFees,
    profit,
    profitPerMem: profit != null && qty ? profit / qty : null,
    roiPct: profit != null && investment ? (profit / investment) * 100 : null,
    status: profit == null ? null : profit > 0 ? 'profit' : profit < 0 ? 'loss' : 'even',
    // Пороги безубыточности считаются от итоговых сумм сделки с обеими комиссиями: при цене
    // не хуже порога чистая прибыль гарантированно ≥ 0 (с учётом округления до целой адены).
    // Минимальные цены продажи округляются вверх, максимальная цена покупки — вниз.
    breakEvenColPrice: investment != null && colReceived != null && keep != null ? ceilSafe(investment / (colReceived * keep)) : null,
    breakEvenMemColPrice: investment != null && qty != null && col != null && keep != null ? ceilTo(investment / (qty * col * keep), 2) : null,
    // Вложения при цене P: ⌈q·P·(1 + b)⌉ ≤ чистая выручка R ⇔ P ≤ R / (q·(1 + b)).
    breakEvenBuyPrice: revenue != null && qty != null && bPct != null ? floorSafe((revenue * 100) / (qty * (100 + bPct))) : null,
  };
}

export interface CapitalResult {
  /** Ошибка поля капитала или недостаток средств. */
  error: string | null;
  /** Максимальное количество MEM на имеющийся капитал (с учётом комиссии покупки). */
  maxQty: number | null;
  /** Вложения в maxQty MEM: стоимость покупки + комиссия покупки. */
  cost: number | null;
  /** Остаток капитала после покупки. */
  remainder: number | null;
  /** Расчёт цикла для maxQty MEM (потенциальная прибыль с учётом обеих комиссий). */
  cycle: CycleResult | null;
}

/**
 * Сколько MEM можно купить на капитал и какой будет прибыль при текущих ценах.
 * Из капитала оплачиваются покупка и её комиссия; комиссия продажи CoL удерживается
 * из выручки позже, поэтому на количество не влияет, а уменьшает потенциальную прибыль.
 */
export function calcCapital(capital: number | null, inp: CycleInput): CapitalResult {
  const none: CapitalResult = { error: null, maxQty: null, cost: null, remainder: null, cycle: null };
  if (capital == null) return none;
  if (!Number.isFinite(capital) || capital < 0 || !Number.isInteger(capital)) return { ...none, error: 'Недопустимое значение' };
  const { buy, buyFee } = validateCycle(inp);
  if (buy == null || buyFee == null) return none;
  const maxQty = maxAffordable(capital, buy, buyFee);
  if (maxQty < 1) return { ...none, maxQty: 0, cost: 0, remainder: capital, error: 'Капитала недостаточно для покупки 1 MEM' };
  const cost = buyCostOf(maxQty, buy, buyFee);
  return { error: null, maxQty, cost, remainder: capital - cost, cycle: calcCycle({ ...inp, qty: maxQty }) };
}

/** Потрачено адены на покупку qty MEM по цене price с комиссией feePct. */
export function buyCostOf(qty: number, price: number, feePct: number): number {
  return qty * price + buyFeeOf(qty * price, feePct);
}

/** Сколько MEM можно купить на capital адены с учётом комиссии покупки. */
export function maxAffordable(capital: number, price: number, feePct: number): number {
  if (!(capital > 0) || !(price > 0) || !(feePct >= 0)) return 0;
  let q = Math.floor((capital * 100) / (price * (100 + feePct)));
  // защита от погрешности деления и округления комиссии
  while (q > 0 && buyCostOf(q, price, feePct) > capital) q--;
  while (buyCostOf(q + 1, price, feePct) <= capital) q++;
  return q;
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
