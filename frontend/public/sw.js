// 钱途 PWA Service Worker
// 策略：API 一律走网络不缓存；页面导航网络优先、离线回退缓存；静态资源 stale-while-revalidate。
// 更新策略：新版本 install 后不自动接管，等页面提示用户确认后再激活，避免"没提示就更新"。
const CACHE_VERSION = 'v2';
const OFFLINE_NAV = '/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll([OFFLINE_NAV]))
  );
  // 不再自动 skipWaiting：等前端提示用户后再激活
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  // 保留 claim：收到 SKIP_WAITING 激活后接管页面，前端才能收到 controllerchange 并刷新。
  // 首次安装时没有旧 worker，installed 会自动 activate，同样靠 claim 接管。
  self.clients.claim();
});

// 前端点击"刷新到新版"时发消息，让等待中的 worker 立即激活
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // 接口请求：不缓存，保证账单/预算/提醒等数据实时
  if (url.pathname.startsWith('/api/')) return;

  // 页面导航：网络优先，离线时回退到缓存的入口页
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(OFFLINE_NAV, copy));
          return res;
        })
        .catch(() => caches.match(OFFLINE_NAV))
    );
    return;
  }

  // 静态资源：stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && url.origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
