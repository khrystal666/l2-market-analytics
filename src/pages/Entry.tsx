import { useEffect, useMemo, useRef, useState } from 'react';
import { obsKey, findDuplicateObservations } from '../storage/backup';
import { Icon } from '../components/icons';
import { ObservationEditor } from '../components/ObservationEditor';
import { Badge, Empty, Field, ItemIcon, PageHeader, Panel, Pct, PriceInput, Tabs, confirmDialog, cx } from '../components/ui';
import type { Item, Observation } from '../domain/types';
import { fmtPrice, parsePrice, parseQty } from '../lib/price';
import { DAY, fmtAge, fmtDateTime, fromDateTimeInputs, toDateInput, toTimeInput } from '../lib/time';
import { useLocalPref, useNow } from '../state/hooks';
import { useStore } from '../state/store';

type Mode = 'table' | 'quick' | 'history';

export function EntryPage() {
  const [mode, setMode] = useLocalPref<Mode>('entryMode', 'table');
  return (
    <>
      <PageHeader
        title="Внесение цен"
        subtitle="Цены — за 1 единицу. Сокращения: 15k, 1.5kk, 1kkk, 15к; партия: 45kk/10k = 4 500 за шт. Пустое поле ≠ 0."
        actions={
          <Tabs
            value={mode}
            onChange={setMode}
            options={[
              { value: 'table', label: 'Таблица' },
              { value: 'quick', label: 'Быстро' },
              { value: 'history', label: 'История' },
            ]}
          />
        }
      />
      {mode === 'table' && <BulkEntry />}
      {mode === 'quick' && <QuickEntry />}
      {mode === 'history' && <History />}
    </>
  );
}

// ───────────────────────── Общие функции ─────────────────────────

function useSortedActive(): Item[] {
  const items = useStore((s) => s.items);
  const cats = useStore((s) => s.categories);
  return useMemo(() => {
    const co = new Map(cats.map((c) => [c.id, c.order]));
    return items
      .filter((i) => i.active && !i.archived)
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (co.get(a.categoryId) ?? 99) - (co.get(b.categoryId) ?? 99) || a.sortOrder - b.sortOrder);
  }, [items, cats]);
}

/** Последнее наблюдение (с ценой продажи и скупки отдельно) до момента `before` для каждого товара. */
function usePrevious(before: number | null) {
  const obs = useStore((s) => s.observations);
  const demo = useStore((s) => s.settings.demoMode);
  return useMemo(() => {
    const m = new Map<string, { sell?: Observation; buy?: Observation }>();
    const lim = before ?? Infinity;
    for (const o of obs) {
      if ((!demo && o.demo) || o.ts >= lim) continue;
      const e = m.get(o.itemId) ?? {};
      if (o.sellMin != null && (!e.sell || o.ts > e.sell.ts)) e.sell = o;
      if (o.buyMax != null && (!e.buy || o.ts > e.buy.ts)) e.buy = o;
      m.set(o.itemId, e);
    }
    return m;
  }, [obs, demo, before]);
}

/** Проверка дублей (тот же товар и минута) с запросом подтверждения. */
async function resolveDuplicates(list: Omit<Observation, 'id' | 'createdAt'>[], existing: Observation[]): Promise<{ keep: typeof list; replace: string[] } | null> {
  const byKey = new Map(existing.map((o) => [obsKey(o), o]));
  const dups = list.filter((o) => byKey.has(obsKey(o)));
  if (!dups.length) return { keep: list, replace: [] };
  const replace = await confirmDialog({
    title: 'Найдены дубликаты',
    text: `Для ${dups.length} товар(ов) уже есть запись в эту же минуту. Заменить существующие записи новыми? «Отмена» — пропустить дубликаты и сохранить остальные.`,
    confirmLabel: 'Заменить',
  });
  if (replace) return { keep: list, replace: dups.map((d) => byKey.get(obsKey(d))!.id) };
  return { keep: list.filter((o) => !byKey.has(obsKey(o))), replace: [] };
}

// ───────────────────────── Таблица ─────────────────────────

interface RowDraft {
  sell: string;
  buy: string;
  sq: string;
  bq: string;
  com: string;
}
interface Draft {
  date: string;
  time: string;
  /** Время задано вручную (не обновлять автоматически). */
  manual: boolean;
  rows: Record<string, RowDraft>;
}
const EMPTY_ROW: RowDraft = { sell: '', buy: '', sq: '', bq: '', com: '' };
const COLS = ['sell', 'buy', 'sq', 'bq'] as const;

function loadDraft(tz: string): Draft {
  const now = Date.now();
  try {
    const raw = localStorage.getItem('l2ma.entryDraft');
    if (raw) {
      const d = JSON.parse(raw) as Draft;
      if (d && d.rows) return d.manual ? d : { ...d, date: toDateInput(now, tz), time: toTimeInput(now, tz) };
    }
  } catch {
    /* повреждённый черновик игнорируется */
  }
  return { date: toDateInput(now, tz), time: toTimeInput(now, tz), manual: false, rows: {} };
}

function BulkEntry() {
  const s = useStore((x) => x.settings);
  const tz = s.timezone;
  const existing = useStore((x) => x.observations);
  const addObservations = useStore((x) => x.addObservations);
  const remove = useStore((x) => x.remove);
  const toast = useStore((x) => x.toast);
  const allActive = useSortedActive();
  const [draft, setDraft] = useState<Draft>(() => loadDraft(tz));
  const [filter, setFilter] = useState('');
  const [onlyFav, setOnlyFav] = useLocalPref('entryOnlyFav', false);
  const [saving, setSaving] = useState(false);
  const [openCom, setOpenCom] = useState<string | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const now = useNow(30_000);

  // время «сейчас» обновляется само, пока пользователь не задал его вручную
  useEffect(() => {
    if (!draft.manual) setDraft((d) => ({ ...d, date: toDateInput(now, tz), time: toTimeInput(now, tz) }));
  }, [now, tz, draft.manual]);
  useEffect(() => {
    try {
      localStorage.setItem('l2ma.entryDraft', JSON.stringify(draft));
    } catch {
      /* нет хранилища */
    }
  }, [draft]);

  const ts = fromDateTimeInputs(draft.date, draft.time, tz);
  const prev = usePrevious(ts);
  const items = allActive.filter((i) => (!onlyFav || i.favorite) && (!filter || i.name.toLowerCase().includes(filter.toLowerCase())));

  const setCell = (id: string, k: keyof RowDraft, v: string) => setDraft((d) => ({ ...d, rows: { ...d.rows, [id]: { ...(d.rows[id] ?? EMPTY_ROW), [k]: v } } }));

  const rowsParsed = allActive.map((it) => {
    const r = draft.rows[it.id] ?? EMPTY_ROW;
    const p = { sell: parsePrice(r.sell), buy: parsePrice(r.buy), sq: parseQty(r.sq), bq: parseQty(r.bq) };
    const ok = Object.values(p).every((x) => x.ok);
    const v = (x: (typeof p)['sell']) => (x.ok ? x.value : null);
    const filled = v(p.sell) != null || v(p.buy) != null;
    const onlyQty = !filled && (v(p.sq) != null || v(p.bq) != null);
    return { it, r, p, ok, filled, onlyQty, sell: v(p.sell), buy: v(p.buy), sq: v(p.sq), bq: v(p.bq) };
  });
  const filledRows = rowsParsed.filter((x) => x.filled && x.ok);
  const errRows = rowsParsed.filter((x) => !x.ok || x.onlyQty);

  const save = async () => {
    if (ts == null) return toast('Неверная дата или время', 'err');
    if (errRows.length) return toast(`Исправьте ошибки в ${errRows.length} строк(ах): ${errRows.map((x) => x.it.name).slice(0, 3).join(', ')}`, 'err');
    if (!filledRows.length) return toast('Нет заполненных цен', 'info');
    if (ts > Date.now() + 10 * 60_000 && !(await confirmDialog({ title: 'Время в будущем', text: 'Указанное время наблюдения позже текущего. Сохранить всё равно?' }))) return;
    setSaving(true);
    try {
      const list = filledRows.map((x) => ({
        itemId: x.it.id,
        ts,
        sellMin: x.sell,
        buyMax: x.buy,
        sellQty: x.sq,
        buyQty: x.bq,
        comment: x.r.com || undefined,
      }));
      const res = await resolveDuplicates(list, existing.filter((o) => !o.demo));
      if (!res) return;
      if (res.replace.length) await remove('observations', res.replace);
      await addObservations(res.keep);
      const saved = new Set(filledRows.map((x) => x.it.id));
      setDraft((d) => {
        const rows = { ...d.rows };
        for (const id of saved) delete rows[id];
        const n = Date.now();
        return { date: toDateInput(n, tz), time: toTimeInput(n, tz), manual: false, rows };
      });
      toast(`Сохранено наблюдений: ${res.keep.length}`);
    } finally {
      setSaving(false);
    }
  };

  // Навигация клавиатурой: Enter — вниз (или вправо), Shift+Enter — вверх, Ctrl/Cmd+Enter — сохранить.
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    const focus = (rr: number, cc: number) => {
      const root = el.closest('[data-nav]') ?? tableRef.current;
      const t = root?.querySelector<HTMLInputElement>(`input[data-r="${rr}"][data-c="${cc}"]`);
      if (t) {
        t.focus();
        t.select();
        return true;
      }
      return false;
    };
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) focus(r - 1, c);
      else if (s.enterMoves === 'right') {
        if (!focus(r, c + 1)) focus(r + 1, 0);
      } else if (!focus(r + 1, c)) focus(0, c + 1 <= 3 ? c + 1 : 0);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focus(r + 1, c);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focus(r - 1, c);
    }
  };

  if (!allActive.length)
    return (
      <Panel>
        <Empty title="Нет отслеживаемых товаров" icon="items">
          Включите нужные товары в разделе «Товары» (переключатель «Отслеживать»). Все товары стартового каталога выключены, чтобы вы активировали только то, что есть на текущей стадии сервера.
        </Empty>
      </Panel>
    );

  const deltaOf = (x: (typeof rowsParsed)[number]) => {
    const pv = prev.get(x.it.id)?.sell?.sellMin;
    return x.sell != null && pv ? ((x.sell - pv) / pv) * 100 : null;
  };

  return (
    <div ref={tableRef} className="space-y-3">
      <div className="panel z-20 flex flex-wrap items-end gap-2 p-2.5 md:sticky md:top-0">
        <Field label={`Дата (${tz})`} className="w-36">
          <input type="date" className="inp" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value, manual: true })} />
        </Field>
        <Field label="Время" className="w-28">
          <input type="time" className="inp" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value, manual: true })} />
        </Field>
        <button className="btn" onClick={() => setDraft({ ...draft, date: toDateInput(Date.now(), tz), time: toTimeInput(Date.now(), tz), manual: false })} title="Подставить текущее время">
          <Icon name="clock" /> Сейчас
        </button>
        <Field label="Фильтр" className="min-w-[120px] flex-1">
          <input className="inp" placeholder="Поиск товара…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </Field>
        <button className={cx('btn', onlyFav && 'border-warn text-warn')} onClick={() => setOnlyFav(!onlyFav)} title="Показывать только избранные">
          <Icon name="star" /> Избранные
        </button>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          {errRows.length > 0 && <Badge tone="down">ошибок: {errRows.length}</Badge>}
          <button
            className="btn"
            disabled={!Object.keys(draft.rows).length}
            onClick={async () => (await confirmDialog({ title: 'Очистить таблицу?', text: 'Все введённые, но не сохранённые значения будут удалены.', danger: true, confirmLabel: 'Очистить' })) && setDraft({ ...draft, rows: {} })}
          >
            Очистить
          </button>
          <button className="btn btn-primary" disabled={saving || !filledRows.length} onClick={save} title="Ctrl/⌘ + Enter">
            <Icon name="check" /> Сохранить {filledRows.length ? `(${filledRows.length})` : ''}
          </button>
        </div>
      </div>

      {/* Десктоп: компактная таблица */}
      <div data-nav className="panel hidden overflow-x-auto md:block">
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-6" />
              <th>Товар</th>
              <th className="w-32">Мин. продажа</th>
              <th className="w-32">Макс. скупка</th>
              <th className="w-24">Кол-во (прод.)</th>
              <th className="w-24">Кол-во (скуп.)</th>
              <th className="text-right">Предыдущая</th>
              <th className="text-right">Δ%</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {items.map((it, ri) => {
              const x = rowsParsed.find((y) => y.it.id === it.id)!;
              const pv = prev.get(it.id);
              const d = deltaOf(x);
              return (
                <tr key={it.id} className={cx(x.filled && x.ok && 'bg-accent/[0.04]')}>
                  <td className="text-center">{it.favorite && <Icon name="star" size={12} className="text-warn" />}</td>
                  <td className="max-w-[260px] truncate">
                    <span className="inline-flex items-center gap-1.5">
                      <ItemIcon icon={it.icon} size={16} />
                      <span className="truncate font-medium">{it.name}</span>
                    </span>
                  </td>
                  {COLS.map((k, ci) => (
                    <td key={k} className="py-1">
                      <PriceInput value={x.r[k]} onChange={(v) => setCell(it.id, k, v)} onKeyDown={onKey} keyboard={s.entryKeyboard} className="h-7" data-r={ri} data-c={ci} placeholder={k === 'sell' || k === 'buy' ? '—' : ''} />
                    </td>
                  ))}
                  <td className="text-right">
                    {pv?.sell ? (
                      <span title={fmtDateTime(pv.sell.ts, tz)}>
                        <span className="num">{fmtPrice(pv.sell.sellMin)}</span>
                        <span className={cx('ml-1 text-2xs', Date.now() - pv.sell.ts > s.staleHours * 3_600_000 ? 'text-warn' : 'text-muted')}>{fmtAge(Date.now() - pv.sell.ts)}</span>
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className={cx('text-right', d != null && Math.abs(d) > 40 && 'font-semibold')} title={d != null && Math.abs(d) > 40 ? 'Сильное отклонение — проверьте, нет ли опечатки' : undefined}>
                    <Pct v={d} />
                    {d != null && Math.abs(d) > 40 && <Icon name="alert" size={12} className="ml-1 inline text-warn" />}
                  </td>
                  <td className="relative">
                    <button className={cx('btn btn-ghost btn-sm', x.r.com && 'text-accent')} tabIndex={-1} title={x.r.com || 'Комментарий'} onClick={() => setOpenCom(openCom === it.id ? null : it.id)}>
                      💬
                    </button>
                    {openCom === it.id && (
                      <div className="absolute right-0 top-full z-30 mt-1 w-64 rounded-md border border-line bg-panel p-2 shadow-xl">
                        <input autoFocus className="inp" placeholder="Комментарий" value={x.r.com} onChange={(e) => setCell(it.id, 'com', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setOpenCom(null)} />
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Мобильная версия (iPhone): карточки с крупными полями */}
      <div data-nav className="space-y-2 md:hidden">
        {items.map((it, ri) => {
          const x = rowsParsed.find((y) => y.it.id === it.id)!;
          const pv = prev.get(it.id);
          const d = deltaOf(x);
          return (
            <div key={it.id} className={cx('panel p-2.5', x.filled && x.ok && 'border-accent/50')}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 font-medium">
                  {it.favorite && <Icon name="star" size={12} className="text-warn" />}
                  <ItemIcon icon={it.icon} size={16} />
                  <span className="truncate">{it.name}</span>
                </span>
                <span className="shrink-0 text-right text-2xs text-muted">
                  {pv?.sell ? (
                    <>
                      пред. <span className="num text-fg">{fmtPrice(pv.sell.sellMin)}</span> · {fmtAge(Date.now() - pv.sell.ts)}
                    </>
                  ) : (
                    'нет данных'
                  )}{' '}
                  {d != null && <Pct v={d} />}
                </span>
              </div>
              <div className="grid grid-cols-[1fr_1fr_0.7fr_0.7fr] gap-1.5">
                {COLS.map((k, ci) => (
                  <label key={k} className="block min-w-0">
                    <span className="block truncate text-2xs text-muted">{['Продажа', 'Скупка', 'Кол. пр.', 'Кол. ск.'][ci]}</span>
                    <PriceInput value={x.r[k]} onChange={(v) => setCell(it.id, k, v)} onKeyDown={onKey} keyboard={s.entryKeyboard} className="h-10 px-2" data-r={ri} data-c={ci} />
                  </label>
                ))}
              </div>
            </div>
          );
        })}
        <div className="safe-bottom sticky bottom-0 -mx-3 bg-bg/95 px-3 py-2 backdrop-blur">
          <button className="btn btn-primary h-11 w-full text-base" disabled={saving || !filledRows.length} onClick={save}>
            Сохранить {filledRows.length ? `(${filledRows.length})` : ''} {errRows.length > 0 && `· ошибок: ${errRows.length}`}
          </button>
        </div>
      </div>
      <div className="text-2xs text-muted">
        Enter — {s.enterMoves === 'down' ? 'следующая строка' : 'следующее поле'}, Shift+Enter — вверх, ↑/↓ — по строкам, Tab — по полям, Ctrl/⌘+Enter — сохранить. Черновик сохраняется автоматически. Строки без цен не сохраняются.
      </div>
    </div>
  );
}

// ───────────────────────── Быстрое добавление ─────────────────────────

function QuickEntry() {
  const s = useStore((x) => x.settings);
  const tz = s.timezone;
  const allItems = useStore((x) => x.items);
  const existing = useStore((x) => x.observations);
  const addObservations = useStore((x) => x.addObservations);
  const remove = useStore((x) => x.remove);
  const toast = useStore((x) => x.toast);
  const active = useSortedActive();
  const [q, setQ] = useState('');
  const [itemId, setItemId] = useState<string>('');
  const [date, setDate] = useState(() => toDateInput(Date.now(), tz));
  const [time, setTime] = useState(() => toTimeInput(Date.now(), tz));
  const [f, setF] = useState({ sell: '', buy: '', avg: '', sq: '', bq: '', off: '', com: '' });
  const sellRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const prev = usePrevious(null);
  const pool = q ? allItems.filter((i) => !i.archived && i.name.toLowerCase().includes(q.toLowerCase())) : active;
  const item = allItems.find((i) => i.id === itemId);

  const p = { sell: parsePrice(f.sell), buy: parsePrice(f.buy), avg: parsePrice(f.avg), sq: parseQty(f.sq), bq: parseQty(f.bq), off: parseQty(f.off) };
  const v = (x: (typeof p)['sell']) => (x.ok ? x.value : null);
  const ok = Object.values(p).every((x) => x.ok);
  const ts = fromDateTimeInputs(date, time, tz);
  const canSave = !!item && ok && ts != null && (v(p.sell) != null || v(p.buy) != null);

  const save = async () => {
    if (!canSave) return;
    const list = [{ itemId: item!.id, ts: ts!, sellMin: v(p.sell), buyMax: v(p.buy), sellAvg: v(p.avg), sellQty: v(p.sq), buyQty: v(p.bq), offers: v(p.off), comment: f.com || undefined }];
    const res = await resolveDuplicates(list, existing.filter((o) => !o.demo));
    if (!res || !res.keep.length) return;
    if (res.replace.length) await remove('observations', res.replace);
    await addObservations(res.keep);
    toast(`${item!.name}: сохранено`);
    setF({ sell: '', buy: '', avg: '', sq: '', bq: '', off: '', com: '' });
    setItemId('');
    setQ('');
    setDate(toDateInput(Date.now(), tz));
    setTime(toTimeInput(Date.now(), tz));
    setTimeout(() => searchRef.current?.focus(), 20);
  };
  const enterNext = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) return save();
    const inputs = [...(e.currentTarget.form?.querySelectorAll<HTMLInputElement>('input[data-q]') ?? [])];
    const i = inputs.indexOf(e.currentTarget);
    if (i >= 0 && i < inputs.length - 1) inputs[i + 1].focus();
    else save();
  };
  const pv = item ? prev.get(item.id) : undefined;

  return (
    <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
      <Panel title="1. Товар" bodyClass="p-2">
        <input
          ref={searchRef}
          autoFocus
          className="inp mb-2"
          placeholder="Поиск (Enter — выбрать первый)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && pool[0]) {
              setItemId(pool[0].id);
              setTimeout(() => sellRef.current?.focus(), 20);
            }
          }}
        />
        <div className="max-h-[50vh] overflow-y-auto">
          {pool.slice(0, 80).map((i) => (
            <button
              key={i.id}
              onClick={() => {
                setItemId(i.id);
                setTimeout(() => sellRef.current?.focus(), 20);
              }}
              className={cx('flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-panel2', itemId === i.id && 'bg-accent/10 text-accent')}
            >
              {i.favorite && <Icon name="star" size={12} className="text-warn" />}
              <ItemIcon icon={i.icon} size={16} />
              <span className="truncate">{i.name}</span>
              {!i.active && <span className="ml-auto text-2xs text-muted">не отслеж.</span>}
            </button>
          ))}
          {!pool.length && <div className="p-3 text-xs text-muted">Ничего не найдено</div>}
        </div>
      </Panel>
      <Panel title={item ? `2. ${item.name}` : '2. Цены'} subtitle={pv?.sell ? `Предыдущая цена продажи: ${fmtPrice(pv.sell.sellMin)} (${fmtAge(Date.now() - pv.sell.ts)} назад)` : undefined}>
        <form onSubmit={(e) => (e.preventDefault(), save())} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label={`Дата (${tz})`}>
            <input type="date" className="inp" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Время">
            <input type="time" className="inp" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <div className="col-span-2 hidden sm:block" />
          <Field label="Мин. цена продажи *">
            <PriceInput inputRef={sellRef} value={f.sell} onChange={(x) => setF({ ...f, sell: x })} keyboard={s.entryKeyboard} onKeyDown={enterNext} data-q />
          </Field>
          <Field label="Макс. цена скупки *">
            <PriceInput value={f.buy} onChange={(x) => setF({ ...f, buy: x })} keyboard={s.entryKeyboard} onKeyDown={enterNext} data-q />
          </Field>
          <Field label="Кол-во по мин. цене">
            <PriceInput value={f.sq} onChange={(x) => setF({ ...f, sq: x })} keyboard={s.entryKeyboard} onKeyDown={enterNext} data-q />
          </Field>
          <Field label="Кол-во в скупке">
            <PriceInput value={f.bq} onChange={(x) => setF({ ...f, bq: x })} keyboard={s.entryKeyboard} onKeyDown={enterNext} data-q />
          </Field>
          <Field label="Средняя цена продажи">
            <PriceInput value={f.avg} onChange={(x) => setF({ ...f, avg: x })} keyboard={s.entryKeyboard} onKeyDown={enterNext} data-q />
          </Field>
          <Field label="Кол-во предложений">
            <PriceInput value={f.off} onChange={(x) => setF({ ...f, off: x })} keyboard={s.entryKeyboard} onKeyDown={enterNext} data-q />
          </Field>
          <Field label="Комментарий" className="col-span-2">
            <input className="inp" value={f.com} onChange={(e) => setF({ ...f, com: e.target.value })} onKeyDown={enterNext} data-q />
          </Field>
          <div className="col-span-2 flex items-center justify-between gap-2 sm:col-span-4">
            <span className="text-2xs text-muted">* хотя бы одна цена. Enter — следующее поле, на последнем — сохранить.</span>
            <button type="submit" className="btn btn-primary" disabled={!canSave}>
              <Icon name="check" /> Сохранить
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
}

// ───────────────────────── История ─────────────────────────

function History() {
  const s = useStore((x) => x.settings);
  const tz = s.timezone;
  const obs = useStore((x) => x.observations);
  const items = useStore((x) => x.items);
  const remove = useStore((x) => x.remove);
  const toast = useStore((x) => x.toast);
  const [itemF, setItemF] = useState('');
  const [days, setDays] = useState(7);
  const [edit, setEdit] = useState<Observation | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(200);
  const names = useMemo(() => new Map(items.map((i) => [i.id, i.name])), [items]);
  const since = days ? Date.now() - days * DAY : 0;
  const list = useMemo(
    () => obs.filter((o) => (s.demoMode || !o.demo) && (!itemF || o.itemId === itemF) && o.ts >= since).sort((a, b) => b.ts - a.ts),
    [obs, itemF, since, s.demoMode],
  );
  const dups = useMemo(() => findDuplicateObservations(obs.filter((o) => !o.demo)), [obs]);

  const delSel = async () => {
    if (await confirmDialog({ title: `Удалить ${sel.size} записей?`, text: 'Удаление необратимо. Рекомендуется сначала сделать резервную копию.', danger: true, confirmLabel: 'Удалить' })) {
      await remove('observations', [...sel]);
      setSel(new Set());
      toast('Удалено');
    }
  };
  const delDups = async () => {
    if (await confirmDialog({ title: `Удалить ${dups.length} дубликатов?`, text: 'Будут удалены более поздние записи для того же товара в ту же минуту. Первая запись сохранится.', danger: true, confirmLabel: 'Удалить' })) {
      await remove('observations', dups.map((d) => d.id));
      toast('Дубликаты удалены');
    }
  };

  return (
    <Panel
      title={`Записи (${list.length})`}
      actions={
        <>
          <select className="inp h-7 w-48" value={itemF} onChange={(e) => setItemF(e.target.value)}>
            <option value="">Все товары</option>
            {items
              .filter((i) => obs.some((o) => o.itemId === i.id))
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
          </select>
          <Tabs size="sm" value={String(days)} onChange={(v) => setDays(Number(v))} options={[{ value: '1', label: '24ч' }, { value: '7', label: '7д' }, { value: '30', label: '30д' }, { value: '0', label: 'Всё' }]} />
          {dups.length > 0 && (
            <button className="btn btn-sm text-warn" onClick={delDups}>
              Дубликаты: {dups.length}
            </button>
          )}
          <button className="btn btn-danger btn-sm" disabled={!sel.size} onClick={delSel}>
            <Icon name="trash" size={14} /> {sel.size || ''}
          </button>
        </>
      }
      bodyClass="p-0"
    >
      {!list.length ? (
        <Empty title="Записей нет">Внесите цены в режиме «Таблица» или «Быстро».</Empty>
      ) : (
        <div className="max-h-[70vh] overflow-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th className="w-8">
                  <input type="checkbox" checked={sel.size > 0 && sel.size === Math.min(list.length, limit)} onChange={(e) => setSel(e.target.checked ? new Set(list.slice(0, limit).map((o) => o.id)) : new Set())} />
                </th>
                <th>Время</th>
                <th>Товар</th>
                <th className="text-right">Мин. продажа</th>
                <th className="text-right">Макс. скупка</th>
                <th className="text-right">Кол-во прод.</th>
                <th className="text-right">Кол-во скуп.</th>
                <th>Комментарий</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.slice(0, limit).map((o) => (
                <tr key={o.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={sel.has(o.id)}
                      onChange={(e) => {
                        const n = new Set(sel);
                        if (e.target.checked) n.add(o.id);
                        else n.delete(o.id);
                        setSel(n);
                      }}
                    />
                  </td>
                  <td className="num">{fmtDateTime(o.ts, tz)}</td>
                  <td className="max-w-[240px] truncate">
                    {names.get(o.itemId) ?? '?'} {o.demo && <Badge tone="warn">demo</Badge>} {o.source === 'screenshot' && <Badge tone="info">скрин</Badge>}
                  </td>
                  <td className="num text-right">{fmtPrice(o.sellMin)}</td>
                  <td className="num text-right">{fmtPrice(o.buyMax)}</td>
                  <td className="num text-right text-muted">{o.sellQty ?? '—'}</td>
                  <td className="num text-right text-muted">{o.buyQty ?? '—'}</td>
                  <td className="max-w-[200px] truncate text-muted">{o.comment}</td>
                  <td>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEdit(o)} title="Редактировать">
                      <Icon name="edit" size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length > limit && (
            <div className="p-2 text-center">
              <button className="btn btn-sm" onClick={() => setLimit(limit + 500)}>
                Показать ещё ({list.length - limit})
              </button>
            </div>
          )}
        </div>
      )}
      <ObservationEditor obs={edit} onClose={() => setEdit(null)} />
    </Panel>
  );
}
