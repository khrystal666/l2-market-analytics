import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '../components/icons';
import { Badge, Field, Modal, PageHeader, Panel, PriceInput, Tabs, Toggle, confirmDialog } from '../components/ui';
import { TIME_ZONES, type AppData, type Settings, type TimeZoneId } from '../domain/types';
import { fmtCompact, parsePrice, priceToInput } from '../lib/price';
import { fmtDateTime } from '../lib/time';
import { downloadText, fileStamp, importObservationsCsv, makeBackup, observationsToCsv, tradesToCsv, validateBackup, type ValidationReport } from '../storage/backup';
import { storageEstimate } from '../storage/indexedDb';
import { useStore } from '../state/store';

function Num({ value, onChange, step = 1, min, max }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => setTxt(String(value)), [value]);
  return (
    <input
      className="inp num"
      type="number"
      step={step}
      min={min}
      max={max}
      value={txt}
      onChange={(e) => setTxt(e.target.value)}
      onBlur={() => {
        let n = Number(txt);
        if (!Number.isFinite(n)) n = value;
        if (min != null) n = Math.max(min, n);
        if (max != null) n = Math.min(max, n);
        setTxt(String(n));
        if (n !== value) onChange(n);
      }}
    />
  );
}

export function SettingsPage() {
  const s = useStore((x) => x.settings);
  const update = useStore((x) => x.updateSettings);
  const th = (p: Partial<Settings['thresholds']>) => update({ thresholds: { ...s.thresholds, ...p } });
  const [cap, setCap] = useState(priceToInput(s.capital || null));

  return (
    <>
      <PageHeader title="Настройки" subtitle="Все пороги и параметры анализа настраиваются. Изменения применяются сразу." />
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Общие">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Часовой пояс (отображение и группировка по часам)" className="col-span-2" hint="Время хранится в UTC; переход на летнее/зимнее время учитывается автоматически.">
              <select className="inp" value={s.timezone} onChange={(e) => update({ timezone: e.target.value as TimeZoneId })}>
                {TIME_ZONES.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Тема">
              <Tabs value={s.theme} onChange={(v) => update({ theme: v })} options={[{ value: 'dark', label: 'Тёмная' }, { value: 'light', label: 'Светлая' }]} />
            </Field>
            <Field label="Торговая комиссия при продаже, %">
              <Num value={s.salesFeePct} step={0.1} min={0} max={50} onChange={(v) => update({ salesFeePct: v })} />
            </Field>
            <Field label="Торговый капитал (адена)" hint={s.capital ? fmtCompact(s.capital) : 'используется в расчёте объёма и прибыли за цикл'}>
              <PriceInput
                value={cap}
                onChange={setCap}
                onBlur={() => {
                  const r = parsePrice(cap);
                  if (r.ok) update({ capital: r.value ?? 0 });
                }}
              />
            </Field>
            <Field label="Клавиатура ввода цен" hint="«Текстовая» позволяет вводить k/kk на iPhone">
              <Tabs value={s.entryKeyboard} onChange={(v) => update({ entryKeyboard: v })} options={[{ value: 'text', label: 'Текстовая' }, { value: 'decimal', label: 'Цифровая' }]} />
            </Field>
            <Field label="Enter в таблице внесения">
              <Tabs value={s.enterMoves} onChange={(v) => update({ enterMoves: v })} options={[{ value: 'down', label: 'Вниз' }, { value: 'right', label: 'Вправо' }]} />
            </Field>
          </div>
        </Panel>

        <Panel title="Статистика и период анализа">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Устаревание данных, ч" hint="Старше — не считается текущей ценой">
              <Num value={s.staleHours} step={0.5} min={0.25} max={72} onChange={(v) => update({ staleHours: v })} />
            </Field>
            <Field label="Мин. наблюдений">
              <Num value={s.minObservations} min={1} onChange={(v) => update({ minObservations: v })} />
            </Field>
            <Field label="Мин. дней">
              <Num value={s.minDays} min={1} onChange={(v) => update({ minDays: v })} />
            </Field>
            <Field label="Мин. полных циклов">
              <Num value={s.minCycles} min={1} onChange={(v) => update({ minCycles: v })} />
            </Field>
            <Field label="Макс. длина окна, ч">
              <Num value={s.maxWindowHours} min={1} max={4} onChange={(v) => update({ maxWindowHours: v })} />
            </Field>
            <Field label="Мин. объём, шт." hint="0 — не учитывать">
              <Num value={s.minVolume} min={0} onChange={(v) => update({ minVolume: v })} />
            </Field>
            <Field label="Период анализа" className="col-span-2">
              <Tabs value={s.analysisScope} onChange={(v) => update({ analysisScope: v })} options={[{ value: 'stage', label: 'Текущая стадия' }, { value: 'days', label: 'Последние N дней' }, { value: 'all', label: 'Все данные' }]} />
            </Field>
            {s.analysisScope === 'days' && (
              <Field label="N дней">
                <Num value={s.analysisDays} min={1} onChange={(v) => update({ analysisDays: v })} />
              </Field>
            )}
            <div className="col-span-full">
              <Toggle checked={s.allowMixStages} onChange={(v) => update({ allowMixStages: v })} label="Разрешить смешивать данные разных стадий сервера" />
            </div>
          </div>
        </Panel>

        <Panel title="Пороги торговых сигналов">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="STRONG BUY: ниже типичной покупки на, %">
              <Num value={s.thresholds.strongBuyPct} step={0.5} min={0} onChange={(v) => th({ strongBuyPct: v })} />
            </Field>
            <Field label="BUY: допуск над типичной ценой, %">
              <Num value={s.thresholds.buyTolerancePct} step={0.5} min={0} onChange={(v) => th({ buyTolerancePct: v })} />
            </Field>
            <Field label="Мин. чистая наценка для BUY, %">
              <Num value={s.thresholds.minMarkupPct} step={0.5} min={0} onChange={(v) => th({ minMarkupPct: v })} />
            </Field>
            <Field label="SELL: допуск до цели, %">
              <Num value={s.thresholds.sellTolerancePct} step={0.5} min={0} onChange={(v) => th({ sellTolerancePct: v })} />
            </Field>
            <Field label="STRONG SELL: выше цели на, %">
              <Num value={s.thresholds.strongSellPct} step={0.5} min={0} onChange={(v) => th({ strongSellPct: v })} />
            </Field>
          </div>
        </Panel>

        <Panel title="Прайм-тайм и гипотеза" subtitle="Справочно: не влияют на рекомендации">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="EU с (Рим)">
              <Num value={s.primeTimes.eu[0]} min={0} max={23} onChange={(v) => update({ primeTimes: { ...s.primeTimes, eu: [v, s.primeTimes.eu[1]] } })} />
            </Field>
            <Field label="EU до">
              <Num value={s.primeTimes.eu[1]} min={0} max={24} onChange={(v) => update({ primeTimes: { ...s.primeTimes, eu: [s.primeTimes.eu[0], v] } })} />
            </Field>
            <Field label="BR с (Сан-Паулу)">
              <Num value={s.primeTimes.br[0]} min={0} max={23} onChange={(v) => update({ primeTimes: { ...s.primeTimes, br: [v, s.primeTimes.br[1]] } })} />
            </Field>
            <Field label="BR до">
              <Num value={s.primeTimes.br[1]} min={0} max={24} onChange={(v) => update({ primeTimes: { ...s.primeTimes, br: [s.primeTimes.br[0], v] } })} />
            </Field>
            <Field label="Гипотеза: покупка, час">
              <Num value={s.hypothesis.buyHour} min={0} max={23} onChange={(v) => update({ hypothesis: { ...s.hypothesis, buyHour: v } })} />
            </Field>
            <Field label="Продажа с, час">
              <Num value={s.hypothesis.sellFrom} min={0} max={23} onChange={(v) => update({ hypothesis: { ...s.hypothesis, sellFrom: v } })} />
            </Field>
            <Field label="Продажа по, час">
              <Num value={s.hypothesis.sellTo} min={0} max={23} onChange={(v) => update({ hypothesis: { ...s.hypothesis, sellTo: v } })} />
            </Field>
          </div>
        </Panel>

        <DataPanel />
        <InboxPanel />
        <DemoPanel />
      </div>
    </>
  );
}

function DataPanel() {
  const st = useStore();
  const tz = st.settings.timezone;
  const [est, setEst] = useState<Awaited<ReturnType<typeof storageEstimate>>>(null);
  const [report, setReport] = useState<ValidationReport | null>(null);
  useEffect(() => {
    storageEstimate().then(setEst);
  }, [st.observations.length]);

  const data: AppData = { categories: st.categories, items: st.items, observations: st.observations, trades: st.trades, listings: st.listings, events: st.events, settings: st.settings };
  const real = st.observations.filter((o) => !o.demo).length;

  const exportJson = async () => {
    downloadText(`l2-market-backup-${fileStamp()}.json`, JSON.stringify(makeBackup(data)));
    await st.updateSettings({ lastBackupAt: Date.now() });
    st.toast('Резервная копия сохранена');
  };
  const pickFile = (accept: string, cb: (text: string) => void) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.onchange = () => {
      const f = inp.files?.[0];
      if (!f) return;
      f.text().then(cb, (e) => st.toast('Не удалось прочитать файл: ' + e, 'err'));
    };
    inp.click();
  };
  const importJson = () =>
    pickFile('.json,application/json', (text) => {
      try {
        setReport(validateBackup(JSON.parse(text)));
      } catch {
        setReport({ ok: false, errors: ['Файл не является корректным JSON'], warnings: [] });
      }
    });
  const importCsv = () =>
    pickFile('.csv,text/csv', async (text) => {
      const r = importObservationsCsv(text, st.items, st.observations, tz);
      const msg: ReactNode = (
        <div className="space-y-1">
          <div>
            Новых наблюдений: <b>{r.observations.length}</b>. Дубликатов пропущено: {r.duplicates}.
          </div>
          {r.unknownItems.length > 0 && <div className="text-warn">Неизвестные товары (пропущены): {r.unknownItems.slice(0, 10).join(', ')}</div>}
          {r.errors.length > 0 && (
            <div className="max-h-32 overflow-y-auto text-down">
              {r.errors.slice(0, 20).map((e, i) => (
                <div key={i}>{e}</div>
              ))}
            </div>
          )}
          <div className="text-muted">Время без UTC-метки трактуется в поясе {tz}.</div>
        </div>
      );
      if (!r.observations.length) {
        await confirmDialog({ title: 'Импорт CSV', text: msg, confirmLabel: 'OK' });
        return;
      }
      if (await confirmDialog({ title: 'Импорт CSV', text: msg, confirmLabel: `Импортировать ${r.observations.length}` })) {
        await st.upsert('observations', r.observations);
        st.toast(`Импортировано: ${r.observations.length}`);
      }
    });

  const applyImport = async (mode: 'replace' | 'merge') => {
    if (!report?.data) return;
    if (mode === 'replace') {
      const ok = await confirmDialog({
        title: 'Заменить все данные?',
        text: `Текущие данные (${st.observations.length} наблюдений, ${st.trades.length} сделок) будут ПОЛНОСТЬЮ заменены данными из файла. Рекомендуется сначала экспортировать текущую копию.`,
        danger: true,
        confirmLabel: 'Заменить',
      });
      if (!ok) return;
      await st.replaceAll(report.data);
      st.toast('Данные восстановлены из резервной копии');
    } else {
      const { added } = await st.mergeData(report.data);
      st.toast(`Добавлено записей: ${added}`);
    }
    setReport(null);
  };

  return (
    <Panel title="Данные и резервное копирование" className="xl:col-span-2">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>
          Наблюдений: <b className="text-fg">{real}</b>, сделок: <b className="text-fg">{st.trades.filter((t) => !t.demo).length}</b>, товаров: <b className="text-fg">{st.items.length}</b>
        </span>
        <span>· Последняя копия: {st.settings.lastBackupAt ? fmtDateTime(st.settings.lastBackupAt, tz, true) : <span className="text-warn">никогда</span>}</span>
        {est && (
          <span>
            · Хранилище: {(est.usage / 1024 / 1024).toFixed(1)} МБ{' '}
            {est.persisted ? <Badge tone="up">защищено от авто-очистки</Badge> : <Badge tone="warn">может быть очищено браузером</Badge>}
          </span>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="space-y-2">
          <div className="lbl">Полная резервная копия (JSON)</div>
          <button className="btn btn-primary w-full" onClick={exportJson}>
            <Icon name="download" /> Экспорт всех данных
          </button>
          <button className="btn w-full" onClick={importJson}>
            <Icon name="upload" /> Восстановить из JSON…
          </button>
        </div>
        <div className="space-y-2">
          <div className="lbl">Наблюдения (CSV)</div>
          <button className="btn w-full" onClick={() => downloadText(`l2-observations-${fileStamp()}.csv`, observationsToCsv(st.observations.filter((o) => !o.demo), st.items, tz), 'text/csv')}>
            <Icon name="download" /> Экспорт наблюдений
          </button>
          <button className="btn w-full" onClick={importCsv}>
            <Icon name="upload" /> Импорт наблюдений…
          </button>
          <div className="text-2xs text-muted">Колонки: item, datetime_utc или local_date+local_time, sell_min, buy_max, sell_qty, buy_qty, offers, comment.</div>
        </div>
        <div className="space-y-2">
          <div className="lbl">Журнал и сброс</div>
          <button className="btn w-full" onClick={() => downloadText(`l2-trades-${fileStamp()}.csv`, tradesToCsv(st.trades.filter((t) => !t.demo), st.items, tz), 'text/csv')}>
            <Icon name="download" /> Экспорт журнала сделок
          </button>
          <button
            className="btn btn-danger w-full"
            onClick={async () => {
              const ok = await confirmDialog({ title: 'Удалить ВСЕ данные?', text: 'Будут удалены все товары, наблюдения, сделки, события и настройки. Отменить это нельзя. Сначала сделайте экспорт.', danger: true, confirmLabel: 'Удалить всё' });
              if (ok && (await confirmDialog({ title: 'Точно?', text: 'Последнее подтверждение: все данные будут стёрты.', danger: true, confirmLabel: 'Да, стереть' }))) {
                await st.resetAll();
                st.toast('Данные удалены');
              }
            }}
          >
            <Icon name="trash" /> Сбросить приложение
          </button>
        </div>
      </div>
      {report && (
        <Modal
          open
          onClose={() => setReport(null)}
          title="Проверка резервной копии"
          footer={
            <>
              <button className="btn" onClick={() => setReport(null)}>
                Отмена
              </button>
              {report.ok && (
                <>
                  <button className="btn" onClick={() => applyImport('merge')}>
                    Объединить
                  </button>
                  <button className="btn bg-down border-down text-white" onClick={() => applyImport('replace')}>
                    Заменить всё
                  </button>
                </>
              )}
            </>
          }
        >
          {report.errors.map((e, i) => (
            <div key={i} className="text-down">
              {e}
            </div>
          ))}
          {report.counts && (
            <div className="grid grid-cols-3 gap-2 text-xs">
              {Object.entries(report.counts).map(([k, v]) => (
                <div key={k} className="rounded border border-line p-2">
                  <div className="lbl">{{ categories: 'категории', items: 'товары', observations: 'наблюдения', trades: 'сделки', listings: 'лоты', events: 'события' }[k]}</div>
                  <div className="num text-sm font-semibold">{v}</div>
                </div>
              ))}
            </div>
          )}
          {report.warnings.map((w, i) => (
            <div key={i} className="mt-2 text-xs text-warn">
              {w}
            </div>
          ))}
          <div className="mt-3 text-xs text-muted">«Объединить» добавит только записи с новыми ID. «Заменить всё» полностью перезапишет текущие данные.</div>
        </Modal>
      )}
    </Panel>
  );
}

function DemoPanel() {
  const st = useStore();
  const hasDemo = st.observations.some((o) => o.demo);
  return (
    <Panel title="Демонстрационный режим" className="xl:col-span-2">
      <div className="flex flex-wrap items-center gap-4">
        <Toggle
          checked={st.settings.demoMode}
          onChange={async (v) => {
            await st.setDemoMode(v);
            st.toast(v ? 'Демо-режим включён' : 'Демо-режим выключен');
          }}
          label="Показывать демо-данные"
        />
        {hasDemo && (
          <button
            className="btn btn-danger btn-sm"
            onClick={async () => (await confirmDialog({ title: 'Удалить демо-данные?', text: 'Будут удалены только записи с пометкой demo. Ваши реальные данные не затрагиваются.', danger: true, confirmLabel: 'Удалить' })) && st.removeDemoData()}
          >
            Удалить демо-данные полностью
          </button>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        Демо-режим создаёт синтетические наблюдения для 11 товаров, чтобы показать работу аналитики. Они помечены как demo и никогда не попадают в анализ при выключенном режиме. Не используйте их для реальных решений.
      </p>
    </Panel>
  );
}

function InboxPanel() {
  const st = useStore();
  const tz = st.settings.timezone;
  const shots = st.observations.filter((o) => o.source === 'screenshot').length;
  const i = st.inbox;
  return (
    <Panel title="Цены со скриншотов" subtitle="Партии цен, распознанные со скриншотов рынка, публикуются вместе с сайтом и добавляются сюда автоматически" className="xl:col-span-2">
      <div className="flex flex-wrap items-center gap-3">
        <Toggle checked={st.settings.inboxAutoImport} onChange={(v) => st.updateSettings({ inboxAutoImport: v })} label="Подхватывать автоматически" />
        <button className="btn btn-sm" disabled={i.busy || st.storageMode !== 'indexeddb'} onClick={() => st.syncInbox(false)}>
          <Icon name="refresh" size={14} /> Проверить сейчас
        </button>
        <span className="text-xs text-muted">
          Записей со скриншотов: <b className="text-fg">{shots}</b> · партий обработано: {st.settings.inboxProcessed.length}
          {i.checkedAt && <> · проверено {fmtDateTime(i.checkedAt, tz)}</>}
          {i.error && <span className="text-down"> · ошибка: {i.error}</span>}
        </span>
      </div>
      <p className="mt-2 text-xs text-muted">
        Проверка — при запуске, при возвращении в приложение и каждые 5 минут. Каждая партия добавляется один раз: удалённые вами записи не вернутся, дубликаты (тот же товар и минута) пропускаются. В файле на сайте только рыночные цены — ваши сделки, запас и настройки туда не попадают.
      </p>
    </Panel>
  );
}
