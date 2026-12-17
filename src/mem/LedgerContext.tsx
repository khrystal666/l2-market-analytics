import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { newOverdraws, simulate, type Ledger, type LedgerView, type Overdraw } from './ledger';
import { KEY_LEDGER, loadLedger, saveLedger } from './ledgerStore';
import { ASSET_NAME, amt } from './parts';
import type { Inputs } from './storage';
import { Modal } from './ui';

interface ToastState {
  text: string;
  action?: { label: string; onClick: () => void };
}

interface Ctx {
  ledger: Ledger | null;
  view: LedgerView | null;
  /**
   * Сохраняет изменённый учёт. Если после изменения какой-либо баланс уходит в минус,
   * сначала спрашивает подтверждение. Возвращает true, если изменение сохранено.
   */
  apply: (next: Ledger | null, opts?: { toast?: string; undo?: boolean }) => Promise<boolean>;
  /** Замена данных без проверок (импорт резервной копии). */
  replace: (next: Ledger | null) => void;
  toast: (t: ToastState | null) => void;
  toastState: ToastState | null;
  saveFailed: boolean;
  /** Поля калькулятора: из них подставляются цены, пока не было фактических сделок. */
  calcInputs: Inputs;
}

const LedgerCtx = createContext<Ctx | null>(null);

export function useLedger(): Ctx {
  const c = useContext(LedgerCtx);
  if (!c) throw new Error('LedgerProvider missing');
  return c;
}

export function LedgerProvider({ children, persist, calcInputs }: { children: ReactNode; persist: boolean; calcInputs: Inputs }) {
  const [ledger, setLedger] = useState<Ledger | null>(loadLedger);
  const [saveFailed, setSaveFailed] = useState(false);
  const [toastState, setToast] = useState<ToastState | null>(null);
  const [confirm, setConfirm] = useState<{ items: Overdraw[]; resolve: (ok: boolean) => void } | null>(null);
  const view = useMemo(() => (ledger ? simulate(ledger) : null), [ledger]);
  const current = useRef(ledger);
  current.current = ledger;

  // Изменения в другой вкладке подхватываются сразу.
  useEffect(() => {
    const h = (e: StorageEvent) => e.key === KEY_LEDGER && setLedger(loadLedger());
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, []);

  const commit = useCallback(
    (next: Ledger | null) => {
      current.current = next;
      setLedger(next);
      if (persist && !saveLedger(next)) setSaveFailed(true);
    },
    [persist],
  );

  const apply = useCallback<Ctx['apply']>(
    async (next, opts = {}) => {
      const prev = current.current;
      if (prev && next) {
        const fresh = newOverdraws(simulate(prev), simulate(next));
        if (fresh.length) {
          const ok = await new Promise<boolean>((resolve) => setConfirm({ items: fresh, resolve }));
          setConfirm(null);
          if (!ok) return false;
        }
      }
      commit(next);
      if (opts.toast) setToast({ text: opts.toast, action: opts.undo ? { label: 'Отменить', onClick: () => commit(prev) } : undefined });
      return true;
    },
    [commit],
  );

  const value = useMemo<Ctx>(() => ({ ledger, view, apply, replace: commit, toast: setToast, toastState, saveFailed, calcInputs }), [ledger, view, apply, commit, toastState, saveFailed, calcInputs]);

  return (
    <LedgerCtx.Provider value={value}>
      {children}
      {confirm && <OverdrawConfirm items={confirm.items} onAnswer={confirm.resolve} />}
    </LedgerCtx.Provider>
  );
}

function OverdrawConfirm({ items, onAnswer }: { items: Overdraw[]; onAnswer: (ok: boolean) => void }) {
  const no = useCallback(() => onAnswer(false), [onAnswer]);
  return (
    <Modal
      title="Баланс станет отрицательным"
      onClose={no}
      footer={
        <>
          <button type="button" className="btn" onClick={no} autoFocus>
            Отмена
          </button>
          <button type="button" className="btn border-warn bg-warn text-black hover:brightness-110" onClick={() => onAnswer(true)} data-testid="overdraw-confirm">
            Сохранить всё равно
          </button>
        </>
      }
    >
      <p className="text-[13px]">После этого изменения на балансе не хватит активов:</p>
      <ul className="mt-2 space-y-1 text-[13px]" data-testid="overdraw-list">
        {items.map((o) => (
          <li key={`${o.eventId}:${o.asset}`} className="num rounded-md border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-warn">
            Цикл №{o.cycleNo}: баланс {ASSET_NAME[o.asset]} станет {amt(o.asset, o.value)}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-2xs text-muted">Проверьте количество и порядок операций. Отрицательный баланс будет подсвечен, пока его не исправить.</p>
    </Modal>
  );
}
