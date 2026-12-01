import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/icons';
import { Badge, Empty, Field, ItemIcon, Modal, PageHeader, Panel, Tabs, Toggle, confirmDialog, cx } from '../components/ui';
import { LIFESTONE_QUALITIES, lifeStoneName } from '../domain/catalog';
import { GRADES, type Grade, type Item } from '../domain/types';
import { fmtAge } from '../lib/time';
import { useNow } from '../state/hooks';
import { useStore } from '../state/store';

type Status = 'active' | 'all' | 'inactive' | 'fav' | 'archived';
type SortKey = 'order' | 'name' | 'obs' | 'last' | 'cat';

export function ItemsPage() {
  const items = useStore((s) => s.items);
  const cats = useStore((s) => s.categories);
  const obs = useStore((s) => s.observations);
  const demo = useStore((s) => s.settings.demoMode);
  const upsert = useStore((s) => s.upsert);
  const deleteItems = useStore((s) => s.deleteItems);
  const toast = useStore((s) => s.toast);
  const nav = useNavigate();
  const now = useNow();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState<Status>('all');
  const [sort, setSort] = useState<SortKey>('order');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<Item | 'new' | null>(null);
  const [gen, setGen] = useState(false);
  const [catMgr, setCatMgr] = useState(false);

  const stats = useMemo(() => {
    const m = new Map<string, { n: number; last: number }>();
    for (const o of obs) {
      if (!demo && o.demo) continue;
      const e = m.get(o.itemId) ?? { n: 0, last: 0 };
      e.n++;
      if (o.ts > e.last) e.last = o.ts;
      m.set(o.itemId, e);
    }
    return m;
  }, [obs, demo]);
  const catName = useMemo(() => new Map(cats.map((c) => [c.id, c.name])), [cats]);
  const catOrder = useMemo(() => new Map(cats.map((c) => [c.id, c.order])), [cats]);

  const list = useMemo(() => {
    const ql = q.toLowerCase();
    const f = items.filter((i) => {
      if (ql && !i.name.toLowerCase().includes(ql)) return false;
      if (cat && i.categoryId !== cat) return false;
      if (status === 'archived') return i.archived;
      if (i.archived) return false;
      if (status === 'active') return i.active;
      if (status === 'inactive') return !i.active;
      if (status === 'fav') return i.favorite;
      return true;
    });
    const cmp: Record<SortKey, (a: Item, b: Item) => number> = {
      order: (a, b) => Number(b.active) - Number(a.active) || Number(b.favorite) - Number(a.favorite) || (catOrder.get(a.categoryId) ?? 99) - (catOrder.get(b.categoryId) ?? 99) || a.sortOrder - b.sortOrder,
      name: (a, b) => a.name.localeCompare(b.name),
      obs: (a, b) => (stats.get(b.id)?.n ?? 0) - (stats.get(a.id)?.n ?? 0),
      last: (a, b) => (stats.get(b.id)?.last ?? 0) - (stats.get(a.id)?.last ?? 0),
      cat: (a, b) => (catOrder.get(a.categoryId) ?? 99) - (catOrder.get(b.categoryId) ?? 99) || a.name.localeCompare(b.name),
    };
    return f.sort(cmp[sort]);
  }, [items, q, cat, status, sort, stats, catOrder]);

  const patch = (it: Item, p: Partial<Item>) => upsert('items', [{ ...it, ...p }]);
  const bulk = async (p: Partial<Item>) => {
    await upsert('items', items.filter((i) => sel.has(i.id)).map((i) => ({ ...i, ...p })));
    toast(`Обновлено товаров: ${sel.size}`);
    setSel(new Set());
  };
  const del = async (ids: string[]) => {
    const withData = ids.reduce((s, id) => s + (stats.get(id)?.n ?? 0), 0);
    const ok = await confirmDialog({
      title: `Удалить ${ids.length} товар(ов)?`,
      text: withData
        ? `Вместе с товарами будут удалены ${withData} наблюдений, а также связанные сделки и лоты. Если хотите сохранить историю — используйте архивирование.`
        : 'Товары будут удалены.',
      danger: true,
      confirmLabel: 'Удалить',
    });
    if (!ok) return;
    await deleteItems(ids, true);
    setSel(new Set());
    toast('Удалено');
  };

  const activeCount = items.filter((i) => i.active && !i.archived).length;

  return (
    <>
      <PageHeader
        title="Товары"
        subtitle={`Отслеживается: ${activeCount} из ${items.filter((i) => !i.archived).length}. Включайте только товары, доступные на текущей стадии сервера.`}
        actions={
          <>
            <button className="btn" onClick={() => setCatMgr(true)}>
              Категории
            </button>
            <button className="btn" onClick={() => setGen(true)}>
              Генератор вариантов
            </button>
            <button className="btn btn-primary" onClick={() => setEdit('new')}>
              <Icon name="plus" /> Товар
            </button>
          </>
        }
      />
      <Panel
        bodyClass="p-0"
        title={
          <div className="flex flex-wrap items-center gap-2">
            <input className="inp h-7 w-52" placeholder="Поиск по названию…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="inp h-7 w-44" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">Все категории</option>
              {[...cats]
                .sort((a, b) => a.order - b.order)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <Tabs
              size="sm"
              value={status}
              onChange={setStatus}
              options={[
                { value: 'all', label: 'Все' },
                { value: 'active', label: 'Отслеживаемые' },
                { value: 'inactive', label: 'Выключенные' },
                { value: 'fav', label: '★' },
                { value: 'archived', label: 'Архив' },
              ]}
            />
            <select className="inp h-7 w-40" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} title="Сортировка">
              <option value="order">Порядок</option>
              <option value="name">По названию</option>
              <option value="cat">По категории</option>
              <option value="obs">По числу наблюдений</option>
              <option value="last">По последнему наблюдению</option>
            </select>
          </div>
        }
        actions={
          sel.size > 0 && (
            <>
              <span className="text-xs text-muted">Выбрано: {sel.size}</span>
              <button className="btn btn-sm" onClick={() => bulk({ active: true })}>
                Отслеживать
              </button>
              <button className="btn btn-sm" onClick={() => bulk({ active: false })}>
                Выключить
              </button>
              <button className="btn btn-sm" onClick={() => bulk({ archived: true, active: false })}>
                В архив
              </button>
              <button className="btn btn-sm btn-danger" onClick={() => del([...sel])}>
                Удалить
              </button>
            </>
          )
        }
      >
        {!list.length ? (
          <Empty title="Нет товаров по фильтру" />
        ) : (
          <div className="overflow-x-auto sm:max-h-[72vh] sm:overflow-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-8">
                    <input type="checkbox" checked={sel.size > 0 && sel.size === list.length} onChange={(e) => setSel(e.target.checked ? new Set(list.map((i) => i.id)) : new Set())} />
                  </th>
                  <th className="w-8">★</th>
                  <th>Название</th>
                  <th title="Отслеживать (участвует во внесении цен и аналитике)">
                    <span className="sm:hidden">Вкл.</span>
                    <span className="hidden sm:inline">Отслеживать</span>
                  </th>
                  <th className="hidden md:table-cell">Категория</th>
                  <th className="hidden md:table-cell">Грейд / ур.</th>
                  <th className="hidden text-right sm:table-cell">Наблюдений</th>
                  <th className="hidden text-right sm:table-cell">Последнее</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((it) => {
                  const st = stats.get(it.id);
                  return (
                    <tr key={it.id} className={cx(!it.active && 'opacity-60')}>
                      <td>
                        <input
                          type="checkbox"
                          checked={sel.has(it.id)}
                          onChange={(e) => {
                            const n = new Set(sel);
                            if (e.target.checked) n.add(it.id);
                            else n.delete(it.id);
                            setSel(n);
                          }}
                        />
                      </td>
                      <td>
                        <button onClick={() => patch(it, { favorite: !it.favorite })} title="Избранное (закрепляется вверху)" className={it.favorite ? 'text-warn' : 'text-muted hover:text-fg'}>
                          <Icon name="star" size={15} />
                        </button>
                      </td>
                      <td className="max-w-[52vw] sm:max-w-[320px]">
                        <button className="flex max-w-full items-center gap-2 text-left font-medium hover:text-accent" onClick={() => nav('/item/' + it.id)}>
                          <ItemIcon icon={it.icon} />
                          <span className="min-w-0">
                            <span className="block truncate">{it.name}</span>
                            <span className="block truncate text-2xs font-normal text-muted md:hidden">
                              {catName.get(it.categoryId) ?? '—'}
                              {st?.n ? ` · ${st.n} набл.` : ''}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td>{it.archived ? <Badge>архив</Badge> : <Toggle checked={it.active} onChange={(v) => patch(it, { active: v })} />}</td>
                      <td className="hidden text-muted md:table-cell">{catName.get(it.categoryId) ?? '—'}</td>
                      <td className="hidden text-muted md:table-cell">
                        {it.grade ?? ''}
                        {it.level ? ` · ${it.level}` : ''}
                        {!it.grade && !it.level && '—'}
                      </td>
                      <td className="hidden num text-right sm:table-cell">{st?.n ?? 0}</td>
                      <td className="hidden num text-right text-muted sm:table-cell">{st?.last ? fmtAge(now - st.last) : '—'}</td>
                      <td className="whitespace-nowrap text-right">
                        <button className="btn btn-ghost btn-sm" title="Редактировать" onClick={() => setEdit(it)}>
                          <Icon name="edit" size={14} />
                        </button>
                        <button className="btn btn-ghost btn-sm hidden sm:inline-flex" title={it.archived ? 'Вернуть из архива' : 'В архив'} onClick={() => patch(it, it.archived ? { archived: false } : { archived: true, active: false })}>
                          <Icon name="archive" size={14} />
                        </button>
                        <button className="btn btn-ghost btn-sm hidden text-down sm:inline-flex" title="Удалить" onClick={() => del([it.id])}>
                          <Icon name="trash" size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {edit && <ItemEditor item={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {gen && <VariantGenerator onClose={() => setGen(false)} />}
      {catMgr && <CategoryManager onClose={() => setCatMgr(false)} />}
    </>
  );
}

/** Уменьшает загруженное изображение до 64×64 и возвращает data:URL. */
function resizeImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(r.error);
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const ctx = c.getContext('2d')!;
        const s = Math.min(img.width, img.height);
        ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 64, 64);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      img.src = String(r.result);
    };
    r.readAsDataURL(file);
  });
}

function ItemEditor({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const cats = useStore((s) => s.categories);
  const items = useStore((s) => s.items);
  const upsert = useStore((s) => s.upsert);
  const addItem = useStore((s) => s.addItem);
  const toast = useStore((s) => s.toast);
  const [f, setF] = useState({
    name: item?.name ?? '',
    categoryId: item?.categoryId ?? 'cat-other',
    grade: (item?.grade ?? '') as Grade | '',
    level: item?.level ? String(item.level) : '',
    variant: item?.variant ?? '',
    icon: item?.icon ?? '',
    notes: item?.notes ?? '',
    active: item?.active ?? true,
  });
  const dup = items.some((i) => i.id !== item?.id && i.name.trim().toLowerCase() === f.name.trim().toLowerCase());
  const save = async () => {
    if (!f.name.trim() || dup) return;
    const p = { name: f.name.trim(), categoryId: f.categoryId, grade: f.grade || null, level: f.level ? Number(f.level) : null, variant: f.variant || null, icon: f.icon || null, notes: f.notes, active: f.active };
    if (item) await upsert('items', [{ ...item, ...p }]);
    else await addItem(p);
    toast(item ? 'Товар обновлён' : 'Товар добавлен');
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={item ? 'Редактирование товара' : 'Новый товар'}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!f.name.trim() || dup} onClick={save}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Название" className="col-span-2" hint={dup ? <span className="text-down">Товар с таким названием уже существует</span> : item ? `ID: ${item.id}` : 'ID будет создан автоматически'}>
          <input autoFocus className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Категория">
          <select className="inp" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            {[...cats]
              .sort((a, b) => a.order - b.order)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Грейд">
          <select className="inp" value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value as Grade })}>
            <option value="">—</option>
            {GRADES.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </Field>
        <Field label="Уровень">
          <input className="inp" inputMode="numeric" value={f.level} onChange={(e) => setF({ ...f, level: e.target.value.replace(/\D/g, '') })} />
        </Field>
        <Field label="Разновидность / качество">
          <input className="inp" value={f.variant} onChange={(e) => setF({ ...f, variant: e.target.value })} />
        </Field>
        <Field label="Иконка (эмодзи или изображение)" className="col-span-2">
          <div className="flex items-center gap-2">
            <ItemIcon icon={f.icon} size={28} />
            <input className="inp w-24" value={f.icon.startsWith('data:') ? '' : f.icon} placeholder="🔮" onChange={(e) => setF({ ...f, icon: e.target.value.slice(0, 8) })} />
            <label className="btn cursor-pointer">
              <Icon name="upload" /> Файл
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    try {
                      setF({ ...f, icon: await resizeImage(file) });
                    } catch (err) {
                      toast(String(err), 'err');
                    }
                  }
                }}
              />
            </label>
            {f.icon && (
              <button className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, icon: '' })}>
                Убрать
              </button>
            )}
          </div>
        </Field>
        <Field label="Заметки" className="col-span-2">
          <textarea className="inp h-16 py-1.5" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        <div className="col-span-2">
          <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="Отслеживать (участвует во внесении цен и аналитике)" />
        </div>
      </div>
    </Modal>
  );
}

function VariantGenerator({ onClose }: { onClose: () => void }) {
  const items = useStore((s) => s.items);
  const addItem = useStore((s) => s.addItem);
  const toast = useStore((s) => s.toast);
  const [kind, setKind] = useState<'lifestone' | 'graded'>('lifestone');
  const [levels, setLevels] = useState('80, 82, 84');
  const [qual, setQual] = useState<string[]>(['', 'Mid-Grade', 'High-Grade', 'Top-Grade']);
  const [base, setBase] = useState('Scroll: Enchant Weapon');
  const [grades, setGrades] = useState<Grade[]>(['S']);
  const [catId, setCatId] = useState('cat-enchant');
  const [active, setActive] = useState(true);
  const cats = useStore((s) => s.categories);

  const names: { name: string; extra: Partial<Item> }[] =
    kind === 'lifestone'
      ? levels
          .split(/[,\s]+/)
          .map(Number)
          .filter((n) => n > 0)
          .flatMap((lvl) => qual.map((q) => ({ name: lifeStoneName(q, lvl), extra: { level: lvl, variant: q || 'Life Stone', categoryId: 'cat-lifestone', icon: '🔮' } })))
      : grades.map((g) => ({ name: `${base} (${g}-Grade)`, extra: { grade: g, variant: base, categoryId: catId } }));
  const existing = new Set(items.map((i) => i.name.toLowerCase()));
  const fresh = names.filter((n) => !existing.has(n.name.toLowerCase()));

  const create = async () => {
    for (const n of fresh) await addItem({ name: n.name, categoryId: 'cat-other', ...n.extra, active });
    toast(`Создано товаров: ${fresh.length}`);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Генератор разновидностей"
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" disabled={!fresh.length} onClick={create}>
            Создать {fresh.length}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <Tabs value={kind} onChange={setKind} options={[{ value: 'lifestone', label: 'Life Stone (уровень × качество)' }, { value: 'graded', label: 'Товар × грейд' }]} />
        {kind === 'lifestone' ? (
          <>
            <Field label="Уровни через запятую">
              <input className="inp" value={levels} onChange={(e) => setLevels(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-3">
              {LIFESTONE_QUALITIES.map((q) => (
                <label key={q} className="flex items-center gap-1.5 text-[13px]">
                  <input type="checkbox" checked={qual.includes(q)} onChange={(e) => setQual(e.target.checked ? [...qual, q] : qual.filter((x) => x !== q))} />
                  {q || 'Обычный'}
                </label>
              ))}
            </div>
          </>
        ) : (
          <>
            <Field label="Базовое название">
              <input className="inp" value={base} onChange={(e) => setBase(e.target.value)} />
            </Field>
            <Field label="Категория">
              <select className="inp" value={catId} onChange={(e) => setCatId(e.target.value)}>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex flex-wrap gap-3">
              {GRADES.map((g) => (
                <label key={g} className="flex items-center gap-1.5 text-[13px]">
                  <input type="checkbox" checked={grades.includes(g)} onChange={(e) => setGrades(e.target.checked ? [...grades, g] : grades.filter((x) => x !== g))} />
                  {g}
                </label>
              ))}
            </div>
          </>
        )}
        <Toggle checked={active} onChange={setActive} label="Сразу отслеживать" />
        <div className="max-h-40 overflow-y-auto rounded border border-line p-2 text-xs">
          {names.map((n) => (
            <div key={n.name} className={existing.has(n.name.toLowerCase()) ? 'text-muted line-through' : ''}>
              {n.name}
            </div>
          ))}
          {!names.length && <span className="text-muted">Нет вариантов</span>}
        </div>
      </div>
    </Modal>
  );
}

function CategoryManager({ onClose }: { onClose: () => void }) {
  const cats = useStore((s) => s.categories);
  const items = useStore((s) => s.items);
  const upsert = useStore((s) => s.upsert);
  const addCategory = useStore((s) => s.addCategory);
  const deleteCategory = useStore((s) => s.deleteCategory);
  const [name, setName] = useState('');
  return (
    <Modal open onClose={onClose} title="Категории">
      <div className="mb-3 flex gap-2">
        <input className="inp" placeholder="Новая категория" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && (addCategory(name), setName(''))} />
        <button className="btn btn-primary" disabled={!name.trim()} onClick={() => (addCategory(name), setName(''))}>
          Добавить
        </button>
      </div>
      <div className="space-y-1">
        {[...cats]
          .sort((a, b) => a.order - b.order)
          .map((c) => (
            <div key={c.id} className="flex items-center gap-2">
              <input className="inp h-7" defaultValue={c.name} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && upsert('categories', [{ ...c, name: e.target.value.trim() }])} />
              <span className="w-10 text-right text-2xs text-muted">{items.filter((i) => i.categoryId === c.id).length}</span>
              {!c.builtin ? (
                <button
                  className="btn btn-ghost btn-sm text-down"
                  onClick={async () =>
                    (await confirmDialog({ title: `Удалить категорию «${c.name}»?`, text: 'Товары этой категории будут перенесены в «Прочее».', danger: true, confirmLabel: 'Удалить' })) && deleteCategory(c.id)
                  }
                >
                  <Icon name="trash" size={14} />
                </button>
              ) : (
                <span className="w-8" />
              )}
            </div>
          ))}
      </div>
    </Modal>
  );
}
