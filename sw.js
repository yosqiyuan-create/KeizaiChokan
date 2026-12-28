/* 経済朝刊：画面の部品だけを保存する。記事（news.json）は app.js が保存する */
const VERSION = '1.0.2';
const CACHE = 'keizaichokan-v' + VERSION;
const SHELL = ['./', 'index.html', 'style.css', 'live.js', 'world.js', 'app.js', 'rules.json', 'manifest.webmanifest',
  'icons/icon192.png', 'icons/icon512.png', 'icons/apple180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('keizaichokan-v') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 「更新」が押された時だけ、新しい版に切り替える
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (/\/(version|news)\.json$/.test(url.pathname)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true }))
    .then(r => r || fetch(e.request)));
});
