import { useMemo } from 'react';
import { LIMITS, calcCapital, calcCycle, type CycleInput } from './calc';
import { BreakEven, CycleFlow, Fees, Metrics, ResultHero } from './CycleView';
import { fmtAden, fmtPct, groupDigits, parseField } from './format';
import { History } from './History';
import { DEFAULT_INPUTS, newId, type Deal, type Inputs } from './storage';
import { NumField, Panel, cx, signTone } from './ui';

const ADEN = { kind: 'int', maxDigits: LIMITS.adenDigits } as const;
const CAPITAL = { kind: 'int', maxDigits: LIMITS.capitalDigits } as const;
const COL = { kind: 'decimal', maxDigits: LIMITS.colDigits, maxFrac: LIMITS.colFrac } as const;
const QTY = { kind: 'int', maxDigits: LIMITS.qtyDigits } as const;
const FEE = { kind: 'decimal', maxDigits: 3, maxFrac: LIMITS.feeFrac } as const;

/** Ссылка на основное приложение (в однофайловой сборке её нет). */
export const SHOW_MAIN_LINK = import.meta.env.MODE !== 'mem';

export function toInput(f: Inputs): CycleInput {
  return { buyPrice: parseField(f.buyPrice), memColPrice: parseField(f.memColPrice), colPrice: parseField(f.colPrice), qty: parseField(f.qty), buyFeePct: parseField(f.buyFeePct), sellFeePct: parseField(f.sellFeePct) };
}

/** Калькулятор предварительной оценки сделки (не влияет на учёт торговых циклов). */
export function CalcScreen({ f, setF, deals, commit, onSaved }: {
  f: Inputs;
  setF: (u: (p: Inputs) => Inputs) => void;
  deals: Deal[];
  commit: (next: Deal[]) => void;
  onSaved: (text: string) => void;
}) {
  const set = (k: keyof Inputs) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const inp = useMemo(() => toInput(f), [f]);
  const r = useMemo(() => calcCycle(inp), [inp]);
  const capital = parseField(f.capital);
  const cap = useMemo(() => calcCapital(capital, inp), [capital, inp]);
  const canSave = r.profit != null && !r.error && !Object.keys(r.errors).length;

  const saveDeal = () => {
    if (!canSave) return;
    commit([{ id: newId(), ts: Date.now(), buyPrice: inp.buyPrice!, memColPrice: inp.memColPrice!, colPrice: inp.colPrice!, qty: inp.qty!, buyFeePct: inp.buyFeePct ?? 0, sellFeePct: inp.sellFeePct ?? 0 }, ...deals]);
    onSaved('Сделка сохранена в историю');
  };

  // Телефон: параметры → итог → капитал → история; ПК: слева параметры и капитал, справа итог.
  return (
    <main className="safe-main mx-auto flex max-w-[1280px] flex-col gap-3 p-3 sm:p-4 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start">
      <div className="contents lg:block lg:space-y-3">
        <Panel title="Параметры сделки" className="order-1 lg:order-none">
          <div className="grid grid-cols-2 gap-3" data-nav-scope>
            <div className="col-span-2">
              <NumField id="buy" label="Цена покупки 1 MEM" value={f.buyPrice} onChange={set('buyPrice')} opts={ADEN} suffix="аден" placeholder="7 000 000" error={r.errors.buyPrice} />
            </div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="rate" label="Продажа 1 MEM" value={f.memColPrice} onChange={set('memColPrice')} opts={COL} suffix="CoL" placeholder="4" error={r.errors.memColPrice} />
            </div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="col" label="Продажа 1 CoL" value={f.colPrice} onChange={set('colPrice')} opts={ADEN} suffix="аден" placeholder="1 900 000" error={r.errors.colPrice} />
            </div>
            <div className="col-span-2">
              <NumField id="qty" label="Количество MEM" value={f.qty} onChange={set('qty')} opts={QTY} suffix="шт." placeholder="1" error={r.errors.qty} />
            </div>
            {/* Продажа MEM за CoL комиссией не облагается */}
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="buyFee" label="Комиссия покупки" value={f.buyFeePct} onChange={set('buyFeePct')} opts={FEE} suffix="%" placeholder="0" error={r.errors.buyFeePct} hint="% от стоимости MEM" />
            </div>
            <div className="col-span-2 min-[380px]:col-span-1">
              <NumField id="sellFee" label="Комиссия продажи" value={f.sellFeePct} onChange={set('sellFeePct')} opts={FEE} suffix="%" placeholder="0" error={r.errors.sellFeePct} hint="% от продажи CoL" />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn btn-primary h-10 flex-1 text-[14px]" onClick={saveDeal} disabled={!canSave} title={canSave ? undefined : 'Заполните все поля сделки'}>
              Сохранить сделку
            </button>
            <button type="button" className="btn h-10" onClick={() => setF((p) => ({ ...DEFAULT_INPUTS, capital: p.capital }))} title="Очистить параметры сделки (капитал сохраняется)">
              Очистить
            </button>
          </div>
        </Panel>

        <Panel title="Капитал" className="order-3 lg:order-none">
          <NumField id="capital" label="Доступный капитал" value={f.capital} onChange={set('capital')} opts={CAPITAL} suffix="аден" placeholder="1 000 000 000" error={cap.error && cap.maxQty == null ? cap.error : null} />
          <CapitalResult
            cap={cap}
            need={inp.buyPrice == null || r.errors.buyPrice ? 'Укажите цену покупки MEM.' : r.errors.buyFeePct ? 'Исправьте комиссию покупки.' : null}
            hasCapital={capital != null}
            onApply={(q) => set('qty')(groupDigits(String(q)))}
          />
        </Panel>
      </div>

      <div className="order-2 min-w-0 space-y-3 lg:order-none">
        <ResultHero inp={inp} r={r} />
        <CycleFlow inp={inp} r={r} />
        <Metrics inp={inp} r={r} />
        <Fees inp={inp} r={r} />
        <BreakEven inp={inp} r={r} />
      </div>

      <div className="order-4 min-w-0 lg:order-none lg:col-span-2">
        <History deals={deals} onUpdate={(d) => commit(deals.map((x) => (x.id === d.id ? d : x)))} onDelete={(id) => commit(deals.filter((x) => x.id !== id))} />
      </div>

      <footer className="order-5 pb-1 text-center text-2xs text-muted lg:order-none lg:col-span-2">
        Калькулятор — предварительная оценка: сохранённые здесь сделки не меняют балансы торговых циклов. Расчёт выполняется в браузере, данные хранятся только на этом устройстве (localStorage).
        {SHOW_MAIN_LINK && (
          <>
            {' '}
            <a href="./" className="underline hover:text-fg">
              L2 Market Analytics
            </a>
          </>
        )}
      </footer>
    </main>
  );
}

function CapitalResult({ cap, need, hasCapital, onApply }: { cap: ReturnType<typeof calcCapital>; need: string | null; hasCapital: boolean; onApply: (qty: number) => void }) {
  if (!hasCapital) return <p className="mt-2 text-2xs text-muted">Покажет, сколько MEM можно купить с учётом комиссии покупки и какую чистую прибыль это даст при текущих ценах.</p>;
  if (need) return <p className="mt-2 text-2xs text-muted">{need}</p>;
  if (cap.error) return <p className="mt-2 text-xs text-down">{cap.error}</p>;
  const c = cap.cycle;
  const rows: [string, string, string?][] = [
    ['Вложения с комиссией покупки', fmtAden(cap.cost)],
    ['Остаток капитала', fmtAden(cap.remainder)],
    ['Чистая выручка', fmtAden(c?.revenue)],
    ['Комиссии всего', fmtAden(c?.totalFees)],
  ];
  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="lbl">Можно купить</div>
          <div className="num text-[22px] font-semibold leading-tight" data-testid="cap-qty">
            {fmtAden(cap.maxQty)} <span className="text-xs font-normal text-muted">MEM</span>
          </div>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => cap.maxQty && onApply(cap.maxQty)} title="Подставить это количество в расчёт сделки">
          В расчёт
        </button>
      </div>
      <dl className="num grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right">{v}</dd>
          </div>
        ))}
        <dt className="text-muted">Потенциальная чистая прибыль</dt>
        <dd className={cx('text-right text-[14px] font-semibold', signTone(c?.profit))} data-testid="cap-profit">
          {fmtAden(c?.profit, { plus: true })}
        </dd>
        <dt className="text-muted">Рентабельность</dt>
        <dd className={cx('text-right', signTone(c?.profit))}>{fmtPct(c?.roiPct, { plus: true })}</dd>
      </dl>
    </div>
  );
}
