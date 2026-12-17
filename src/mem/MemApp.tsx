import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/icons';
import { calcCycle } from './calc';
import { CalcScreen, SHOW_MAIN_LINK, toInput } from './CalcScreen';
import { CycleScreen } from './CycleScreen';
import { CyclesHistory } from './CyclesHistory';
import { DataScreen } from './DataScreen';
import { fmtAden, fmtPct } from './format';
import { LedgerProvider, useLedger } from './LedgerContext';
import { RoutesScreen } from './RoutesScreen';
import { StatsScreen } from './StatsScreen';
import { KEY_DEALS, loadDeals, loadInputs, saveDeals, saveInputs, storageAvailable, type Deal, type Inputs } from './storage';
import { Toast, cx, tone } from './ui';

export type Tab = 'cycle' | 'routes' | 'history' | 'stats' | 'calc' | 'data';

const TABS: { id: Tab; label: string; short: string; icon: IconName }[] = [
  { id: 'cycle', label: 'Текущий цикл', short: 'Цикл', icon: 'refresh' },
  { id: 'routes', label: 'Маршруты', short: 'Маршруты', icon: 'route' },
  { id: 'history', label: 'История циклов', short: 'История', icon: 'list' },
  { id: 'stats', label: 'Статистика', short: 'Статистика', icon: 'compare' },
  { id: 'calc', label: 'Калькулятор', short: 'Калькулятор', icon: 'calc' },
  { id: 'data', label: 'Данные', short: 'Данные', icon: 'settings' },
];
const TAB_KEY = 'memcalc.tab';
const isTab = (v: unknown): v is Tab => TABS.some((t) => t.id === v);

function initialTab(): Tab {
  const h = location.hash.replace(/^#\/?/, '');
  if (isTab(h)) return h;
  try {
    const saved = localStorage.getItem(TAB_KEY);
    if (isTab(saved)) return saved;
  } catch {
    /* хранилище недоступно */
  }
  return 'cycle';
}

/** Вкладка в адресе (#cycle, #calc…): переживает перезагрузку, кнопка «Назад» возвращает на прошлую вкладку. */
function useTab(): [Tab, (t: Tab) => void] {
  const [tab, setTab] = useState<Tab>(initialTab);
  useEffect(() => {
    const h = () => {
      const t = location.hash.replace(/^#\/?/, '');
      if (isTab(t)) setTab(t);
    };
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* хранилище недоступно */
    }
  }, [tab]);
  const go = useCallback((t: Tab) => {
    setTab(t);
    if (location.hash !== '#' + t) location.hash = t;
    window.scrollTo(0, 0);
  }, []);
  return [tab, go];
}

export function MemApp() {
  const [f, setF] = useState<Inputs>(loadInputs);
  const [deals, setDeals] = useState<Deal[]>(loadDeals);
  const [persist] = useState(storageAvailable);
  const [saveFailed, setSaveFailed] = useState(false);
  const [tab, go] = useTab();

  // Последние введённые значения калькулятора сохраняются автоматически.
  useEffect(() => {
    if (persist && !saveInputs(f)) setSaveFailed(true);
  }, [f, persist]);

  // История калькулятора, изменённая в другой вкладке, подхватывается сразу.
  useEffect(() => {
    const h = (e: StorageEvent) => e.key === KEY_DEALS && setDeals(loadDeals());
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, []);

  const commitDeals = useCallback(
    (next: Deal[]) => {
      const sorted = [...next].sort((a, b) => b.ts - a.ts);
      setDeals(sorted);
      if (persist && !saveDeals(sorted)) setSaveFailed(true);
    },
    [persist],
  );

  /** После импорта резервной копии: данные калькулятора из копии. */
  const importCalc = useCallback(
    (inputs: Inputs, imported: Deal[]) => {
      setF(inputs);
      commitDeals(imported);
    },
    [commitDeals],
  );

  return (
    <LedgerProvider persist={persist} calcInputs={f}>
      <Shell tab={tab} go={go} f={f} persist={persist} calcSaveFailed={saveFailed}>
        {tab === 'cycle' && <CycleScreen go={go} />}
        {tab === 'routes' && <RoutesScreen go={go} persist={persist} />}
        {tab === 'history' && <CyclesHistory go={go} />}
        {tab === 'stats' && <StatsScreen go={go} />}
        {tab === 'calc' && <CalcScreenWithToast f={f} setF={setF} deals={deals} commit={commitDeals} />}
        {tab === 'data' && <DataScreen inputs={f} deals={deals} onImported={importCalc} />}
      </Shell>
    </LedgerProvider>
  );
}

function CalcScreenWithToast(p: Omit<Parameters<typeof CalcScreen>[0], 'onSaved'>) {
  const { toast } = useLedger();
  return <CalcScreen {...p} onSaved={(text) => toast({ text })} />;
}

function Shell({ tab, go, f, persist, calcSaveFailed, children }: { tab: Tab; go: (t: Tab) => void; f: Inputs; persist: boolean; calcSaveFailed: boolean; children: ReactNode }) {
  const { toastState, toast, saveFailed } = useLedger();
  const hideToast = useCallback(() => toast(null), [toast]);
  const r = useMemo(() => calcCycle(toInput(f)), [f]);
  const t = tone(r.status);

  return (
    <div className="mem-root min-h-full">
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
            <div className="hidden truncate text-2xs text-muted sm:block">{tab === 'calc' ? 'Адена → MEM → CoL → Адена' : tab === 'routes' ? 'Через CoL или напрямую за адену' : 'MEM → CoL → Адена → MEM'}</div>
          </div>
          {/* ПК: вкладки в шапке */}
          <nav className="ml-4 hidden items-center gap-0.5 lg:flex" aria-label="Разделы">
            {TABS.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => go(x.id)}
                aria-current={tab === x.id ? 'page' : undefined}
                className={cx('flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-colors', tab === x.id ? 'bg-panel2 text-fg' : 'text-muted hover:text-fg')}
              >
                <Icon name={x.icon} size={15} />
                {x.label}
              </button>
            ))}
          </nav>
          {/* Калькулятор на телефоне: итог всегда виден, пока заполняются поля */}
          {tab === 'calc' && (
            <div className={cx('num ml-auto flex shrink-0 flex-col items-end rounded-md border px-2 py-0.5 leading-tight lg:hidden', t.border, t.bg)} data-testid="mini-result">
              <span className={cx('text-[13px] font-semibold', t.text)}>{fmtAden(r.profit, { plus: true })}</span>
              <span className={cx('text-2xs', t.text)}>{fmtPct(r.roiPct, { plus: true })}</span>
            </div>
          )}
          {SHOW_MAIN_LINK && (
            <a href="./" className="ml-auto hidden text-xs text-muted hover:text-fg xl:inline">
              L2 Market Analytics →
            </a>
          )}
          {/* Телефон и планшет: «Данные» (настройки, резервная копия) — в шапке, внизу остаются 5 вкладок */}
          <button
            type="button"
            onClick={() => go('data')}
            aria-label="Данные: настройки и резервная копия"
            aria-current={tab === 'data' ? 'page' : undefined}
            title="Данные: настройки и резервная копия"
            data-testid="nav-data"
            className={cx('-mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-md lg:hidden', tab === 'calc' ? 'ml-1' : 'ml-auto', tab === 'data' ? 'bg-panel2 text-accent' : 'text-muted hover:text-fg')}
          >
            <Icon name="settings" size={19} />
          </button>
        </div>
      </header>

      {(!persist || calcSaveFailed || saveFailed) && (
        <div className="border-b border-down/40 bg-down/10 px-3 py-1.5 text-center text-xs text-down">
          <b>Данные не сохраняются:</b> браузер не даёт доступа к localStorage (приватный режим, встроенный просмотр или нет места). Откройте страницу в обычной вкладке.
        </div>
      )}
      <InstallHint />

      {children}

      {/* Телефон и планшет: вкладки внизу экрана */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-panel/95 backdrop-blur lg:hidden" style={{ paddingBottom: 'var(--sab)' }} aria-label="Разделы">
        <div className="mx-auto grid h-14 max-w-[640px] grid-cols-5">
          {TABS.filter((x) => x.id !== 'data').map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => go(x.id)}
              aria-current={tab === x.id ? 'page' : undefined}
              data-testid={`nav-${x.id}`}
              className={cx('flex min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] font-medium leading-none', tab === x.id ? 'text-accent' : 'text-muted')}
            >
              <Icon name={x.icon} size={20} />
              <span className="max-w-full truncate px-0.5">{x.short}</span>
            </button>
          ))}
        </div>
      </nav>
      {toastState && <Toast text={toastState.text} action={toastState.action} onDone={hideToast} />}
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
