import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { MarketRow } from '../analytics/market';
import { SIGNAL_ORDER, type Signal } from '../analytics/signals';
import { median } from '../analytics/stats';
import { Icon } from '../components/icons';
import { LastPrice, LiquidityText, WindowCell, dayNight } from '../components/MarketBits';
import { DataTable, Empty, ItemIcon, PageHeader, Panel, Pct, ReliabilityBar, SignalBadge, Stat, Tabs, cx, type Column } from '../components/ui';
import { fmtCompact, fmtInt, fmtPrice } from '../lib/price';
import { fmtAge, fmtDateTime, fmtDuration, fmtHourWindow } from '../lib/time';
import { useLocalPref, useMarket, useNow } from '../state/hooks';
import { useStore } from '../state/store';

const ACTIONABLE: Signal[] = ['STRONG_BUY', 'BUY', 'SELL', 'STRONG_SELL'];

export function Dashboard() {
  const snap = useMarket();
  const now = useNow();
  const nav = useNavigate();
  const s = useStore((x) => x.settings);
  const cats = useStore((x) => x.categories);
  const [view, setView] = useLocalPref<'table' | 'cards'>('dashView', typeof window !== 'undefined' && window.innerWidth < 768 ? 'cards' : 'table');
  const [detail, setDetail] = useLocalPref('dashDetail', false);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [sigF, setSigF] = useState<'all' | 'action' | 'buy' | 'sell'>('all');
  const [sortBy, setSortBy] = useLocalPref<string>('dashSort', 'signal');

  const rows = snap.rows;
  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        if (q && !r.item.name.toLowerCase().includes(q.toLowerCase())) return false;
        if (cat && r.item.categoryId !== cat) return false;
        if (sigF === 'action' && !ACTIONABLE.includes(r.sig.signal)) return false;
        if (sigF === 'buy' && !['STRONG_BUY', 'BUY'].includes(r.sig.signal)) return false;
        if (sigF === 'sell' && !['STRONG_SELL', 'SELL', 'HOLD'].includes(r.sig.signal)) return false;
        return true;
      }),
    [rows, q, cat, sigF],
  );

  const obsTotal = rows.reduce((s2, r) => s2 + r.a.obsCount, 0);
  const allDays = new Set<string>();
  rows.forEach((r) => r.a.askRatios.forEach((p) => allDays.add(p.day)));
  const lastUpdate = Math.max(0, ...rows.map((r) => r.a.lastTs ?? 0));
  const sufficientMarkups = rows.filter((r) => r.a.sufficient && r.a.medianMarkupPct != null).map((r) => r.a.medianMarkupPct!);
  const actionable = rows.filter((r) => ACTIONABLE.includes(r.sig.signal));
  const buys = rows.filter((r) => r.sig.signal === 'STRONG_BUY' || r.sig.signal === 'BUY').sort((a, b) => (b.sig.markupFromNowPct ?? 0) - (a.sig.markupFromNowPct ?? 0));
  const sells = rows.filter((r) => (r.sig.signal === 'SELL' || r.sig.signal === 'STRONG_SELL') && r.holdingQty > 0);

  const cols: Column<MarketRow>[] = [
    {
      key: 'name',
      label: 'Товар',
      sort: (r) => r.item.name,
      render: (r) => (
        <span className="flex max-w-[230px] items-center gap-1.5">
          {r.item.favorite && <Icon name="star" size={11} className="shrink-0 text-warn" />}
          <ItemIcon icon={r.item.icon} size={16} />
          <span className="truncate font-medium">{r.item.name}</span>
          {r.holdingQty > 0 && <span className="chip bg-info/10 text-info ring-1 ring-info/30" title="В запасе по журналу сделок">{fmtInt(r.holdingQty)}</span>}
        </span>
      ),
    },
    { key: 'signal', label: 'Сигнал', sort: (r) => SIGNAL_ORDER[r.sig.signal], render: (r) => <SignalBadge signal={r.sig.signal} title={r.sig.reasons.join('\n')} /> },
    { key: 'last', label: 'Посл. цена', align: 'right', sort: (r) => r.a.lastAsk?.price, render: (r) => <LastPrice row={r} now={now} /> },
    { key: 'ch24', label: '24ч', align: 'right', title: 'Изменение цены продажи за ~24 ч', sort: (r) => r.a.change24hPct, render: (r) => <Pct v={r.a.change24hPct} /> },
    { key: 'maxbuy', label: 'Макс. закупка', align: 'right', title: 'Рекомендуемая максимальная цена закупки (даёт ≥ мин. наценку до цели)', sort: (r) => r.a.maxBuy, render: (r) => <span className="text-up">{fmtPrice(r.a.maxBuy)}</span> },
    { key: 'target', label: 'Цель продажи', align: 'right', title: 'Типичная цена в окне продажи (по выставленным предложениям)', sort: (r) => r.a.targetSell, render: (r) => <span className="text-down">{fmtPrice(r.a.targetSell)}</span> },
    { key: 'markup', label: 'Наценка', align: 'right', title: 'Медианная ЧИСТАЯ наценка в реальных циклах (после комиссии), между выставленными ценами', sort: (r) => r.a.medianMarkupPct, render: (r) => <Pct v={r.a.medianMarkupPct} /> },
    { key: 'buyw', label: 'Покупка', sort: (r) => r.sig.hoursToBuy, render: (r) => <WindowCell w={r.a.best?.buy} hoursTo={r.sig.hoursToBuy} kind="buy" /> },
    { key: 'sellw', label: 'Продажа', sort: (r) => r.sig.hoursToSell, render: (r) => <WindowCell w={r.a.best?.sell} hoursTo={r.sig.hoursToSell} kind="sell" /> },
    { key: 'hold', label: 'Удерж.', align: 'right', title: 'Медианное время удержания в цикле', sort: (r) => r.a.holdH, render: (r) => fmtDuration(r.a.holdH) },
    { key: 'vol', label: 'Объём', align: 'right', title: 'Количество по минимальной цене (последнее наблюдение) / капитал позволяет', sort: (r) => r.a.lastAsk?.qty, render: (r) => (r.a.lastAsk?.qty != null ? fmtInt(r.a.lastAsk.qty) : <span className="text-muted">—</span>) },
    { key: 'rel', label: 'Надёжн.', sort: (r) => r.a.reliability.score, render: (r) => <ReliabilityBar value={r.a.reliability.score} title={r.a.reliability.parts.map((p) => `${p.label}: ${Math.round(p.value * p.weight)}/${p.weight}`).join('\n')} /> },
    { key: 'age', label: 'Давность', align: 'right', sort: (r) => (r.a.lastTs ? -r.a.lastTs : null), render: (r) => <span className={cx(r.a.stale ? 'text-warn' : 'text-muted')}>{r.a.lastTs ? fmtAge(now - r.a.lastTs) : '—'}</span> },
  ];
  const detailCols: Column<MarketRow>[] = [
    { key: 'day', label: 'Ср. днём', align: 'right', title: 'Средняя цена 08:00–20:00', sort: (r) => dayNight(r).day, render: (r) => fmtPrice(dayNight(r).day) },
    { key: 'night', label: 'Ср. ночью', align: 'right', title: 'Средняя цена 20:00–08:00', sort: (r) => dayNight(r).night, render: (r) => fmtPrice(dayNight(r).night) },
    { key: 'tbuy', label: 'Цена окна пок.', align: 'right', title: 'Типичная цена в окне покупки', sort: (r) => r.a.typicalBuy, render: (r) => fmtPrice(r.a.typicalBuy) },
    { key: 'stab', label: 'Стабильность', align: 'right', title: 'Доля прибыльных циклов после комиссии', sort: (r) => r.a.stability, render: (r) => (r.a.stability != null ? `${Math.round(r.a.stability)}%` : '—') },
    { key: 'eff', label: '%/ч', align: 'right', title: 'Эффективность капитала: наценка за час удержания', sort: (r) => r.cap.pctPerHour, render: (r) => (r.cap.pctPerHour != null ? r.cap.pctPerHour.toFixed(2) : '—') },
    { key: 'profit', label: 'Прибыль/цикл', align: 'right', title: 'Потенциальная прибыль за цикл при вашем капитале и наблюдаемом объёме (не гарантирована)', sort: (r) => r.cap.profitPerCycle, render: (r) => (r.cap.profitPerCycle != null ? fmtCompact(r.cap.profitPerCycle) : '—') },
    { key: 'liq', label: 'Ликвидность', render: (r) => <LiquidityText row={r} /> },
    { key: 'n', label: 'Набл.', align: 'right', sort: (r) => r.a.obsCount, render: (r) => `${r.a.obsCount} / ${r.a.days}д` },
  ];
  const allCols = detail ? [...cols.slice(0, 7), ...detailCols.slice(0, 3), ...cols.slice(7), ...detailCols.slice(3)] : cols;

  if (!rows.length) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <Panel>
          <Empty title="Нет отслеживаемых товаров" icon="dashboard">
            1) Включите нужные товары в разделе <Link to="/items" className="text-accent underline">«Товары»</Link>. 2) Регулярно вносите цены в <Link to="/entry" className="text-accent underline">«Внесение цен»</Link>. Рекомендации появятся после накопления статистики (по умолчанию ≥ {s.minObservations} наблюдений за ≥ {s.minDays} дня). Чтобы посмотреть, как всё работает, включите демо-режим в <Link to="/settings" className="text-accent underline">настройках</Link>.
          </Empty>
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={
          <>
            Анализ: {snap.scope.stageName ? `стадия «${snap.scope.stageName}»` : 'все данные'}
            {snap.scope.from ? ` с ${fmtDateTime(snap.scope.from, s.timezone)}` : ''} · пояс {s.timezone} · комиссия {s.salesFeePct}% · капитал {s.capital ? fmtCompact(s.capital) : 'не задан'}
          </>
        }
      />
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Отслеживается" value={rows.length} sub="товаров" />
        <Stat label="Наблюдений" value={fmtInt(obsTotal)} sub="в периоде анализа" />
        <Stat label="Дней наблюдения" value={allDays.size} />
        <Stat label="Медианная наценка" value={sufficientMarkups.length ? <Pct v={median(sufficientMarkups)} /> : '—'} sub={`по ${sufficientMarkups.length} товарам с достаточной статистикой`} />
        <Stat label="Возможности сейчас" value={actionable.length} tone={actionable.length ? 'up' : undefined} sub="BUY / SELL по актуальным ценам" />
        <Stat label="Последнее обновление" value={lastUpdate ? fmtAge(now - lastUpdate) : '—'} sub={lastUpdate ? fmtDateTime(lastUpdate, s.timezone) : 'нет данных'} tone={lastUpdate && now - lastUpdate > s.staleHours * 3_600_000 ? 'warn' : undefined} />
      </div>

      {(buys.length > 0 || sells.length > 0) && (
        <div className="mb-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {[...buys.slice(0, 4), ...sells.slice(0, 2)].map((r) => (
            <button key={r.item.id} onClick={() => nav('/item/' + r.item.id)} className={cx('panel p-3 text-left transition-colors hover:border-muted/60', r.sig.signal.includes('BUY') ? 'border-l-2 border-l-up' : 'border-l-2 border-l-down')}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 font-semibold">
                  <ItemIcon icon={r.item.icon} size={16} />
                  <span className="truncate">{r.item.name}</span>
                </span>
                <SignalBadge signal={r.sig.signal} />
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <div className="lbl">Сейчас</div>
                  <div className="num font-semibold">{fmtPrice(r.sig.price)}</div>
                </div>
                <div>
                  <div className="lbl">{r.sig.signal.includes('BUY') ? 'Макс. закупка' : 'В запасе'}</div>
                  <div className="num font-semibold">{r.sig.signal.includes('BUY') ? fmtPrice(r.a.maxBuy) : fmtInt(r.holdingQty)}</div>
                </div>
                <div>
                  <div className="lbl">Цель / окно</div>
                  <div className="num font-semibold">{fmtPrice(r.a.targetSell)}</div>
                  <div className="text-2xs text-muted">{r.a.best ? fmtHourWindow(r.a.best.sell.start, r.a.best.sell.len) : ''}</div>
                </div>
              </div>
              <div className="mt-2 truncate text-2xs text-muted">{r.sig.reasons[r.sig.reasons.length - 1]}</div>
            </button>
          ))}
        </div>
      )}

      <Panel
        bodyClass="p-0"
        title={
          <div className="flex flex-wrap items-center gap-2">
            <input className="inp h-7 w-44" placeholder="Поиск…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="inp h-7 w-40" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">Все категории</option>
              {cats
                .filter((c) => rows.some((r) => r.item.categoryId === c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <Tabs size="sm" value={sigF} onChange={setSigF} options={[{ value: 'all', label: 'Все' }, { value: 'action', label: 'Действия' }, { value: 'buy', label: 'Покупка' }, { value: 'sell', label: 'Продажа/Hold' }]} />
          </div>
        }
        actions={
          <>
            {view === 'cards' && (
              <select className="inp h-7 w-44" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                <option value="signal">По сигналу</option>
                <option value="markup">По наценке</option>
                <option value="eff">По скорости оборота (%/ч)</option>
                <option value="profit">По прибыли/цикл</option>
                <option value="rel">По надёжности</option>
              </select>
            )}
            {view === 'table' && (
              <label className="flex items-center gap-1.5 text-xs text-muted">
                <input type="checkbox" checked={detail} onChange={(e) => setDetail(e.target.checked)} /> Подробно
              </label>
            )}
            <Tabs size="sm" value={view} onChange={setView} options={[{ value: 'table', label: <Icon name="list" size={14} /> }, { value: 'cards', label: <Icon name="grid" size={14} /> }]} />
          </>
        }
      >
        {view === 'table' ? (
          <DataTable rows={filtered} cols={allCols} rowKey={(r) => r.item.id} initialSort={{ key: 'signal', dir: 1 }} onRowClick={(r) => nav('/item/' + r.item.id)} rowClass={(r) => (r.a.stale ? 'opacity-80' : '')} empty={<Empty title="Нет товаров по фильтру" />} maxHeight="70vh" />
        ) : (
          <Cards rows={filtered} sortBy={sortBy} now={now} onOpen={(id) => nav('/item/' + id)} />
        )}
      </Panel>
      <p className="mt-2 text-2xs text-muted">
        Наценка и цели рассчитаны по ценам выставленных предложений и не гарантируют совершение сделок. Сигналы формируются только по актуальным наблюдениям (≤ {s.staleHours} ч) и достаточной статистике. Наведите на сигнал, чтобы увидеть объяснение; подробности — на странице товара.
      </p>
    </>
  );
}

function Cards({ rows, sortBy, now, onOpen }: { rows: MarketRow[]; sortBy: string; now: number; onOpen: (id: string) => void }) {
  const key: Record<string, (r: MarketRow) => number> = {
    signal: (r) => -SIGNAL_ORDER[r.sig.signal],
    markup: (r) => r.a.medianMarkupPct ?? -Infinity,
    eff: (r) => r.cap.pctPerHour ?? -Infinity,
    profit: (r) => r.cap.profitPerCycle ?? -Infinity,
    rel: (r) => r.a.reliability.score,
  };
  const sorted = [...rows].sort((a, b) => key[sortBy](b) - key[sortBy](a));
  return (
    <div className="grid gap-2 p-2 sm:grid-cols-2 xl:grid-cols-4">
      {sorted.map((r) => (
        <button key={r.item.id} onClick={() => onOpen(r.item.id)} className="rounded-md border border-line bg-panel2/40 p-3 text-left hover:border-muted/60">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-semibold">
              <ItemIcon icon={r.item.icon} size={16} />
              <span className="truncate">{r.item.name}</span>
            </span>
            <SignalBadge signal={r.sig.signal} title={r.sig.reasons.join('\n')} />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-base font-semibold">
              <LastPrice row={r} now={now} />
            </span>
            <Pct v={r.a.change24hPct} />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <span className="text-muted">Покупка</span>
            <WindowCell w={r.a.best?.buy} hoursTo={r.sig.hoursToBuy} kind="buy" />
            <span className="text-muted">Продажа</span>
            <WindowCell w={r.a.best?.sell} hoursTo={r.sig.hoursToSell} kind="sell" />
            <span className="text-muted">Макс. закупка</span>
            <span className="num">{fmtPrice(r.a.maxBuy)}</span>
            <span className="text-muted">Цель</span>
            <span className="num">{fmtPrice(r.a.targetSell)}</span>
            <span className="text-muted">Наценка · %/ч</span>
            <span>
              <Pct v={r.a.medianMarkupPct} /> · <span className="num">{r.cap.pctPerHour?.toFixed(2) ?? '—'}</span>
            </span>
            <span className="text-muted">Надёжность</span>
            <ReliabilityBar value={r.a.reliability.score} />
          </div>
        </button>
      ))}
    </div>
  );
}
