import { useState } from 'react';
import { currentStage } from '../analytics/series';
import { Icon } from '../components/icons';
import { Badge, Empty, Field, Modal, PageHeader, Panel, Toggle, confirmDialog } from '../components/ui';
import { EVENT_TYPE_LABELS, type EventType, type MarketEvent } from '../domain/types';
import { newId } from '../lib/id';
import { fmtDateTime, fromDateTimeInputs, toDateInput, toTimeInput } from '../lib/time';
import { useAppData } from '../state/hooks';
import { useStore } from '../state/store';

export function EventsPage() {
  const data = useAppData();
  const s = data.settings;
  const update = useStore((x) => x.updateSettings);
  const [edit, setEdit] = useState<MarketEvent | 'new' | null>(null);
  const list = [...data.events].sort((a, b) => b.ts - a.ts);
  const stage = currentStage(data.events, Date.now());
  return (
    <>
      <PageHeader
        title="Рыночные события"
        subtitle="Открытие стадий и контента меняет экономику. События отображаются на графиках; события-границы стадии отсекают старые данные из анализа."
        actions={
          <button className="btn btn-primary" onClick={() => setEdit('new')}>
            <Icon name="plus" /> Событие
          </button>
        }
      />
      <Panel className="mb-3">
        <div className="flex flex-wrap items-center gap-4 text-[13px]">
          <div>
            Текущая стадия: <b>{stage ? stage.name : 'не задана'}</b>
            {stage && <span className="text-muted"> с {fmtDateTime(stage.ts, s.timezone, true)}</span>}
          </div>
          <Toggle
            checked={s.allowMixStages}
            onChange={(v) => update({ allowMixStages: v })}
            label="Разрешить смешивать статистику разных стадий"
            title="По умолчанию данные до последней границы стадии исключаются из анализа"
          />
        </div>
      </Panel>
      <Panel bodyClass="p-0">
        {!list.length ? (
          <Empty title="Событий нет" icon="events">
            Добавьте, например, «Открытие стадии 2» с отметкой «граница стадии» — тогда анализ будет учитывать только новые данные.
          </Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Дата</th>
                <th>Название</th>
                <th>Тип</th>
                <th>Описание</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id}>
                  <td className="num">{fmtDateTime(e.ts, s.timezone, true)}</td>
                  <td className="font-medium">
                    {e.name} {e.stageBoundary && <Badge tone="down">граница стадии</Badge>} {e.demo && <Badge tone="warn">demo</Badge>}
                  </td>
                  <td className="text-muted">{EVENT_TYPE_LABELS[e.type]}</td>
                  <td className="max-w-[360px] truncate text-muted">{e.description}</td>
                  <td>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEdit(e)}>
                      <Icon name="edit" size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {edit && <EventEditor ev={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function EventEditor({ ev, onClose }: { ev: MarketEvent | null; onClose: () => void }) {
  const tz = useStore((x) => x.settings.timezone);
  const upsert = useStore((x) => x.upsert);
  const remove = useStore((x) => x.remove);
  const t0 = ev?.ts ?? Date.now();
  const [f, setF] = useState({ name: ev?.name ?? '', type: (ev?.type ?? 'stage') as EventType, date: toDateInput(t0, tz), time: toTimeInput(t0, tz), description: ev?.description ?? '', stageBoundary: ev?.stageBoundary ?? true });
  const ts = fromDateTimeInputs(f.date, f.time, tz);
  const ok = f.name.trim() && ts != null;
  const save = async () => {
    if (!ok) return;
    await upsert('events', [{ id: ev?.id ?? newId('e'), name: f.name.trim(), type: f.type, ts: ts!, description: f.description, stageBoundary: f.stageBoundary, demo: ev?.demo, createdAt: ev?.createdAt ?? Date.now() }]);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={ev ? 'Редактирование события' : 'Новое событие'}
      footer={
        <>
          {ev && (
            <button
              className="btn btn-danger mr-auto"
              onClick={async () => {
                if (await confirmDialog({ title: 'Удалить событие?', text: ev.stageBoundary ? 'Это граница стадии — после удаления период анализа изменится.' : 'Событие будет удалено.', danger: true, confirmLabel: 'Удалить' })) {
                  await remove('events', [ev.id]);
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
        <Field label="Название" className="col-span-2">
          <input autoFocus className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Открытие стадии 3: B-grade" />
        </Field>
        <Field label="Тип" className="col-span-2">
          <select className="inp" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as EventType, stageBoundary: e.target.value === 'stage' ? true : f.stageBoundary })}>
            {(Object.keys(EVENT_TYPE_LABELS) as EventType[]).map((t) => (
              <option key={t} value={t}>
                {EVENT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Дата (${tz})`}>
          <input type="date" className="inp" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Время">
          <input type="time" className="inp" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
        </Field>
        <Field label="Описание" className="col-span-2">
          <textarea className="inp h-20 py-1.5" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <div className="col-span-2">
          <Toggle checked={f.stageBoundary} onChange={(v) => setF({ ...f, stageBoundary: v })} label="Граница экономической стадии (данные до неё исключаются из анализа)" />
        </div>
      </div>
    </Modal>
  );
}
