// Настройки учёта, начальный баланс, движение капитала, резервная копия и сброс.

import { useCallback, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/icons';
import { LIMITS } from './calc';
import { fmtDateTime, fmtShort, parseField, toField, type SanitizeOpts } from './format';
import { FlowForm } from './forms';
import { useLedger } from './LedgerContext';
import type { Flow, FlowKind, Ledger } from './ledger';
import { buildBackup, parseBackup, type ParsedBackup } from './ledgerStore';
import { AssetDot, amt, lastOp } from './parts';
import { KEY_ROUTES, loadRoutes, saveRoutes } from './routeLog';
import { remove, type Deal, type Inputs } from './storage';
import { DeleteButton, EditButton, KV, Modal, NumField, Panel, cx } from './ui';

const PRICE: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.adenDigits };
const FEE: SanitizeOpts = { kind: 'decimal', maxDigits: 3, maxFrac: LIMITS.feeFrac };
const MEM_QTY: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.qtyDigits };
const COL_QTY: SanitizeOpts = { kind: 'decimal', maxDigits: 9, maxFrac: 4 };
const ADEN: SanitizeOpts = { kind: 'int', maxDigits: LIMITS.capitalDigits };
const BACKUP_KEY = 'memcalc.lastBackup';

const intField = (v: number | null) => (v == null ? '' : toField(v, 'int'));
const decField = (v: number) => toField(Math.round(v * 1e4) / 1e4, 'decimal');

function readLastBackup(): number | null {
  try {
    const v = Number(localStorage.getItem(BACKUP_KEY));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function DataScreen({ inputs, deals, onImported }: { inputs: Inputs; deals: Deal[]; onImported: (inputs: Inputs, deals: Deal[]) => void }) {
  const { ledger, view } = useLedger();
  return (
    <main className="safe-main mx-auto max-w-[1100px] p-3 sm:p-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-3">
      <div className="space-y-3">
        {ledger ? <SettingsPanel l={ledger} /> : null}
        {ledger ? <InitialPanel l={ledger} /> : null}
      </div>
      <div className="mt-3 space-y-3 lg:mt-0">
        <BackupPanel inputs={inputs} deals={deals} onImported={onImported} />
        {ledger && view ? <FlowsPanel l={ledger} /> : null}
        {ledger ? <ResetPanel /> : null}
        {!ledger && <p className="px-1 text-center text-2xs text-muted">Настройки учёта появятся после ввода начального баланса на вкладке «Цикл».</p>}
      </div>
    </main>
  );
}

function SettingsPanel({ l }: { l: Ledger }) {
  const { apply } = useLedger();
  const s = l.settings;
  const [f, setF] = useState({ buy: toField(s.buyFeePct, 'decimal'), sell: toField(s.sellFeePct, 'decimal'), direct: toField(s.directFeePct, 'decimal'), mem: intField(s.ref.mem), col: intField(s.ref.col) });
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const buy = parseField(f.buy) ?? 0;
  const sell = parseField(f.sell) ?? 0;
  const direct = parseField(f.direct) ?? 0;
  const next = { buyFeePct: buy, sellFeePct: sell, directFeePct: direct, ref: { mem: parseField(f.mem) || null, col: parseField(f.col) || null } };
  const changed = next.buyFeePct !== s.buyFeePct || next.sellFeePct !== s.sellFeePct || next.directFeePct !== s.directFeePct || next.ref.mem !== s.ref.mem || next.ref.col !== s.ref.col;
  const valid = buy < 100 && sell < 100 && direct < 100;
  const lastMem = lastOp(l, 'buyMem')?.price ?? null;
  const lastCol = lastOp(l, 'sellCol')?.price ?? null;

  return (
    <Panel title="Комиссии и справочные цены">
      <div className="grid grid-cols-2 gap-3" data-nav-scope>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="d-buyfee" label="Комиссия покупки MEM" value={f.buy} onChange={set('buy')} opts={FEE} suffix="%" error={buy >= 100 ? 'Меньше 100%' : null} hint="подставляется в новые покупки" />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="d-sellfee" label="Комиссия продажи CoL" value={f.sell} onChange={set('sell')} opts={FEE} suffix="%" error={sell >= 100 ? 'Меньше 100%' : null} hint="подставляется в новые продажи" />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="d-directfee" label="Комиссия прямой продажи MEM" value={f.direct} onChange={set('direct')} opts={FEE} suffix="%" error={direct >= 100 ? 'Меньше 100%' : null} hint="продажа MEM за адену" />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="d-refmem" label="Справочная цена 1 MEM" value={f.mem} onChange={set('mem')} opts={PRICE} suffix="аден" placeholder="не задана" />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="d-refcol" label="Справочная цена 1 CoL" value={f.col} onChange={set('col')} opts={PRICE} suffix="аден" placeholder="не задана" />
        </div>
      </div>
      <p className="mt-2 text-2xs leading-snug text-muted">Справочные цены нужны только для оценки капитала. Они не меняют балансы и реализованную прибыль.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={!changed || !valid} onClick={() => apply({ ...l, settings: next }, { toast: 'Настройки сохранены' })} data-testid="settings-save">
          Сохранить
        </button>
        {(lastMem != null || lastCol != null) && (
          <button type="button" className="btn" onClick={() => setF((p) => ({ ...p, mem: lastMem != null ? intField(lastMem) : p.mem, col: lastCol != null ? intField(lastCol) : p.col }))}>
            Цены последних сделок
          </button>
        )}
      </div>
    </Panel>
  );
}

function InitialPanel({ l }: { l: Ledger }) {
  const { apply } = useLedger();
  const i = l.initial;
  const [f, setF] = useState({ mem: intField(i.mem), col: decField(i.col), aden: intField(i.aden), cost: intField(i.memCost) });
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const next = { mem: parseField(f.mem) ?? 0, col: parseField(f.col) ?? 0, aden: parseField(f.aden) ?? 0, memCost: parseField(f.cost) || null };
  const changed = JSON.stringify(next) !== JSON.stringify(i);
  return (
    <Panel title="Начальный баланс учёта">
      <p className="mb-3 text-2xs leading-snug text-muted">Баланс на начало цикла №1. При изменении пересчитываются все циклы и статистика.</p>
      <div className="grid grid-cols-2 gap-3" data-nav-scope>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="i-mem" label="MEM" value={f.mem} onChange={set('mem')} opts={MEM_QTY} suffix="MEM" />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="i-col" label="CoL" value={f.col} onChange={set('col')} opts={COL_QTY} suffix="CoL" />
        </div>
        <div className="col-span-2">
          <NumField id="i-aden" label="Адена" value={f.aden} onChange={set('aden')} opts={ADEN} suffix="аден" />
        </div>
        <div className="col-span-2">
          <NumField id="i-cost" label="Средняя цена покупки MEM" value={f.cost} onChange={set('cost')} opts={PRICE} suffix="аден" placeholder="неизвестна" />
        </div>
      </div>
      <button
        type="button"
        className="btn btn-primary mt-3"
        disabled={!changed}
        onClick={() => apply({ ...l, initial: { ...next, memCost: next.mem > 0 ? next.memCost : null } }, { toast: 'Начальный баланс изменён', undo: true })}
        data-testid="initial-save"
      >
        Сохранить и пересчитать
      </button>
    </Panel>
  );
}

function FlowsPanel({ l }: { l: Ledger }) {
  const { view, apply } = useLedger();
  const [form, setForm] = useState<{ kind?: FlowKind; flow?: Flow } | null>(null);
  const close = useCallback(() => setForm(null), []);
  const no = useMemo(() => new Map(l.cycles.map((c, idx) => [c.id, idx + 1])), [l.cycles]);
  const flows = [...l.flows].sort((a, b) => b.ts - a.ts);
  const active = view!.active;

  return (
    <Panel title="Пополнения и выводы" bodyClass="">
      <div className="flex gap-2 p-3">
        <button type="button" className="btn h-9 flex-1" disabled={!active} onClick={() => setForm({ kind: 'deposit' })}>
          Пополнить
        </button>
        <button type="button" className="btn h-9 flex-1" disabled={!active} onClick={() => setForm({ kind: 'withdraw' })}>
          Вывести
        </button>
      </div>
      {!active && <p className="-mt-1 px-3 pb-2 text-2xs text-muted">Начните следующий цикл, чтобы записать пополнение или вывод.</p>}
      {flows.length ? (
        <ul className="divide-y divide-line border-t border-line" data-testid="flows-list">
          {flows.map((f) => (
            <li key={f.id} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="num text-2xs text-muted">
                  {fmtShort(f.ts)} · цикл №{no.get(f.cycleId)}
                </div>
                <div className="flex items-center gap-1.5 text-[13px]">
                  <AssetDot asset={f.asset} />
                  <span className={f.kind === 'deposit' ? 'text-info' : 'text-warn'}>{f.kind === 'deposit' ? 'Пополнение' : 'Вывод'}</span>
                  <span className="num ml-auto font-semibold">{amt(f.asset, f.kind === 'deposit' ? f.amount : -f.amount, { plus: true })}</span>
                </div>
              </div>
              <EditButton onClick={() => setForm({ flow: f })} />
              <DeleteButton onDelete={() => apply({ ...l, flows: l.flows.filter((x) => x.id !== f.id) }, { toast: 'Запись удалена', undo: true })} label={`Удалить запись от ${fmtDateTime(f.ts)}`} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-line px-3 py-4 text-center text-xs text-muted">Пополнений и выводов не было.</p>
      )}
      {form && <FlowForm cycleId={form.flow?.cycleId ?? active!.cycle.id} flow={form.flow} kind={form.kind} onClose={close} />}
    </Panel>
  );
}

function BackupPanel({ inputs, deals, onImported }: { inputs: Inputs; deals: Deal[]; onImported: (inputs: Inputs, deals: Deal[]) => void }) {
  const { ledger, replace, toast } = useLedger();
  const [last, setLast] = useState(readLastBackup);
  const [pending, setPending] = useState<Extract<ParsedBackup, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const closePending = useCallback(() => setPending(null), []);

  const exportJson = async () => {
    const now = Date.now();
    const json = JSON.stringify(buildBackup(ledger, inputs, deals, now, loadRoutes()), null, 2);
    const d = new Date(now);
    const p = (n: number) => String(n).padStart(2, '0');
    const name = `mem-trading-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
    const file = new File([json], name, { type: 'application/json' });
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let done = false;
    // На iPhone файл сохраняется через «Поделиться» → «Сохранить в Файлы»
    if (ios && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        done = true;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    if (!done) {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    try {
      localStorage.setItem(BACKUP_KEY, String(now));
    } catch {
      /* хранилище недоступно */
    }
    setLast(now);
    toast({ text: 'Резервная копия сохранена' });
  };

  const pick = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    const r = parseBackup(await file.text());
    if (fileRef.current) fileRef.current.value = '';
    if (!r.ok) setError(r.error);
    else setPending(r);
  };

  const confirmImport = () => {
    if (!pending) return;
    replace(pending.ledger);
    onImported(pending.inputs, pending.deals);
    // В копии прежней версии нет данных анализатора — текущие остаются
    if (pending.routes) saveRoutes(pending.routes);
    else if (pending.routes === null) remove(KEY_ROUTES);
    setPending(null);
    toast({ text: 'Данные восстановлены из резервной копии' });
  };

  return (
    <Panel title="Резервная копия">
      <p className="text-2xs leading-snug text-muted">
        Все данные — циклы, операции, пополнения и выводы, настройки, расчёты калькулятора, снимки цен анализатора маршрутов — хранятся только в этом браузере. Сохраняйте копию в JSON, чтобы перенести их на другое устройство или восстановить.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={exportJson} data-testid="export">
          <Icon name="download" size={14} />
          Экспорт JSON
        </button>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()} data-testid="import">
          <Icon name="upload" size={14} />
          Импорт JSON
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => pick(e.target.files?.[0])} data-testid="import-file" />
      </div>
      <div className="mt-2 text-2xs text-muted">{last ? `Последняя копия: ${fmtDateTime(last)}` : 'Копия ещё не сохранялась.'}</div>
      {error && (
        <div className="mt-2 rounded-md border border-down/50 bg-down/10 px-3 py-2 text-xs text-down" role="alert" data-testid="import-error">
          {error}
        </div>
      )}
      {pending && (
        <Modal
          title="Восстановить из копии?"
          onClose={closePending}
          footer={
            <>
              <button type="button" className="btn" onClick={closePending}>
                Отмена
              </button>
              <button type="button" className="btn border-warn bg-warn text-black hover:brightness-110" onClick={confirmImport} data-testid="import-confirm">
                Заменить текущие данные
              </button>
            </>
          }
        >
          <dl className="text-[13px]">
            <KV k="Копия создана" v={pending.exportedAt ? fmtDateTime(Date.parse(pending.exportedAt)) : '—'} />
            <KV k="Циклов" v={pending.ledger?.cycles.length ?? 0} />
            <KV k="Операций" v={pending.ledger?.ops.length ?? 0} />
            <KV k="Пополнений и выводов" v={pending.ledger?.flows.length ?? 0} />
            <KV k="Расчётов калькулятора" v={pending.deals.length} />
            <KV k="Снимков цен анализатора" v={pending.routes === undefined ? 'нет в копии' : pending.routes?.snapshots.length ?? 0} testId="import-snapshots" />
          </dl>
          {pending.dropped > 0 && <p className="mt-2 text-xs text-warn">Пропущено повреждённых записей: {pending.dropped}.</p>}
          <p className="mt-3 text-xs text-muted">Текущие данные будут заменены данными из копии. Если они нужны — сначала сделайте экспорт.</p>
        </Modal>
      )}
    </Panel>
  );
}

function ResetPanel() {
  const { apply } = useLedger();
  const [armed, setArmed] = useState(false);
  return (
    <Panel title="Сброс учёта">
      <p className="text-2xs leading-snug text-muted">Удаляет начальный баланс, все циклы, операции, пополнения и выводы. Калькулятор и его история не затрагиваются.</p>
      <button
        type="button"
        className={cx('btn mt-3', armed ? 'border-down bg-down text-white hover:brightness-110' : 'btn-danger')}
        onClick={() => (armed ? (apply(null, { toast: 'Учёт сброшен', undo: true }), setArmed(false)) : setArmed(true))}
        onBlur={() => setArmed(false)}
        data-testid="reset"
      >
        {armed ? 'Точно удалить весь учёт?' : 'Сбросить учёт циклов'}
      </button>
    </Panel>
  );
}

