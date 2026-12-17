// Service worker MEM Trading Calculator: калькулятор открывается с экрана «Домой» и без интернета.
// Регистрируется со scope «mem.html», поэтому основное приложение (index.html) не затрагивает.
//
// Страница — «сначала сеть» (с ожиданием не дольше 3 с), чтобы после публикации сразу
// открывалась новая версия; при отсутствии сети — сохранённая копия.
// Скрипты и стили имеют хеш в имени и не меняются — берутся из кэша.
// Список файлов берётся из самой страницы, файлы прежних версий удаляются.

const CACHE = 'memcalc-v1';
const PAGE = new URL('./mem.html', self.location).href;
const STATIC = ['./mem.webmanifest', './mem-icon-180.png', './mem-icon-192.png', './mem-icon-512.png'].map((u) => new URL(u, self.location).href);
const NETWORK_TIMEOUT = 3000;

/** Ресурсы, на которые ссылается страница: ./assets/*.js, *.css и т.п. */
function assetsOf(html) {
  const urls = new Set();
  for (const m of html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)) urls.add(new URL(m[1], PAGE).href);
  return [...urls];
}

/** Сохраняет страницу и её ресурсы, удаляет ресурсы прежних версий. */
async function store(pageResponse) {
  const cache = await caches.open(CACHE);
  const html = await pageResponse.clone().text();
  const assets = assetsOf(html);
  const missing = [];
  for (const url of assets) if (!(await cache.match(url))) missing.push(url);
  await cache.addAll(missing);
  await cache.put(PAGE, pageResponse);
  const keep = new Set([PAGE, ...STATIC, ...assets]);
  for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const res = await fetch(PAGE, { cache: 'no-cache' });
      if (!res.ok) throw new Error('mem.html: ' + res.status);
      await store(res);
      const cache = await caches.open(CACHE);
      await Promise.all(STATIC.map((u) => cache.add(u).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('memcalc-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function page(event) {
  // Запрос навигации нельзя пересоздать с параметрами, поэтому страница запрашивается по адресу.
  const network = fetch(PAGE, { cache: 'no-cache' });
  // Кэш обновляется в фоне и доводится до конца, даже если ответ уже отдан из кэша.
  event.waitUntil(network.then((res) => (res.ok && res.type === 'basic' ? store(res.clone()) : undefined)).catch(() => undefined));
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT, null));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch {
    /* нет сети */
  }
  const cached = await caches.match(PAGE);
  return cached || network;
}

async function asset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    const cache = await caches.open(CACHE);
    await cache.put(request, res.clone());
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    if (url.pathname === new URL(PAGE).pathname) event.respondWith(page(event));
    return;
  }
  if (url.pathname.includes('/assets/') || STATIC.includes(url.href)) event.respondWith(asset(request));
});
