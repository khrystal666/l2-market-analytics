import { useCallback, useEffect, useMemo, useState } from 'react';
import { LIMITS, calcCapital, calcCycle, type CycleInput } from './calc';
import { BreakEven, CycleFlow, Fees, Metrics, ResultHero } from './CycleView';
import { fmtAden, fmtPct, groupDigits, parseField } from './format';
import { History } from './History';
import { DEFAULT_INPUTS, KEY_DEALS, loadDeals, loadInputs, newId, saveDeals, saveInputs, storageAvailable, type Deal, type Inputs } from './storage';
import { NumField, Panel, Toast, cx, signTone, tone } from './ui';

const ADEN = { kind: 'int', maxDigits: LIMITS.adenDigits } as const;
const CAPITAL = { kind: 'int', maxDigits: LIMITS.capitalDigits } as const;
const COL = { kind: 'decimal', maxDigits: LIMITS.colDigits, maxFrac: LIMITS.colFrac } as const;
const QTY = { kind: 'int', maxDigits: LIMITS.qtyDigits } as const;
const FEE = { kind: 'decimal', maxDigits: 3, maxFrac: LIMITS.feeFrac } as const;

/** Ссылка на основное приложение (в однофайловой сборке её нет). */
const SHOW_MAIN_LINK = import.meta.env.MODE !== 'mem';

function toInput(f: Inputs): CycleInput {
  return { buyPrice: parseField(f.buyPrice), memColPrice: parseField(f.memColPrice), colPrice: parseField(f.colPrice), qty: parseField(f.qty), buyFeePct: parseField(f.buyFeePct), sellFeePct: parseField(f.sellFeePct) };
}

export function MemApp() {
  const [f, setF] = useState<Inputs>(loadInputs);
  const [deals, setDeals] = useState<Deal[]>(loadDeals);
  const [persist] = useState(storageAvailable);
  const [saveFailed, setSaveFailed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const hideToast = useCallback(() => setToast(null), []);

  const set = (k: keyof Inputs) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  // Последние введённые значения сохраняются автоматически.
  useEffect(() => {
    if (persist && !saveInputs(f)) setSaveFailed(true);
  }, [f, persist]);

  // История, изменённая в другой вкладке, подхватывается сразу.
  useEffect(() => {
    const h = (e: StorageEvent) => e.key === KEY_DEALS && setDeals(loadDeals());
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, []);

  const commit = (next: Deal[]) => {
    const sorted = [...next].sort((a, b) => b.ts - a.ts);
    setDeals(sorted);
    if (persist && !saveDeals(sorted)) setSaveFailed(true);
  };

  const inp = useMemo(() => toInput(f), [f]);
  const r = useMemo(() => calcCycle(inp), [inp]);
  const capital = parseField(f.capital);
  const cap = useMemo(() => calcCapital(capital, inp), [capital, inp]);
  const canSave = r.profit != null && !r.error && !Object.keys(r.errors).length;

  const saveDeal = () => {
    if (!canSave) return;
    commit([{ id: newId(), ts: Date.now(), buyPrice: inp.buyPrice!, memColPrice: inp.memColPrice!, colPrice: inp.colPrice!, qty: inp.qty!, buyFeePct: inp.buyFeePct ?? 0, sellFeePct: inp.sellFeePct ?? 0 }, ...deals]);
    setToast('Сделка сохранена в историю');
  };

  const t = tone(r.status);

  return (
    <div className="min-h-full">
      <header className="sticky z-30 border-b border-line bg-panel/95 backdrop-blur" style={{ top: 'var(--sat)' }}>
        <div className="mx-auto flex h-12 max-w-[1280px] items-center gap-3 px-3 sm:px-4">
          <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden className="shrink-0">
            <rect width="32" height="32" rx="6" fill="rgb(var(--panel2))" />
            <path d="M5 23l6-7 5 4 7-10 4 3" stroke="rgb(var(--up))" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-[14px] font-semibold">
              MEM <span className="hidden min-[360px]:inline">Trading </span>Calculator
            </h1>
            <div className="hidden truncate text-2xs text-muted sm:block">Адена → MEM → CoL → Адена</div>
          </div>
          {/* На телефоне итог всегда виден, пока заполняются поля */}
          <div className={cx('num ml-auto flex shrink-0 flex-col items-end rounded-md border px-2 py-0.5 leading-tight lg:hidden', t.border, t.bg)} data-testid="mini-result">
            <span className={cx('text-[13px] font-semibold', t.text)}>{fmtAden(r.profit, { plus: true })}</span>
            <span className={cx('text-2xs', t.text)}>{fmtPct(r.roiPct, { plus: true })}</span>
          </div>
          {SHOW_MAIN_LINK && (
            <a href="./" className="ml-auto hidden text-xs text-muted hover:text-fg lg:inline">
              L2 Market Analytics →
            </a>
          )}
        </div>
      </header>

      {(!persist || saveFailed) && (
        <div className="border-b border-down/40 bg-down/10 px-3 py-1.5 text-center text-xs text-down">
          <b>Данные не сохраняются:</b> браузер не даёт доступа к localStorage (приватный режим или встроенный просмотр). Откройте страницу в обычной вкладке.
        </div>
      )}
      <InstallHint />

      {/* Телефон: параметры → итог → капитал → история; ПК: слева параметры и капитал, справа итог. */}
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
          Расчёт выполняется в браузере. Последние значения и история сделок хранятся только на этом устройстве (localStorage).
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
      {toast && <Toast text={toast} onDone={hideToast} />}
    </div>
  );
}

const HINT_KEY = 'memcalc.installHint';

/** Подсказка для iPhone/iPad: как добавить калькулятор на экран «Домой». Не показывается в уже установленном приложении. */
function InstallHint() {
  const [show, setShow] = useState(() => {
    if (!/^https?:$/.test(location.protocol)) return false;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
    let hidden = false;
    try {
      hidden = localStorage.getItem(HINT_KEY) === 'hidden';
    } catch {
      /* хранилище недоступно */
    }
    return ios && !standalone && !hidden;
  });
  if (!show) return null;
  const close = () => {
    setShow(false);
    try {
      localStorage.setItem(HINT_KEY, 'hidden');
    } catch {
      /* хранилище недоступно */
    }
  };
  return (
    <div className="border-b border-info/30 bg-info/10 text-xs text-info" data-testid="install-hint">
      <div className="mx-auto flex max-w-[1280px] items-start gap-2 px-3 py-2 sm:px-4">
        <div className="min-w-0 flex-1 leading-snug">
          <b>Установить как приложение:</b> в Safari нажмите «Поделиться»{' '}
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="inline align-[-2px]" aria-label="значок «Поделиться»">
            <path d="M12 3v12M8 7l4-4 4 4M7 11H5v10h14V11h-2" />
          </svg>{' '}
          → «На экран „Домой“».
          <span className="text-info/80"> Сделки в Safari и в установленном приложении хранятся отдельно.</span>
        </div>
        <button type="button" className="-my-1 -mr-1 shrink-0 rounded px-1.5 py-1 text-[15px] leading-none hover:bg-info/15" onClick={close} aria-label="Скрыть подсказку">
          ×
        </button>
      </div>
    </div>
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
