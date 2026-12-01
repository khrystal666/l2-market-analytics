// Модели данных приложения. Все временные метки — UTC, миллисекунды (Date.getTime()).

export type ID = string;

export type Grade = 'NG' | 'D' | 'C' | 'B' | 'A' | 'S';
export const GRADES: Grade[] = ['NG', 'D', 'C', 'B', 'A', 'S'];

export interface Category {
  id: ID;
  name: string;
  builtin: boolean;
  order: number;
}

export interface Item {
  id: ID;
  name: string;
  categoryId: ID;
  grade?: Grade | null;
  /** Уровень (например, для Life Stone). */
  level?: number | null;
  /** Качество/разновидность (например, Mid-Grade). */
  variant?: string | null;
  /** Эмодзи/короткий текст или data:URL изображения. */
  icon?: string | null;
  /** Отслеживается (участвует во внесении цен и аналитике). */
  active: boolean;
  /** Избранное — закрепляется вверху таблиц и формы внесения. */
  favorite: boolean;
  archived: boolean;
  notes?: string;
  sortOrder: number;
  createdAt: number;
}

/**
 * Наблюдение рыночной цены. Пустые поля = null (НЕ ноль).
 * Цены — за единицу товара.
 */
export interface Observation {
  id: ID;
  itemId: ID;
  ts: number;
  /** Минимальная цена выставленного на продажу (ask). */
  sellMin: number | null;
  /** Максимальная цена скупки (bid). */
  buyMax: number | null;
  /** Средняя цена продажи (необяз.). */
  sellAvg?: number | null;
  /** Количество товара по минимальной цене продажи. */
  sellQty?: number | null;
  /** Количество товара в лучшей скупке. */
  buyQty?: number | null;
  /** Количество предложений на рынке. */
  offers?: number | null;
  comment?: string;
  /** demo-записи никогда не смешиваются с реальными при выключенном демо-режиме. */
  demo?: boolean;
  /** Откуда запись: ручной ввод, импорт CSV или партия со скриншотов. */
  source?: 'manual' | 'import' | 'screenshot';
  createdAt: number;
}

export type TradeSide = 'buy' | 'sell';

/** Реальная сделка пользователя (не наблюдение!). */
export interface Trade {
  id: ID;
  itemId: ID;
  ts: number;
  side: TradeSide;
  qty: number;
  price: number;
  /** Комиссия в адене (абсолютная). */
  fee: number;
  note?: string;
  /** Связь с выставленным лотом (если продажа закрыла лот). */
  listingId?: ID | null;
  demo?: boolean;
  createdAt: number;
}

export type ListingStatus = 'active' | 'sold' | 'cancelled';

/** Выставленный пользователем лот (личная лавка / аукцион). */
export interface Listing {
  id: ID;
  itemId: ID;
  listedAt: number;
  price: number;
  qty: number;
  status: ListingStatus;
  closedAt?: number | null;
  soldQty?: number | null;
  note?: string;
  demo?: boolean;
  createdAt: number;
}

export type EventType =
  | 'stage'
  | 'grade'
  | 'unseal'
  | 'attribute'
  | 'enchant'
  | 'skill_enchant'
  | 'lifestone'
  | 'coins'
  | 'npc'
  | 'rates'
  | 'game_event'
  | 'other';

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  stage: 'Открытие новой стадии',
  grade: 'Новый грейд экипировки',
  unseal: 'Открытие распечатки экипировки',
  attribute: 'Открытие системы атрибута',
  enchant: 'Доступность новых заточек',
  skill_enchant: 'Открытие заточки скиллов',
  lifestone: 'Новые уровни Life Stone',
  coins: 'Изменение получения COL / MEM Coin',
  npc: 'Изменение ассортимента NPC',
  rates: 'Изменение рейтов',
  game_event: 'Игровое событие',
  other: 'Другое',
};

export interface MarketEvent {
  id: ID;
  name: string;
  type: EventType;
  ts: number;
  description?: string;
  /** Граница экономической стадии: данные до неё по умолчанию исключаются из анализа. */
  stageBoundary: boolean;
  demo?: boolean;
  createdAt: number;
}

export type TimeZoneId = 'Europe/Rome' | 'America/Sao_Paulo' | 'UTC';
export const TIME_ZONES: { id: TimeZoneId; label: string; short: string }[] = [
  { id: 'Europe/Rome', label: 'Италия (Europe/Rome)', short: 'IT' },
  { id: 'America/Sao_Paulo', label: 'Бразилия (America/Sao_Paulo)', short: 'BR' },
  { id: 'UTC', label: 'UTC', short: 'UTC' },
];

export type AnalysisScope = 'stage' | 'all' | 'days';

export interface SignalThresholds {
  /** Цена ниже типичной цены покупки на X% → STRONG BUY. */
  strongBuyPct: number;
  /** Допуск над типичной ценой окна покупки для BUY, %. */
  buyTolerancePct: number;
  /** Цена >= целевой цены продажи минус X% → SELL. */
  sellTolerancePct: number;
  /** Цена выше целевой продажи на X% → STRONG SELL. */
  strongSellPct: number;
  /** Минимальная чистая наценка, при которой покупка имеет смысл, %. */
  minMarkupPct: number;
}

export interface Settings {
  timezone: TimeZoneId;
  theme: 'dark' | 'light';
  /** Комиссия при продаже, % от выручки. */
  salesFeePct: number;
  /** Торговый капитал (адена). */
  capital: number;
  /** Через сколько часов наблюдение считается устаревшим. */
  staleHours: number;
  /** Минимум наблюдений для рекомендаций. */
  minObservations: number;
  /** Минимум различных дней для рекомендаций. */
  minDays: number;
  /** Минимум полных торговых циклов для рекомендаций. */
  minCycles: number;
  /** Минимальный объём (шт.) по лучшей цене, ниже — сигнал ослабляется. */
  minVolume: number;
  thresholds: SignalThresholds;
  /** Максимальная длина окна покупки/продажи, ч (1–4). */
  maxWindowHours: number;
  /** Область анализа: текущая стадия / все данные / последние N дней. */
  analysisScope: AnalysisScope;
  analysisDays: number;
  /** Явное разрешение смешивать статистику разных стадий. */
  allowMixStages: boolean;
  demoMode: boolean;
  /** Ввод цен: текстовая клавиатура (k/kk) или цифровая (iPhone). */
  entryKeyboard: 'text' | 'decimal';
  /** Куда переводит Enter в таблице внесения. */
  enterMoves: 'down' | 'right';
  primeTimes: { eu: [number, number]; br: [number, number] };
  hypothesis: { buyHour: number; sellFrom: number; sellTo: number };
  lastBackupAt: number | null;
  /** Товары, активированные демо-режимом (деактивируются при его выключении). */
  demoActivatedItems: string[];
  /** Автоматически подхватывать партии цен со скриншотов (inbox.json на сайте). */
  inboxAutoImport: boolean;
  /** Уже обработанные партии входящих — повторно не импортируются. */
  inboxProcessed: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  timezone: 'Europe/Rome',
  theme: 'dark',
  salesFeePct: 0,
  capital: 0,
  staleHours: 3,
  minObservations: 12,
  minDays: 3,
  minCycles: 3,
  minVolume: 0,
  thresholds: {
    strongBuyPct: 8,
    buyTolerancePct: 1,
    sellTolerancePct: 1,
    strongSellPct: 8,
    minMarkupPct: 3,
  },
  maxWindowHours: 4,
  analysisScope: 'stage',
  analysisDays: 30,
  allowMixStages: false,
  demoMode: false,
  entryKeyboard: 'text',
  enterMoves: 'down',
  primeTimes: { eu: [19, 23], br: [19, 23] },
  hypothesis: { buyHour: 14, sellFrom: 3, sellTo: 4 },
  lastBackupAt: null,
  demoActivatedItems: [],
  inboxAutoImport: true,
  inboxProcessed: [],
};

export interface AppData {
  categories: Category[];
  items: Item[];
  observations: Observation[];
  trades: Trade[];
  listings: Listing[];
  events: MarketEvent[];
  settings: Settings;
}

export const SCHEMA_VERSION = 1;

export interface BackupFile {
  app: 'l2-market-analytics';
  schemaVersion: number;
  exportedAt: string;
  data: AppData;
}
