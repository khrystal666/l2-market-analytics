import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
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

/** Модальное окно; на телефоне — лист снизу экрана. */
export function Modal({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true">
      <div className="panel flex max-h-[92dvh] w-full flex-col rounded-b-none shadow-2xl sm:max-w-lg sm:rounded-lg">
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

/** Короткое уведомление внизу экрана. */
export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 2200);
    return () => window.clearTimeout(t);
  }, [text, onDone]);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center px-4" style={{ paddingBottom: 'calc(var(--sab) + 16px)' }}>
      <div className="panel flex items-center gap-2 border-up/50 px-3 py-2 text-[13px] shadow-lg" role="status">
        <Icon name="check" className="text-up" />
        {text}
      </div>
    </div>
  );
}
