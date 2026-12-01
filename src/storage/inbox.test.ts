import { describe, expect, it } from 'vitest';
import { buildDefaultItems } from '../domain/catalog';
import type { Observation } from '../domain/types';
import { mergeInbox, parseInbox, type InboxFile } from './inbox';

const items = buildDefaultItems(0);
const col = items.find((i) => i.name === 'Coin of Luck (COL)')!;
const T = Date.UTC(2026, 11, 1, 20, 30);

const file = (batches: InboxFile['batches']): InboxFile => ({ version: 1, batches });
const o = (id: string, itemId: string, itemName: string, ts = T, sellMin: number | null = 100) => ({ id, itemId, itemName, ts, sellMin, buyMax: null });

describe('inbox merge', () => {
  it('imports a new batch once, activating the item', () => {
    const f = file([{ id: 'b1', createdAt: 1, observations: [o('b1-0', col.id, col.name)] }]);
    const r = mergeInbox(f, items, [], [], 5);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0].source).toBe('screenshot');
    expect(r.processedBatchIds).toEqual(['b1']);
    expect(r.activatedNames).toEqual([col.name]);
    expect(r.items.find((i) => i.id === col.id)!.active).toBe(true);
    // повторная проверка с уже обработанной партией ничего не добавляет (удалённое не вернётся)
    const again = mergeInbox(f, items, [], ['b1'], 6);
    expect(again.observations).toHaveLength(0);
    expect(again.processedBatchIds).toEqual([]);
  });

  it('skips duplicates by item + minute and by id', () => {
    const existing: Observation[] = [{ id: 'x', itemId: col.id, ts: T + 20_000, sellMin: 1, buyMax: null, createdAt: 0 }];
    const f = file([{ id: 'b2', createdAt: 1, observations: [o('b2-0', col.id, col.name)] }]);
    const r = mergeInbox(f, items, existing, [], 5);
    expect(r.observations).toHaveLength(0);
    expect(r.duplicates).toBe(1);
    expect(r.processedBatchIds).toEqual(['b2']);
  });

  it('matches by name when id differs and creates unknown items', () => {
    const f = file([
      {
        id: 'b3',
        createdAt: 1,
        observations: [o('b3-0', 'something-else', 'coin of luck (col)'), o('b3-1', 'itm-new-thing', 'New Thing')],
      },
    ]);
    const r = mergeInbox(f, items, [], [], 5);
    expect(r.observations.map((x) => x.itemId)).toEqual([col.id, 'itm-new-thing']);
    expect(r.createdNames).toEqual(['New Thing']);
  });

  it('parseInbox drops malformed records and keeps empty price as null', () => {
    const p = parseInbox({ version: 1, batches: [{ id: 'b', createdAt: 1, observations: [{ id: 'a', itemId: 'i', ts: 1, sellMin: null, buyMax: 5 }, { id: 'bad' }, { id: 'c', itemId: 'i', ts: 2 }] }] })!;
    expect(p.batches[0].observations).toHaveLength(1);
    expect(p.batches[0].observations[0].sellMin).toBeNull();
    expect(parseInbox({ foo: 1 })).toBeNull();
  });
});
