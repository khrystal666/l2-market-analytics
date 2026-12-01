// Калькулятор торгового капитала. Не предполагает, что весь товар будет продан.

export interface CalcInput {
  capital: number;
  buyPrice: number;
  sellPrice: number;
  /** Доступное на рынке количество (null — без ограничения). */
  available: number | null;
  /** Комиссия при продаже, %. */
  feePct: number;
  /** Комиссия при покупке, % (обычно 0). */
  buyFeePct?: number;
}

export interface Scenario {
  sharePct: number;
  soldQty: number;
  revenue: number;
  fee: number;
  /** Прибыль с учётом себестоимости ВСЕЙ закупки (непроданный остаток — в запасе). */
  cashPnl: number;
  /** Прибыль только по проданной части. */
  pnlOnSold: number;
  unsoldQty: number;
  unsoldCost: number;
}

export interface CalcResult {
  valid: boolean;
  error?: string;
  maxQty: number;
  limitedBy: 'capital' | 'market' | null;
  totalCost: number;
  freeAdena: number;
  revenue: number;
  netProfit: number;
  roiPct: number | null;
  breakEvenSellPrice: number | null;
  scenarios: Scenario[];
}

export function calculate(inp: CalcInput): CalcResult {
  const empty: CalcResult = {
    valid: false,
    maxQty: 0,
    limitedBy: null,
    totalCost: 0,
    freeAdena: inp.capital || 0,
    revenue: 0,
    netProfit: 0,
    roiPct: null,
    breakEvenSellPrice: null,
    scenarios: [],
  };
  if (!(inp.capital > 0)) return { ...empty, error: 'Укажите доступную адену' };
  if (!(inp.buyPrice > 0)) return { ...empty, error: 'Укажите цену покупки' };
  if (!(inp.sellPrice > 0)) return { ...empty, error: 'Укажите цену продажи' };
  const buyFee = 1 + (inp.buyFeePct ?? 0) / 100;
  const sellFee = 1 - inp.feePct / 100;
  const unitCost = inp.buyPrice * buyFee;
  const byCapital = Math.floor(inp.capital / unitCost + 1e-9);
  let maxQty = byCapital;
  let limitedBy: CalcResult['limitedBy'] = 'capital';
  if (inp.available != null && inp.available >= 0 && inp.available < byCapital) {
    maxQty = Math.floor(inp.available);
    limitedBy = 'market';
  }
  const totalCost = maxQty * unitCost;
  const revenueGross = maxQty * inp.sellPrice;
  const revenue = revenueGross * sellFee;
  const netProfit = revenue - totalCost;
  const scenarios: Scenario[] = [25, 50, 75, 100].map((share) => {
    const soldQty = Math.floor((maxQty * share) / 100);
    const gross = soldQty * inp.sellPrice;
    const rev = gross * sellFee;
    const soldCost = soldQty * unitCost;
    return {
      sharePct: share,
      soldQty,
      revenue: rev,
      fee: gross - rev,
      cashPnl: rev - totalCost,
      pnlOnSold: rev - soldCost,
      unsoldQty: maxQty - soldQty,
      unsoldCost: (maxQty - soldQty) * unitCost,
    };
  });
  return {
    valid: maxQty > 0,
    error: maxQty > 0 ? undefined : 'Капитала недостаточно даже для одной единицы',
    maxQty,
    limitedBy,
    totalCost,
    freeAdena: inp.capital - totalCost,
    revenue,
    netProfit,
    roiPct: totalCost > 0 ? (netProfit / totalCost) * 100 : null,
    breakEvenSellPrice: sellFee > 0 ? unitCost / sellFee : null,
    scenarios,
  };
}
