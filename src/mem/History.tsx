import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/icons';
import { LIMITS, calcCycle, summarize, type CycleResult } from './calc';
import { fmtAden, fmtCol, fmtDateTime, fmtDecimal, fmtPct, fromDateTimeLocal, parseField, toDateTimeLocal, toField } from './format';
import { dealInput, type Deal } from './storage';
import { Modal, NumField, Panel, cx, signTone, tone } from './ui';

interface Row {
  deal: Deal;
  r: CycleResult;
}

/** Кнопка удаления с подтверждением вторым нажатием. */
function DeleteButton({ onDelete, label }: { onDelete: () => void; label: string }) {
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

function EditButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-ghost btn-sm text-muted hover:text-fg" onClick={onClick} aria-label="Редактировать сделку" title="Редактировать">
      <Icon name="edit" />
    </button>
  );
}

function Summary({ rows }: { rows: Row[] }) {
  const s = summarize(rows.map((x) => x.r));
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden border-b border-line bg-line sm:grid-cols-4">
      <div className="col-span-2 bg-panel px-3 py-2.5 sm:col-span-1">
        <div className="lbl">Суммарная чистая прибыль</div>
        <div className={cx('num mt-1 text-[24px] font-semibold leading-none', signTone(s.count ? s.profit : null))} data-testid="total-profit">
          {s.count ? fmtAden(s.profit, { plus: true }) : '—'}
          {s.count > 0 && <>{' '}<span className="text-xs font-normal text-muted">аден</span></>}
        </div>
      </div>
      <div className="bg-panel px-3 py-2.5">
        <div className="lbl">Вложено всего</div>
        <div className="num mt-1 text-[15px] font-semibold">{s.count ? fmtAden(s.investment) : '—'}</div>
      </div>
      <div className="bg-panel px-3 py-2.5">
        <div className="lbl">Средняя рентабельность</div>
        <div className={cx('num mt-1 text-[15px] font-semibold', signTone(s.roiPct))}>{fmtPct(s.roiPct, { plus: true })}</div>
      </div>
      <div className="col-span-2 bg-panel px-3 py-2.5 sm:col-span-1">
        <div className="lbl">Сделок</div>
        <div className="num mt-1 text-[15px] font-semibold">
          {s.count}
          {s.count > 0 && (
            <span className="ml-2 text-xs font-normal">
              <span className="text-up">{s.profitable} приб.</span>
              <span className="text-muted"> · </span>
              <span className="text-down">{s.losing} убыт.</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function History({ deals, onUpdate, onDelete }: { deals: Deal[]; onUpdate: (d: Deal) => void; onDelete: (id: string) => void }) {
  const rows = useMemo<Row[]>(() => deals.map((deal) => ({ deal, r: calcCycle(dealInput(deal)) })), [deals]);
  const [editing, setEditing] = useState<Deal | null>(null);
  const close = useCallback(() => setEditing(null), []);

  return (
    <Panel title={`История сделок${deals.length ? ` · ${deals.length}` : ''}`} bodyClass="">
      <Summary rows={rows} />
      {!rows.length ? (
        <div className="px-3 py-8 text-center text-xs text-muted">Сохранённых сделок пока нет. Заполните параметры и нажмите «Сохранить сделку».</div>
      ) : (
        <>
          {/* ПК: таблица */}
          <div className="hidden overflow-x-auto md:block">
            <table className="tbl" data-testid="history-table">
              <thead>
                <tr>
                  <th>Дата</th>
                  <th className="text-right">Покупка MEM</th>
                  <th className="text-right">MEM → CoL</th>
                  <th className="text-right">CoL → адена</th>
                  <th className="text-right">Кол-во</th>
                  <th className="text-right" title="Комиссия покупки MEM за адену">Ком. пок.</th>
                  <th className="text-right" title="Комиссия продажи CoL за адену">Ком. прод.</th>
                  <th className="text-right">Вложения</th>
                  <th className="text-right">Выручка</th>
                  <th className="text-right">Прибыль</th>
                  <th className="text-right">Рент.</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ deal: d, r }) => (
                  <tr key={d.id}>
                    <td className="num">
                      <span className={cx('mr-2 inline-block h-1.5 w-1.5 rounded-full align-middle', tone(r.status).dot)} />
                      {fmtDateTime(d.ts)}
                    </td>
                    <td className="num text-right">{fmtAden(d.buyPrice)}</td>
                    <td className="num text-right">{fmtCol(d.memColPrice)}</td>
                    <td className="num text-right">{fmtAden(d.colPrice)}</td>
                    <td className="num text-right">{fmtAden(d.qty)}</td>
                    <td className="num text-right text-muted">{fmtDecimal(d.buyFeePct, 2)}%</td>
                    <td className="num text-right text-muted">{fmtDecimal(d.sellFeePct, 2)}%</td>
                    <td className="num text-right">{fmtAden(r.investment)}</td>
                    <td className="num text-right">{fmtAden(r.revenue)}</td>
                    <td className={cx('num text-right font-semibold', tone(r.status).text)}>{fmtAden(r.profit, { plus: true })}</td>
                    <td className={cx('num text-right', tone(r.status).text)}>{fmtPct(r.roiPct, { plus: true })}</td>
                    <td className="!py-0.5">
                      <div className="flex justify-end gap-0.5">
                        <EditButton onClick={() => setEditing(d)} />
                        <DeleteButton onDelete={() => onDelete(d.id)} label={`Удалить сделку от ${fmtDateTime(d.ts)}`} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Телефон: карточки */}
          <ul className="divide-y divide-line md:hidden" data-testid="history-cards">
            {rows.map(({ deal: d, r }) => (
              <li key={d.id} className="px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="num text-2xs text-muted">
                      <span className={cx('mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle', tone(r.status).dot)} />
                      {fmtDateTime(d.ts)}
                    </div>
                    <div className={cx('num mt-0.5 text-[17px] font-semibold leading-tight', tone(r.status).text)}>
                      {fmtAden(r.profit, { plus: true })} <span className="text-[13px]">({fmtPct(r.roiPct, { plus: true })})</span>
                    </div>
                  </div>
                  <div className="-mr-1 flex shrink-0 gap-0.5">
                    <EditButton onClick={() => setEditing(d)} />
                    <DeleteButton onDelete={() => onDelete(d.id)} label={`Удалить сделку от ${fmtDateTime(d.ts)}`} />
                  </div>
                </div>
                <dl className="num mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
                  <dt className="text-muted">Покупка MEM</dt>
                  <dd className="text-right">{fmtAden(d.buyPrice)}</dd>
                  <dt className="text-muted">MEM → CoL / CoL</dt>
                  <dd className="text-right">
                    {fmtCol(d.memColPrice)} / {fmtAden(d.colPrice)}
                  </dd>
                  <dt className="text-muted">Кол-во</dt>
                  <dd className="text-right">{fmtAden(d.qty)} MEM</dd>
                  <dt className="text-muted">Комиссии пок. / прод.</dt>
                  <dd className="text-right">
                    {fmtDecimal(d.buyFeePct, 2)}% / {fmtDecimal(d.sellFeePct, 2)}%
                  </dd>
                  <dt className="text-muted">Вложения</dt>
                  <dd className="text-right">{fmtAden(r.investment)}</dd>
                  <dt className="text-muted">Выручка</dt>
                  <dd className="text-right">{fmtAden(r.revenue)}</dd>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && <DealEditor deal={editing} onClose={close} onSave={(d) => (onUpdate(d), close())} />}
    </Panel>
  );
}

const ADEN = { kind: 'int', maxDigits: LIMITS.adenDigits } as const;
const COL = { kind: 'decimal', maxDigits: LIMITS.colDigits, maxFrac: LIMITS.colFrac } as const;
const QTY = { kind: 'int', maxDigits: LIMITS.qtyDigits } as const;
const FEE = { kind: 'decimal', maxDigits: 3, maxFrac: LIMITS.feeFrac } as const;

/** Редактирование сохранённой сделки; показатели пересчитываются на лету. */
function DealEditor({ deal, onClose, onSave }: { deal: Deal; onClose: () => void; onSave: (d: Deal) => void }) {
  const [f, setF] = useState({
    date: toDateTimeLocal(deal.ts),
    buyPrice: toField(deal.buyPrice, 'int'),
    memColPrice: toField(deal.memColPrice, 'decimal'),
    colPrice: toField(deal.colPrice, 'int'),
    qty: toField(deal.qty, 'int'),
    buyFeePct: toField(deal.buyFeePct, 'decimal'),
    sellFeePct: toField(deal.sellFeePct, 'decimal'),
  });
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const inp = { buyPrice: parseField(f.buyPrice), memColPrice: parseField(f.memColPrice), colPrice: parseField(f.colPrice), qty: parseField(f.qty), buyFeePct: parseField(f.buyFeePct), sellFeePct: parseField(f.sellFeePct) };
  const r = calcCycle(inp);
  // Поле даты точно до минуты: если дату не меняли, сохраняется исходное время (порядок в истории не сбивается).
  const ts = f.date === toDateTimeLocal(deal.ts) ? deal.ts : fromDateTimeLocal(f.date);
  const valid = ts != null && r.profit != null && !r.error && !Object.keys(r.errors).length;
  const req = (k: keyof typeof inp) => r.errors[k] ?? (inp[k] == null && k !== 'buyFeePct' && k !== 'sellFeePct' ? 'Обязательное поле' : null);

  const save = () => {
    if (!valid) return;
    onSave({ ...deal, ts: ts!, buyPrice: inp.buyPrice!, memColPrice: inp.memColPrice!, colPrice: inp.colPrice!, qty: inp.qty!, buyFeePct: inp.buyFeePct ?? 0, sellFeePct: inp.sellFeePct ?? 0 });
  };

  return (
    <Modal
      title="Редактирование сделки"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!valid}>
            Сохранить изменения
          </button>
        </>
      }
    >
      <form
        className="grid grid-cols-2 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="col-span-2">
          <label htmlFor="ed-date" className="lbl mb-1 block">
            Дата и время сделки
          </label>
          <input id="ed-date" type="datetime-local" className={cx('inp num h-10', ts == null && 'inp-err')} value={f.date} onChange={(e) => set('date')(e.target.value)} />
        </div>
        <div className="col-span-2">
          <NumField id="ed-buy" label="Цена покупки MEM" value={f.buyPrice} onChange={set('buyPrice')} opts={ADEN} suffix="аден" error={req('buyPrice')} />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="ed-rate" label="Цена MEM" value={f.memColPrice} onChange={set('memColPrice')} opts={COL} suffix="CoL" error={req('memColPrice')} />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="ed-col" label="Цена CoL" value={f.colPrice} onChange={set('colPrice')} opts={ADEN} suffix="аден" error={req('colPrice')} />
        </div>
        <div className="col-span-2">
          <NumField id="ed-qty" label="Количество" value={f.qty} onChange={set('qty')} opts={QTY} suffix="MEM" error={req('qty')} />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="ed-buyFee" label="Комиссия покупки" value={f.buyFeePct} onChange={set('buyFeePct')} opts={FEE} suffix="%" error={req('buyFeePct')} hint="% от стоимости MEM" />
        </div>
        <div className="col-span-2 min-[380px]:col-span-1">
          <NumField id="ed-sellFee" label="Комиссия продажи" value={f.sellFeePct} onChange={set('sellFeePct')} opts={FEE} suffix="%" error={req('sellFeePct')} hint="% от продажи CoL" />
        </div>
        <div className={cx('col-span-2 flex items-baseline justify-between gap-2 rounded-md border px-3 py-2', tone(r.status).border, tone(r.status).bg)}>
          <span className="lbl">Чистая прибыль</span>
          <span className={cx('num text-[17px] font-semibold', tone(r.status).text)}>
            {fmtAden(r.profit, { plus: true })} <span className="text-[13px]">({fmtPct(r.roiPct, { plus: true })})</span>
          </span>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
