import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { SIGNAL_LABEL, type Signal } from '../analytics/signals';
import { parsePrice } from '../lib/price';
import { Icon, type IconName } from './icons';

export function cx(...xs: (string | false | null | undefined)[]): string {
  return xs.filter(Boolean).join(' ');
}

export function Panel({ title, actions, children, className = '', bodyClass = 'p-3', subtitle }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cx('panel min-w-0', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-semibold">{title}</h2>}
            {subtitle && <div className="text-2xs text-muted">{subtitle}</div>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold leading-tight">{title}</h1>
        {subtitle && <div className="mt-0.5 text-xs text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'up' | 'down' | 'warn' }) {
  return (
    <div className="panel px-3 py-2.5 min-w-0">
      <div className="lbl truncate">{label}</div>
      <div className={cx('num mt-1 text-lg font-semibold leading-none truncate', tone === 'up' && 'text-up', tone === 'down' && 'text-down', tone === 'warn' && 'text-warn')}>{value}</div>
      {sub && <div className="mt-1 text-2xs text-muted truncate">{sub}</div>}
    </div>
  );
}

const SIG_CLS: Record<Signal, string> = {
  STRONG_BUY: 'bg-up text-white',
  BUY: 'bg-up/15 text-up ring-1 ring-up/40',
  HOLD: 'bg-info/15 text-info ring-1 ring-info/40',
  SELL: 'bg-down/15 text-down ring-1 ring-down/40',
  STRONG_SELL: 'bg-down text-white',
  WAIT: 'bg-warn/15 text-warn ring-1 ring-warn/40',
  NO_DATA: 'bg-panel2 text-muted ring-1 ring-line',
};
const SIG_ICON: Record<Signal, string> = { STRONG_BUY: '▲▲', BUY: '▲', HOLD: '■', SELL: '▼', STRONG_SELL: '▼▼', WAIT: '◷', NO_DATA: '∅' };

export function SignalBadge({ signal, title }: { signal: Signal; title?: string }) {
  return (
    <span className={cx('chip', SIG_CLS[signal])} title={title}>
      <span aria-hidden className="text-[8px]">{SIG_ICON[signal]}</span>
      {SIGNAL_LABEL[signal]}
    </span>
  );
}

export function Badge({ children, tone = 'muted', title }: { children: ReactNode; tone?: 'muted' | 'up' | 'down' | 'warn' | 'info' | 'accent'; title?: string }) {
  const cls = {
    muted: 'bg-panel2 text-muted ring-line',
    up: 'bg-up/10 text-up ring-up/30',
    down: 'bg-down/10 text-down ring-down/30',
    warn: 'bg-warn/10 text-warn ring-warn/30',
    info: 'bg-info/10 text-info ring-info/30',
    accent: 'bg-accent/10 text-accent ring-accent/30',
  }[tone];
  return (
    <span className={cx('chip ring-1 font-medium', cls)} title={title}>
      {children}
    </span>
  );
}

export function ReliabilityBar({ value, title }: { value: number | null; title?: string }) {
  if (value == null) return <span className="text-muted">—</span>;
  const tone = value >= 70 ? 'bg-up' : value >= 40 ? 'bg-warn' : 'bg-down';
  return (
    <span className="inline-flex items-center gap-1.5" title={title}>
      <span className="relative h-1.5 w-12 overflow-hidden rounded-full bg-panel2 ring-1 ring-line">
        <span className={cx('absolute inset-y-0 left-0 rounded-full', tone)} style={{ width: `${value}%` }} />
      </span>
      <span className="num text-xs">{value}</span>
    </span>
  );
}

export function Pct({ v, digits = 1, colored = true }: { v: number | null | undefined; digits?: number; colored?: boolean }) {
  if (v == null || !Number.isFinite(v)) return <span className="text-muted">—</span>;
  return <span className={cx('num', colored && v > 0 && 'text-up', colored && v < 0 && 'text-down')}>{(v > 0 ? '+' : '') + v.toFixed(digits) + '%'}</span>;
}

export function Empty({ title, children, icon = 'info' }: { title: string; children?: ReactNode; icon?: IconName }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <Icon name={icon} size={28} className="text-muted" />
      <div className="font-medium">{title}</div>
      {children && <div className="max-w-md text-xs text-muted">{children}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, options, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-md border border-line bg-panel2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx('rounded px-2.5 whitespace-nowrap font-medium transition-colors', size === 'sm' ? 'h-6 text-xs' : 'h-7 text-[13px]', value === o.value ? 'bg-panel text-fg shadow-sm ring-1 ring-line' : 'text-muted hover:text-fg')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, title }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; title?: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 select-none" title={title}>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cx('relative h-[18px] w-8 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line')}>
        <span className={cx('absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all', checked ? 'left-[16px]' : 'left-0.5')} />
      </button>
      {label && <span className="text-[13px]">{label}</span>}
    </label>
  );
}

export function Field({ label, children, hint, className = '' }: { label: ReactNode; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={cx('block min-w-0', className)}>
      <div className="lbl mb-1">{label}</div>
      {children}
      {hint && <div className="mt-1 text-2xs text-muted">{hint}</div>}
    </label>
  );
}

/** Поле ввода цены с поддержкой k/kk/kkk и подсказкой распознанного значения. */
export function PriceInput({ value, onChange, placeholder, className = '', keyboard = 'text', autoFocus, onKeyDown, inputRef, ...rest }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  keyboard?: 'text' | 'decimal';
  autoFocus?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.Ref<HTMLInputElement>;
} & Record<string, unknown>) {
  const r = parsePrice(value);
  return (
    <input
      ref={inputRef}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoFocus={autoFocus}
      inputMode={keyboard}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      enterKeyHint="next"
      onKeyDown={onKeyDown}
      className={cx('inp num', !r.ok && 'inp-err', className)}
      title={!r.ok ? r.error : undefined}
      {...rest}
    />
  );
}

// ───────── Модальные окна ─────────

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('panel flex max-h-[92vh] w-full flex-col shadow-2xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg', 'rounded-b-none sm:rounded-lg')}>
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h3 className="font-semibold">{title}</h3>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Закрыть">
            <Icon name="x" />
          </button>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
        {footer && <div className="safe-bottom flex flex-wrap justify-end gap-2 border-t border-line px-4 py-2.5">{footer}</div>}
      </div>
    </div>
  );
}

interface ConfirmReq {
  title: string;
  text: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (v: boolean) => void;
}
const useConfirm = create<{ req: ConfirmReq | null }>(() => ({ req: null }));

/** Подтверждение перед удалением/перезаписью. */
export function confirmDialog(opts: Omit<ConfirmReq, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => useConfirm.setState({ req: { ...opts, resolve } }));
}

export function ConfirmHost() {
  const req = useConfirm((s) => s.req);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (req) setTimeout(() => btn.current?.focus(), 30);
  }, [req]);
  if (!req) return null;
  const close = (v: boolean) => {
    req.resolve(v);
    useConfirm.setState({ req: null });
  };
  return (
    <Modal
      open
      onClose={() => close(false)}
      title={req.title}
      footer={
        <>
          <button className="btn" onClick={() => close(false)}>
            Отмена
          </button>
          <button ref={btn} className={cx('btn', req.danger ? 'bg-down border-down text-white hover:brightness-110' : 'btn-primary')} onClick={() => close(true)}>
            {req.confirmLabel ?? 'Подтвердить'}
          </button>
        </>
      }
    >
      <div className="text-[13px] leading-relaxed">{req.text}</div>
    </Modal>
  );
}

// ───────── Сортируемая таблица ─────────

export interface Column<T> {
  key: string;
  label: ReactNode;
  title?: string;
  render: (row: T) => ReactNode;
  sort?: (row: T) => number | string | null | undefined;
  align?: 'right' | 'left' | 'center';
  className?: string;
}

export function useSort<T>(rows: T[], cols: Column<T>[], initial: { key: string; dir: 1 | -1 }) {
  const [sort, setSort] = useState(initial);
  const col = cols.find((c) => c.key === sort.key);
  const sorted = col?.sort
    ? [...rows].sort((a, b) => {
        const va = col.sort!(a);
        const vb = col.sort!(b);
        // пустые значения всегда в конце
        if (va == null || (typeof va === 'number' && !Number.isFinite(va))) return 1;
        if (vb == null || (typeof vb === 'number' && !Number.isFinite(vb))) return -1;
        return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
      })
    : rows;
  const toggle = (key: string) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: -1 }));
  return { sorted, sort, toggle };
}

export function DataTable<T>({ rows, cols, rowKey, initialSort, onRowClick, empty, rowClass, maxHeight }: {
  rows: T[];
  cols: Column<T>[];
  rowKey: (r: T) => string;
  initialSort: { key: string; dir: 1 | -1 };
  onRowClick?: (r: T) => void;
  empty?: ReactNode;
  rowClass?: (r: T) => string;
  maxHeight?: string;
}) {
  const { sorted, sort, toggle } = useSort(rows, cols, initialSort);
  return (
    <div className="overflow-auto" style={maxHeight ? { maxHeight } : undefined}>
      <table className="tbl">
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} title={c.title} onClick={() => c.sort && toggle(c.key)} className={cx(c.sort && 'cursor-pointer hover:text-fg', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center')}>
                {c.label}
                {sort.key === c.key && <span className="ml-0.5 text-accent">{sort.dir === 1 ? '↑' : '↓'}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx(onRowClick && 'cursor-pointer', rowClass?.(r))}>
              {cols.map((c) => (
                <td key={c.key} className={cx(c.align === 'right' && 'text-right num', c.align === 'center' && 'text-center', c.className)}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && empty}
    </div>
  );
}

export function ItemIcon({ icon, size = 18 }: { icon?: string | null; size?: number }) {
  if (!icon) return <span className="inline-block rounded bg-panel2 ring-1 ring-line" style={{ width: size, height: size }} />;
  if (icon.startsWith('data:') || icon.startsWith('http')) return <img src={icon} alt="" className="inline-block rounded object-cover" style={{ width: size, height: size }} />;
  return (
    <span className="inline-flex items-center justify-center" style={{ width: size, height: size, fontSize: size * 0.8, lineHeight: 1 }}>
      {icon}
    </span>
  );
}

export function Toasts({ toasts, dismiss }: { toasts: { id: string; kind: string; text: string }[]; dismiss: (id: string) => void }) {
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,360px)] flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} onClick={() => dismiss(t.id)} className={cx('pointer-events-auto panel flex items-start gap-2 px-3 py-2 text-[13px] shadow-lg', t.kind === 'err' && 'border-down/60', t.kind === 'ok' && 'border-up/50')}>
          <Icon name={t.kind === 'err' ? 'alert' : t.kind === 'ok' ? 'check' : 'info'} className={t.kind === 'err' ? 'text-down' : t.kind === 'ok' ? 'text-up' : 'text-info'} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
