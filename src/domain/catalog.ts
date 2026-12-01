import type { Category, Grade, Item } from './types';

// Стартовый каталог. Все товары создаются НЕАКТИВНЫМИ: пользователь сам включает
// то, что реально существует на текущей стадии сервера.

export const BUILTIN_CATEGORIES: Category[] = [
  { id: 'cat-currency', name: 'Валюта и монеты', builtin: true, order: 0 },
  { id: 'cat-enchant', name: 'Свитки заточки', builtin: true, order: 1 },
  { id: 'cat-lifestone', name: 'Life Stone', builtin: true, order: 2 },
  { id: 'cat-gemstone', name: 'Самоцветы', builtin: true, order: 3 },
  { id: 'cat-codex', name: 'Книги (Codex)', builtin: true, order: 4 },
  { id: 'cat-basic', name: 'Основные ресурсы', builtin: true, order: 5 },
  { id: 'cat-rare', name: 'Редкие ресурсы', builtin: true, order: 6 },
  { id: 'cat-key', name: 'Ключевые материалы', builtin: true, order: 7 },
  { id: 'cat-recipe', name: 'Рецепты', builtin: true, order: 8 },
  { id: 'cat-attr', name: 'Камни атрибута', builtin: true, order: 9 },
  { id: 'cat-weapon', name: 'Оружие', builtin: true, order: 10 },
  { id: 'cat-armor', name: 'Броня', builtin: true, order: 11 },
  { id: 'cat-jewel', name: 'Бижутерия', builtin: true, order: 12 },
  { id: 'cat-consum', name: 'Расходники', builtin: true, order: 13 },
  { id: 'cat-other', name: 'Прочее', builtin: true, order: 14 },
];

const ENCHANT_GRADES: Grade[] = ['D', 'C', 'B', 'A', 'S'];
export const LIFESTONE_QUALITIES = ['', 'Mid-Grade', 'High-Grade', 'Top-Grade'] as const;
export const LIFESTONE_LEVELS = [46, 49, 52, 55, 58, 61, 64, 67, 70, 76];

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function lifeStoneName(quality: string, level: number): string {
  return `${quality ? quality + ' ' : ''}Life Stone: Level ${level}`;
}

export function buildDefaultItems(now = Date.now()): Item[] {
  const items: Item[] = [];
  let order = 0;
  const add = (name: string, categoryId: string, extra: Partial<Item> = {}) => {
    items.push({
      id: 'itm-' + slug(name),
      name,
      categoryId,
      active: false,
      favorite: false,
      archived: false,
      sortOrder: order++,
      createdAt: now,
      icon: null,
      grade: null,
      level: null,
      variant: null,
      ...extra,
    });
  };

  add('Ancient Adena', 'cat-currency', { icon: '🪙' });
  add('Coin of Luck (COL)', 'cat-currency', { icon: '🍀' });
  add('MEM Coin', 'cat-currency', { icon: '💠' });

  const scrolls: [string, string][] = [
    ['Scroll: Enchant Weapon', 'Enchant Weapon'],
    ['Scroll: Enchant Armor', 'Enchant Armor'],
    ['Blessed Scroll: Enchant Weapon', 'Blessed Enchant Weapon'],
    ['Blessed Scroll: Enchant Armor', 'Blessed Enchant Armor'],
  ];
  for (const [base, variant] of scrolls) {
    for (const g of ENCHANT_GRADES) {
      add(`${base} (${g}-Grade)`, 'cat-enchant', { grade: g, variant, icon: '📜' });
    }
  }

  for (const g of ENCHANT_GRADES) add(`Gemstone ${g}`, 'cat-gemstone', { grade: g, variant: 'Gemstone', icon: '💎' });

  for (const q of LIFESTONE_QUALITIES) {
    for (const lvl of LIFESTONE_LEVELS) {
      add(lifeStoneName(q, lvl), 'cat-lifestone', { level: lvl, variant: q || 'Life Stone', icon: '🔮' });
    }
  }

  add("Giant's Codex", 'cat-codex', { icon: '📘' });
  add("Giant's Codex - Mastery", 'cat-codex', { icon: '📗' });

  return items;
}
