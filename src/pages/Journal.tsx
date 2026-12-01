import { useMemo, useState } from 'react';
import { computeLiquidity, periodProfits, unrealized } from '../analytics/portfolio';
import { Icon } from '../components/icons';
import { Badge, Empty, Field, Modal, PageHeader, Panel, PriceInput, Stat, Tabs, confirmDialog, cx } from '../components/ui';
import type { Listing, Trade, TradeSide } from '../domain/types';
import { newId } from '../lib/id';
import { fmtCompact, fmtInt, fmtPct, fmtPrice, parsePrice, parseQty, priceToInput } from '../lib/price';
import { fmtDateTime, fmtDuration, fromDateTimeInputs, toDateInput, toTimeInput } from '../lib/time';
import { downloadText, fileStamp, tradesToCsv } from '../storage/backup';
import { useAppData, useLocalPref, useMarket } from '../state/hooks';
import { useStore } from '../state/store';

export function JournalPage() {
  const [tab, setTab] = useLocalPref<'pos' | 'trades' | 'listings'>('journalTab', 'pos');
  const [tradeEdit, setTradeEdit] = useState<Trade | 'new' | null>(null);
  const [listEdit, setListEdit] = useState<Listing | 'new' | null>(null);
  const data = useAppData();
  return (
    <>
      <PageHeader
        title="Trading Journal"
        subtitle="Реальные сделки хранятся отдельно от рыночных наблюдений и используются для расчёта прибыли и ликвидности."
        actions={
          <>
            <button className="btn" onClick={() => downloadText(`l2-trades-${fileStamp()}.csv`, tradesToCsv(data.trades, data.items, data.settings.timezone), 'text/csv')} disabled={!data.trades.length}>
              <Icon name="download" /> CSV
            </button>
            <button className="btn" onClick={() => setListEdit('new')}>
              <Icon name="plus" /> Лот
            </button>
            <button className="btn btn-primary" onClick={() => setTradeEdit('new')}>
              <Icon name="plus" /> Сделка
            </button>
          </>
        }
      />
      <div className="mb-3">
        <Tabs value={tab} onChange={setTab} options={[{ value: 'pos', label: 'Позиции и прибыль' }, { value: 'trades', label: 'Сделки' }, { value: 'listings', label: 'Мои лоты' }]} />
      </div>
      {tab === 'pos' && <Positions />}
      {tab === 'trades' && <Trades onEdit={setTradeEdit} />}
      {tab === 'listings' && <Listings onEdit={setListEdit} />}
      {tradeEdit && <TradeEditor trade={tradeEdit === 'new' ? null : tradeEdit} onClose={() => setTradeEdit(null)} />}
      {listEdit && <ListingEditor listing={listEdit === 'new' ? null : listEdit} onClose={() => setListEdit(null)} />}
    </>
  );
}

function Positions() {
  const snap = useMarket({ includeInactive: true });
  const data = useAppData();
  const s = data.settings;
  const p = snap.portfolio;
  const now = Date.now();
  const pp = periodProfits(p.realizedEvents, now);
  const names = new Map(data.items.map((i) => [i.id, i.name]));
  const rowsById = new Map(snap.rows.map((r) => [r.item.id, r]));
  let unrl = 0;
  let unrlKnown = true;
  const positions = [...p.positions.values()].sort((a, b) => b.costBasis - a.costBasis);
  for (const pos of positions) {
    if (!pos.qty) continue;
    const mark = rowsById.get(pos.itemId)?.sig.price ?? null;
    const u = unrealized(pos, mark, s.salesFeePct);
    if (u == null) unrlKnown = false;
    else unrl += u;
  }
  const capBase = s.capital > 0 ? s.capital : p.totalBought;

  if (!data.trades.length) return <Panel><Empty title="Сделок пока нет" icon="journal">Записывайте реальные покупки и продажи, чтобы видеть запас, себестоимость, реализованную прибыль и скорость оборота.</Empty></Panel>;

  return (
    <>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        <Stat label="Реализовано" value={fmtCompact(p.totalRealized)} tone={p.totalRealized >= 0 ? 'up' : 'down'} />
        <Stat label="Нереализовано" value={unrlKnown ? fmtCompact(unrl) : fmtCompact(unrl) + '*'} sub={unrlKnown ? 'по актуальным ценам' : '* нет актуальной цены по части позиций'} tone={unrl >= 0 ? 'up' : 'down'} />
        <Stat label="Вложено (запас)" value={fmtCompact(p.totalCostBasis)} />
        <Stat label="За 24 ч" value={fmtCompact(pp.day)} tone={pp.day > 0 ? 'up' : pp.day < 0 ? 'down' : undefined} />
        <Stat label="За неделю" value={fmtCompact(pp.week)} tone={pp.week > 0 ? 'up' : pp.week < 0 ? 'down' : undefined} />
        <Stat label="За 30 дней" value={fmtCompact(pp.month)} tone={pp.month > 0 ? 'up' : pp.month < 0 ? 'down' : undefined} />
        <Stat label="Ср. удержание" value={fmtDuration(p.avgHoldH)} sub="FIFO по проданным" />
        <Stat label="Доходность капитала" value={capBase > 0 ? fmtPct((p.totalRealized / capBase) * 100) : '—'} sub={s.capital > 0 ? 'от торгового капитала' : 'от суммы закупок'} />
      </div>
      {p.warnings.length > 0 && (
        <div className="mb-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
          {p.warnings.slice(0, 3).map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      )}
      <Panel title="Позиции по товарам" bodyClass="p-0">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Товар</th>
                <th className="text-right">Запас</th>
                <th className="text-right">Ср. цена закупки</th>
                <th className="text-right">Вложено</th>
                <th className="text-right">Тек. цена</th>
                <th className="text-right">Нереализ.</th>
                <th className="text-right">Реализовано</th>
                <th className="text-right">Куплено / продано</th>
                <th className="text-right">Удержание</th>
                <th>Ликвидность (факт)</th>
              </tr>
            </thead>
            <tbody>
              {positions.map((pos) => {
                const row = rowsById.get(pos.itemId);
                const mark = row?.sig.price ?? null;
                const u = unrealized(pos, mark, s.salesFeePct);
                const liq = computeLiquidity(pos.itemId, data.listings, data.trades, pos);
                return (
                  <tr key={pos.itemId}>
                    <td className="font-medium">{names.get(pos.itemId) ?? '?'}</td>
                    <td className="num text-right">{fmtInt(pos.qty)}</td>
                    <td className="num text-right">{fmtPrice(pos.avgCost)}</td>
                    <td className="num text-right">{fmtCompact(pos.costBasis)}</td>
                    <td className="num text-right">{mark != null ? fmtPrice(mark) : <span className="text-muted">нет акт.</span>}</td>
                    <td className={cx('num text-right', u != null && (u >= 0 ? 'text-up' : 'text-down'))}>{u != null ? fmtCompact(u) : '—'}</td>
                    <td className={cx('num text-right', pos.realized >= 0 ? 'text-up' : 'text-down')}>{fmtCompact(pos.realized)}</td>
                    <td className="num text-right text-muted">
                      {fmtInt(pos.boughtQty)} / {fmtInt(pos.soldQty)}
                    </td>
                    <td className="num text-right">{fmtDuration(pos.avgHoldH)}</td>
                    <td className="text-xs">
                      {liq.known ? (
                        <>
                          {liq.medianTimeToSellH != null && `продажа ~${fmtDuration(liq.medianTimeToSellH)}`}
                          {liq.sellThrough != null && ` · продано ${Math.round(liq.sellThrough * 100)}% лотов`}
                          {liq.medianTimeToSellH == null && liq.sellThrough == null && `${liq.sellTrades} продаж`}
                        </>
                      ) : (
                        <span className="text-muted">неизвестна</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

function Trades({ onEdit }: { onEdit: (t: Trade) => void }) {
  const data = useAppData();
  const tz = data.settings.timezone;
  const names = useMemo(() => new Map(data.items.map((i) => [i.id, i.name])), [data.items]);
  const list = [...data.trades].sort((a, b) => b.ts - a.ts);
  if (!list.length) return <Panel><Empty title="Сделок нет" /></Panel>;
  return (
    <Panel bodyClass="p-0">
      <div className="max-h-[70vh] overflow-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Время</th>
              <th>Товар</th>
              <th>Тип</th>
              <th className="text-right">Кол-во</th>
              <th className="text-right">Цена</th>
              <th className="text-right">Сумма</th>
              <th className="text-right">Комиссия</th>
              <th>Заметка</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id}>
                <td className="num">{fmtDateTime(t.ts, tz)}</td>
                <td className="font-medium">
                  {names.get(t.itemId) ?? '?'} {t.demo && <Badge tone="warn">demo</Badge>}
                </td>
                <td>{t.side === 'buy' ? <Badge tone="up">покупка</Badge> : <Badge tone="down">продажа</Badge>}</td>
                <td className="num text-right">{fmtInt(t.qty)}</td>
                <td className="num text-right">{fmtPrice(t.price)}</td>
                <td className="num text-right">{fmtPrice(t.qty * t.price)}</td>
                <td className="num text-right text-muted">{fmtPrice(t.fee)}</td>
                <td className="max-w-[200px] truncate text-muted">{t.note}</td>
                <td>
                  <button className="btn btn-ghost btn-sm" onClick={() => onEdit(t)}>
                    <Icon name="edit" size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function Listings({ onEdit }: { onEdit: (l: Listing) => void }) {
  const data = useAppData();
  const tz = data.settings.timezone;
  const upsert = useStore((s) => s.upsert);
  const toast = useStore((s) => s.toast);
  const names = useMemo(() => new Map(data.items.map((i) => [i.id, i.name])), [data.items]);
  const list = [...data.listings].sort((a, b) => Number(a.status !== 'active') - Number(b.status !== 'active') || b.listedAt - a.listedAt);

  const markSold = async (l: Listing) => {
    const createTrade = await confirmDialog({
      title: 'Лот продан',
      text: `Отметить лот ${names.get(l.itemId)} (${l.qty} шт. × ${fmtPrice(l.price)}) как проданный сейчас. Создать также запись о продаже в журнале сделок?`,
      confirmLabel: 'Да, создать сделку',
    });
    const now = Date.now();
    await upsert('listings', [{ ...l, status: 'sold', closedAt: now, soldQty: l.qty }]);
    if (createTrade) {
      const fee = Math.round(l.qty * l.price * (data.settings.salesFeePct / 100));
      await upsert('trades', [{ id: newId('t'), itemId: l.itemId, ts: now, side: 'sell', qty: l.qty, price: l.price, fee, listingId: l.id, createdAt: now }]);
    }
    toast('Лот отмечен как проданный');
  };

  if (!list.length)
    return (
      <Panel>
        <Empty title="Нет выставленных лотов" icon="journal">
          Добавляйте выставленные вами товары, а при продаже отмечайте «Продан». Время до продажи — основа оценки реальной ликвидности.
        </Empty>
      </Panel>
    );
  return (
    <Panel bodyClass="p-0">
      <div className="max-h-[70vh] overflow-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Выставлен</th>
              <th>Товар</th>
              <th className="text-right">Кол-во</th>
              <th className="text-right">Цена</th>
              <th>Статус</th>
              <th className="text-right">Время до продажи</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((l) => (
              <tr key={l.id}>
                <td className="num">{fmtDateTime(l.listedAt, tz)}</td>
                <td className="font-medium">{names.get(l.itemId) ?? '?'}</td>
                <td className="num text-right">{fmtInt(l.qty)}</td>
                <td className="num text-right">{fmtPrice(l.price)}</td>
                <td>{l.status === 'active' ? <Badge tone="info">выставлен</Badge> : l.status === 'sold' ? <Badge tone="up">продан</Badge> : <Badge>снят</Badge>}</td>
                <td className="num text-right">{l.closedAt && l.status === 'sold' ? fmtDuration((l.closedAt - l.listedAt) / 3_600_000) : l.status === 'active' ? <span className="text-muted">{fmtDuration((Date.now() - l.listedAt) / 3_600_000)} в продаже</span> : '—'}</td>
                <td className="whitespace-nowrap text-right">
                  {l.status === 'active' && (
                    <>
                      <button className="btn btn-sm" onClick={() => markSold(l)}>
                        Продан
                      </button>{' '}
                      <button className="btn btn-sm" onClick={() => upsert('listings', [{ ...l, status: 'cancelled', closedAt: Date.now() }])}>
                        Снят
                      </button>
                    </>
                  )}
                  <button className="btn btn-ghost btn-sm" onClick={() => onEdit(l)}>
                    <Icon name="edit" size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function ItemSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const items = useStore((s) => s.items);
  const sorted = [...items].filter((i) => !i.archived).sort((a, b) => Number(b.active) - Number(a.active) || Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
  return (
    <select className="inp" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— выберите —</option>
      {sorted.map((i) => (
        <option key={i.id} value={i.id}>
          {i.name}
          {!i.active ? ' (не отслеж.)' : ''}
        </option>
      ))}
    </select>
  );
}

function TradeEditor({ trade, onClose }: { trade: Trade | null; onClose: () => void }) {
  const s = useStore((x) => x.settings);
  const upsert = useStore((x) => x.upsert);
  const remove = useStore((x) => x.remove);
  const toast = useStore((x) => x.toast);
  const tz = s.timezone;
  const t0 = trade?.ts ?? Date.now();
  const [f, setF] = useState({
    itemId: trade?.itemId ?? '',
    side: (trade?.side ?? 'buy') as TradeSide,
    date: toDateInput(t0, tz),
    time: toTimeInput(t0, tz),
    qty: trade ? String(trade.qty) : '',
    price: priceToInput(trade?.price),
    fee: trade ? String(trade.fee) : '',
    feeAuto: !trade,
    note: trade?.note ?? '',
  });
  const qty = parseQty(f.qty);
  const price = parsePrice(f.price);
  const q = qty.ok ? qty.value : null;
  const p = price.ok ? price.value : null;
  const autoFee = f.side === 'sell' && q && p ? Math.round(q * p * (s.salesFeePct / 100)) : 0;
  const feeP = parsePrice(f.fee);
  const fee = f.feeAuto ? autoFee : feeP.ok ? feeP.value ?? 0 : null;
  const ts = fromDateTimeInputs(f.date, f.time, tz);
  const ok = !!f.itemId && q != null && q > 0 && p != null && p > 0 && fee != null && ts != null;

  const save = async () => {
    if (!ok) return;
    await upsert('trades', [{ id: trade?.id ?? newId('t'), itemId: f.itemId, side: f.side, ts: ts!, qty: q!, price: p!, fee: fee!, note: f.note || undefined, listingId: trade?.listingId ?? null, demo: trade?.demo, createdAt: trade?.createdAt ?? Date.now() }]);
    toast('Сделка сохранена');
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={trade ? 'Редактирование сделки' : 'Новая сделка'}
      footer={
        <>
          {trade && (
            <button
              className="btn btn-danger mr-auto"
              onClick={async () => {
                if (await confirmDialog({ title: 'Удалить сделку?', text: 'Расчёт прибыли и запаса будет пересчитан.', danger: true, confirmLabel: 'Удалить' })) {
                  await remove('trades', [trade.id]);
                  onClose();
                }
              }}
            >
              Удалить
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!ok} onClick={save}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Товар" className="col-span-2">
          <ItemSelect value={f.itemId} onChange={(v) => setF({ ...f, itemId: v })} />
        </Field>
        <Field label="Тип сделки" className="col-span-2">
          <Tabs value={f.side} onChange={(v) => setF({ ...f, side: v })} options={[{ value: 'buy', label: 'Покупка' }, { value: 'sell', label: 'Продажа' }]} />
        </Field>
        <Field label={`Дата (${tz})`}>
          <input type="date" className="inp" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Время">
          <input type="time" className="inp" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
        </Field>
        <Field label="Количество">
          <PriceInput value={f.qty} onChange={(v) => setF({ ...f, qty: v })} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Цена за единицу">
          <PriceInput value={f.price} onChange={(v) => setF({ ...f, price: v })} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Комиссия (адена)" hint={f.feeAuto ? `авто: ${s.salesFeePct}% от выручки при продаже` : undefined}>
          <div className="flex gap-1">
            <PriceInput value={f.feeAuto ? String(autoFee) : f.fee} onChange={(v) => setF({ ...f, fee: v, feeAuto: false })} keyboard={s.entryKeyboard} />
            {!f.feeAuto && (
              <button className="btn btn-sm h-8" onClick={() => setF({ ...f, feeAuto: true })} title="Рассчитать автоматически">
                авто
              </button>
            )}
          </div>
        </Field>
        <Field label="Общая стоимость">
          <div className="inp num flex items-center bg-transparent">{q && p ? fmtPrice(q * p) : '—'}</div>
        </Field>
        <Field label="Заметка" className="col-span-2">
          <input className="inp" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function ListingEditor({ listing, onClose }: { listing: Listing | null; onClose: () => void }) {
  const s = useStore((x) => x.settings);
  const upsert = useStore((x) => x.upsert);
  const remove = useStore((x) => x.remove);
  const tz = s.timezone;
  const t0 = listing?.listedAt ?? Date.now();
  const [f, setF] = useState({ itemId: listing?.itemId ?? '', date: toDateInput(t0, tz), time: toTimeInput(t0, tz), qty: listing ? String(listing.qty) : '', price: priceToInput(listing?.price), note: listing?.note ?? '' });
  const qty = parseQty(f.qty);
  const price = parsePrice(f.price);
  const ts = fromDateTimeInputs(f.date, f.time, tz);
  const ok = !!f.itemId && qty.ok && qty.value && price.ok && price.value && ts != null;
  const save = async () => {
    if (!ok) return;
    await upsert('listings', [
      {
        id: listing?.id ?? newId('l'),
        itemId: f.itemId,
        listedAt: ts!,
        qty: (qty as { value: number }).value,
        price: (price as { value: number }).value,
        status: listing?.status ?? 'active',
        closedAt: listing?.closedAt ?? null,
        soldQty: listing?.soldQty ?? null,
        note: f.note || undefined,
        demo: listing?.demo,
        createdAt: listing?.createdAt ?? Date.now(),
      },
    ]);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={listing ? 'Редактирование лота' : 'Выставленный лот'}
      footer={
        <>
          {listing && (
            <button
              className="btn btn-danger mr-auto"
              onClick={async () => {
                if (await confirmDialog({ title: 'Удалить лот?', text: 'Связанные сделки не удаляются.', danger: true, confirmLabel: 'Удалить' })) {
                  await remove('listings', [listing.id]);
                  onClose();
                }
              }}
            >
              Удалить
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!ok} onClick={save}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Товар" className="col-span-2">
          <ItemSelect value={f.itemId} onChange={(v) => setF({ ...f, itemId: v })} />
        </Field>
        <Field label={`Выставлен (${tz})`}>
          <input type="date" className="inp" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Время">
          <input type="time" className="inp" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
        </Field>
        <Field label="Количество">
          <PriceInput value={f.qty} onChange={(v) => setF({ ...f, qty: v })} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Цена за единицу">
          <PriceInput value={f.price} onChange={(v) => setF({ ...f, price: v })} keyboard={s.entryKeyboard} />
        </Field>
        <Field label="Заметка" className="col-span-2">
          <input className="inp" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}
