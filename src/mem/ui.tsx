import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Icon } from '../components/icons';
import type { Status } from './calc';
import { sanitizeInput, type SanitizeOpts } from './format';

export function cx(...xs: (string | false | null | undefined)[]): string {
  return xs.filter(Boolean).join(' ');
}

/** Классы цвета по результату сделки: зелёный — прибыль, красный — убыток, жёлтый — без прибыли. */
export function tone(status: Status | null | undefined) {
  switch (status) {
    case 'profit':
      return { text: 'text-up', border: 'border-up/50', bg: 'bg-up/[0.07]', dot: 'bg-up', chip: 'bg-up/15 text-up ring-up/40' };
    case 'loss':
      return { text: 'text-down', border: 'border-down/50', bg: 'bg-down/[0.07]', dot: 'bg-down', chip: 'bg-down/15 text-down ring-down/40' };
    case 'even':
      return { text: 'text-warn', border: 'border-warn/50', bg: 'bg-warn/[0.07]', dot: 'bg-warn', chip: 'bg-warn/15 text-warn ring-warn/40' };
    default:
      return { text: 'text-muted', border: 'border-line', bg: '', dot: 'bg-line', chip: 'bg-panel2 text-muted ring-line' };
  }
}

export const signTone = (v: number | null | undefined) => tone(v == null ? null : v > 0 ? 'profit' : v < 0 ? 'loss' : 'even').text;

export function Panel({ title, actions, children, className, bodyClass = 'p-3' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cx('panel min-w-0', className)}>
      {(title || actions) && (
        <header className="flex min-h-[38px] flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-1.5">
          {title && <h2 className="text-[12px] font-semibold uppercase tracking-wide text-muted">{title}</h2>}
          {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/** Позиция курсора после n значимых символов (цифр и десятичного разделителя). */
function caretAfter(text: string, n: number, sig: RegExp): number {
  if (n <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (sig.test(text[i]) && ++seen === n) return i + 1;
  }
  return text.length;
}

/** Переход Enter → следующее поле (на телефоне — кнопка «Далее» на клавиатуре). */
function focusNext(el: HTMLInputElement) {
  const all = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-nav]:not([disabled])'));
  const scope = el.closest('[data-nav-scope]');
  const list = scope ? all.filter((x) => scope.contains(x)) : all;
  const i = list.indexOf(el);
  if (i >= 0 && i < list.length - 1) list[i + 1].focus();
  else el.blur();
}

/**
 * Числовое поле: цифры группируются пробелами прямо при наборе, курсор не прыгает,
 * недопустимые символы (k/kk, минус, буквы) не принимаются — под полем появляется причина.
 */
export function NumField({ id, label, value, onChange, opts, suffix, error, hint, placeholder, autoFocus }: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  opts: SanitizeOpts;
  suffix?: string;
  error?: string | null;
  hint?: ReactNode;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const sig = opts.kind === 'int' ? /\d/ : /[\d.,]/;

  useLayoutEffect(() => {
    const el = ref.current;
    if (caret.current != null && el && document.activeElement === el) el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  const handle = (el: HTMLInputElement) => {
    const raw = el.value;
    const pos = el.selectionStart ?? raw.length;
    const res = sanitizeInput(raw, opts);
    if (!res.ok) {
      // значение остаётся прежним, курсор — там, где был до нажатия
      setWarn(res.reason);
      caret.current = Math.max(0, pos - Math.max(0, raw.length - value.length));
      rerender();
      return;
    }
    setWarn(null);
    const n = raw.slice(0, pos).split('').filter((c) => sig.test(c)).length;
    caret.current = caretAfter(res.text, n, sig);
    if (res.text !== value) onChange(res.text);
    else rerender();
  };

  const msg = warn ?? error;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="lbl mb-1 block">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          value={value}
          onChange={(e) => handle(e.target)}
          onBlur={() => setWarn(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              focusNext(e.currentTarget);
            }
          }}
          placeholder={placeholder}
          autoFocus={autoFocus}
          inputMode={opts.kind === 'int' ? 'numeric' : 'decimal'}
          enterKeyHint="next"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          data-nav
          aria-invalid={!!error || undefined}
          aria-describedby={msg || hint ? `${id}-msg` : undefined}
          className={cx('inp num h-10 text-[15px] font-medium', suffix && 'pr-12', error && 'inp-err', warn && !error && 'border-warn focus:border-warn focus:ring-warn/40')}
        />
        {suffix && <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted">{suffix}</span>}
      </div>
      {(msg || hint) && (
        <div id={`${id}-msg`} className={cx('mt-1 text-2xs leading-snug', error ? 'text-down' : warn ? 'text-warn' : 'text-muted')} role={msg ? 'alert' : undefined}>
          {msg ?? hint}
        </div>
      )}
    </div>
  );
}

/** Открытые модальные окна: Escape закрывает только верхнее. */
const modalStack: number[] = [];
let modalSeq = 0;
const modalSubs = new Set<() => void>();
const notifyModals = () => modalSubs.forEach((f) => f());
/** Открыто ли сейчас хоть одно модальное окно (для размещения уведомлений). */
export function useModalOpen(): boolean {
  return useSyncExternalStore(
    (f) => {
      modalSubs.add(f);
      return () => modalSubs.delete(f);
    },
    () => modalStack.length > 0,
  );
}

/** Модальное окно; на телефоне — лист снизу экрана. */
export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const id = ++modalSeq;
    modalStack.push(id);
    notifyModals();
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === id) close.current();
    };
    window.addEventListener('keydown', h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      modalStack.splice(modalStack.indexOf(id), 1);
      notifyModals();
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true">
      <div className={cx('panel sheet-max flex w-full flex-col rounded-b-none shadow-2xl sm:rounded-lg', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h3 className="font-semibold">{title}</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Закрыть">
            <Icon name="x" />
          </button>
        </div>
        <div className="overflow-y-auto p-4" data-nav-scope>
          {children}
        </div>
        {footer && <div className="safe-bottom flex justify-end gap-2 border-t border-line px-4 py-2.5">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * Короткое уведомление внизу экрана; с действием (например, «Отменить») — дольше и с кнопкой.
 * Пока открыто модальное окно, уведомление показывается сверху, чтобы не закрывать его кнопки.
 */
export function Toast({ text, onDone, action }: { text: string; onDone: () => void; action?: { label: string; onClick: () => void } }) {
  const top = useModalOpen();
  useEffect(() => {
    const t = window.setTimeout(onDone, action ? 5000 : 2200);
    return () => window.clearTimeout(t);
  }, [text, onDone, action]);
  return (
    <div
      className={cx('pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4', top ? 'top-0' : 'bottom-0')}
      style={top ? { paddingTop: 'calc(var(--sat) + 12px)' } : { paddingBottom: 'calc(var(--sab) + var(--nav-h, 0px) + 16px)' }}
    >
      <div className={cx('panel flex items-center gap-2 border-up/50 px-3 py-2 text-[13px] shadow-lg', action && 'pointer-events-auto')} role="status">
        <Icon name="check" className="text-up" />
        {text}
        {action && (
          <button
            type="button"
            className="btn btn-sm ml-1"
            onClick={() => {
              action.onClick();
              onDone();
            }}
          >
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
}

/** Переключатель из нескольких вариантов (сегменты). */
export function Segmented<T extends string>({ value, onChange, options, className, size = 'md', label }: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; disabled?: boolean; title?: string }[];
  className?: string;
  size?: 'sm' | 'md';
  label?: string;
}) {
  return (
    <div className={cx('flex rounded-md border border-line bg-panel2 p-0.5', className)} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            'min-w-0 flex-1 truncate rounded px-2 font-medium transition-colors disabled:opacity-40',
            size === 'sm' ? 'h-7 text-xs' : 'h-8 text-[13px]',
            value === o.value ? 'bg-accent text-white shadow-sm' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Полоса прогресса этапа. */
export function Progress({ value, tone: t = 'accent' }: { value: number; tone?: 'accent' | 'up' | 'warn' }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const fill = t === 'up' ? 'bg-up' : t === 'warn' ? 'bg-warn' : 'bg-accent';
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <div className={cx('h-full rounded-full transition-[width]', fill)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Кнопка удаления с подтверждением вторым нажатием. */
export function DeleteButton({ onDelete, label }: { onDelete: () => void; label: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 3000);
    return () => window.clearTimeout(t);
  }, [armed]);
  return armed ? (
    <button type="button" className="btn btn-sm border-down bg-down text-white hover:brightness-110" onClick={onDelete}>
      Удалить?
    </button>
  ) : (
    <button type="button" className="btn btn-ghost btn-sm text-muted hover:text-down" onClick={() => setArmed(true)} aria-label={label} title="Удалить">
      <Icon name="trash" />
    </button>
  );
}

export function EditButton({ onClick, label = 'Редактировать' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="btn btn-ghost btn-sm text-muted hover:text-fg" onClick={onClick} aria-label={label} title="Редактировать">
      <Icon name="edit" />
    </button>
  );
}

/** Строка «название — значение». */
export function KV({ k, v, className, vClass, testId }: { k: ReactNode; v: ReactNode; className?: string; vClass?: string; testId?: string }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-3 py-0.5', className)}>
      <dt className="min-w-0 text-muted">{k}</dt>
      <dd className={cx('num shrink-0 text-right', vClass)} data-testid={testId}>
        {v}
      </dd>
    </div>
  );
}

/** Текущее время, обновляемое с заданным интервалом (для продолжительности цикла). */
export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    const vis = () => document.visibilityState === 'visible' && setNow(Date.now());
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [intervalMs]);
  return now;
}
