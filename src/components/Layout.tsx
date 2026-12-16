import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { TIME_ZONES } from '../domain/types';
import { useNow } from '../state/hooks';
import { useStore } from '../state/store';
import { DAY, fmtTime, zonedHourFloat } from '../lib/time';
import { Icon, type IconName } from './icons';
import { ConfirmHost, Toasts, cx } from './ui';

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Dashboard', icon: 'dashboard' },
  { to: '/entry', label: 'Внесение цен', icon: 'entry' },
  { to: '/items', label: 'Товары', icon: 'items' },
  { to: '/scanner', label: 'Market Scanner', icon: 'scanner' },
  { to: '/heatmap', label: 'Heatmap', icon: 'heatmap' },
  { to: '/compare', label: 'Сравнение', icon: 'compare' },
  { to: '/journal', label: 'Trading Journal', icon: 'journal' },
  { to: '/calculator', label: 'Калькулятор прибыли', icon: 'calc' },
  { to: '/events', label: 'Рыночные события', icon: 'events' },
  { to: '/settings', label: 'Настройки', icon: 'settings' },
];

/** Прайм-тайм — только справочный индикатор, на рекомендации не влияет. */
function inRange(h: number, [a, b]: [number, number]) {
  return a <= b ? h >= a && h < b : h >= a || h < b;
}

function Clocks() {
  const now = useNow(20_000);
  const s = useStore((x) => x.settings);
  const euOn = inRange(zonedHourFloat(now, 'Europe/Rome'), s.primeTimes.eu);
  const brOn = inRange(zonedHourFloat(now, 'America/Sao_Paulo'), s.primeTimes.br);
  return (
    <div className="flex items-center gap-3 overflow-x-auto text-xs">
      {TIME_ZONES.map((z) => (
        <span key={z.id} className={cx('num whitespace-nowrap', z.id === s.timezone ? 'text-fg font-semibold' : 'text-muted', z.id === 'UTC' && z.id !== s.timezone && 'hidden sm:inline')} title={z.label}>
          <span className="mr-1 text-2xs text-muted">{z.short}</span>
          {fmtTime(now, z.id)}
        </span>
      ))}
      <span className="hidden h-4 w-px bg-line sm:block" />
      <span className={cx('chip ring-1 whitespace-nowrap', euOn ? 'bg-info/15 text-info ring-info/40' : 'text-muted ring-line')} title={`Предполагаемый прайм-тайм Европы ${s.primeTimes.eu[0]}:00–${s.primeTimes.eu[1]}:00 (Рим). Справочно, на сигналы не влияет.`}>
        EU {euOn ? 'prime' : 'off'}
      </span>
      <span className={cx('chip ring-1 whitespace-nowrap', brOn ? 'bg-info/15 text-info ring-info/40' : 'text-muted ring-line')} title={`Предполагаемый прайм-тайм Бразилии ${s.primeTimes.br[0]}:00–${s.primeTimes.br[1]}:00 (Сан-Паулу). Справочно, на сигналы не влияет.`}>
        BR {brOn ? 'prime' : 'off'}
      </span>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [loc.pathname]);
  const settings = useStore((s) => s.settings);
  const storageMode = useStore((s) => s.storageMode);
  const update = useStore((s) => s.updateSettings);
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  const obsCount = useStore((s) => s.observations.filter((o) => !o.demo).length);
  const backupDue = obsCount > 0 && (!settings.lastBackupAt || Date.now() - settings.lastBackupAt > 7 * DAY);

  const nav = (
    <nav className="flex flex-col gap-0.5 p-2">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.to === '/'}
          onClick={() => setOpen(false)}
          className={({ isActive }) => cx('flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors', isActive ? 'bg-accent/12 text-accent bg-accent/10' : 'text-muted hover:bg-panel2 hover:text-fg')}
        >
          <Icon name={n.icon} />
          {n.label}
        </NavLink>
      ))}
      {/* MEM-калькулятор — отдельная страница (mem.html), открывается вне маршрутизатора */}
      <a href="./mem.html" className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-muted transition-colors hover:bg-panel2 hover:text-fg">
        <Icon name="calc" />
        MEM калькулятор
      </a>
    </nav>
  );

  return (
    <div className="flex h-full">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-line bg-panel lg:flex">
        <Brand />
        {nav}
        <div className="mt-auto p-3 text-2xs text-muted">Данные хранятся локально в браузере (IndexedDB).</div>
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/50" />
          <aside className="safe-top absolute inset-y-0 left-0 w-64 overflow-y-auto border-r border-line bg-panel" onClick={(e) => e.stopPropagation()}>
            <Brand />
            {nav}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
          <button className="btn btn-ghost btn-sm lg:hidden" onClick={() => setOpen(true)} aria-label="Меню">
            <Icon name="menu" />
          </button>
          <div className="min-w-0 flex-1">
            <Clocks />
          </div>
          <button className="btn btn-ghost btn-sm" onClick={() => update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })} title="Сменить тему" aria-label="Сменить тему">
            <Icon name={settings.theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </header>
        {storageMode === 'memory' && (
          <div className="border-b border-down/40 bg-down/10 px-3 py-1.5 text-xs text-down">
            <b>Данные не сохраняются.</b> Это окно (например, предпросмотр файла) не даёт доступа к хранилищу браузера — всё введённое пропадёт после закрытия. Для работы откройте приложение в Safari/Chrome по ссылке или с компьютера.
          </div>
        )}
        {settings.demoMode && (
          <div className="border-b border-warn/40 bg-warn/10 px-3 py-1.5 text-xs text-warn">
            <b>ДЕМО-РЕЖИМ.</b> Показываются синтетические данные — не используйте их для реальной торговли. Отключить можно в «Настройках».
          </div>
        )}
        {backupDue && !loc.pathname.startsWith('/settings') && (
          <div className="border-b border-line bg-panel2 px-3 py-1.5 text-xs text-muted">
            Резервная копия не создавалась более 7 дней. <NavLink to="/settings" className="text-accent underline">Создать копию</NavLink>
          </div>
        )}
        <main ref={mainRef} className="min-w-0 flex-1 overflow-y-auto">
          <div key={loc.pathname} className="safe-main mx-auto max-w-[1600px] p-3 sm:p-4">
            {children}
          </div>
        </main>
      </div>
      <Toasts toasts={toasts} dismiss={dismiss} />
      <ConfirmHost />
    </div>
  );
}

function Brand() {
  return (
    <div className="flex h-12 items-center gap-2 border-b border-line px-3">
      <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="6" fill="rgb(var(--panel2))" />
        <path d="M5 23l6-7 5 4 7-10 4 3" stroke="rgb(var(--up))" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="leading-tight">
        <div className="text-[13px] font-semibold">L2 Market Analytics</div>
        <div className="text-2xs text-muted">торговый терминал</div>
      </div>
    </div>
  );
}
