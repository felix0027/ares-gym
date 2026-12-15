const CACHE = 'ares-gym-v26';
const MEDIA = 'ares-media-v1';
const FILES = ['./', './index.html', './style.css', './app.js', './util.js', './extras.js', './features.js', './evolution.js', './fase3.js', './foods.js', './data.js', './supabase-config.js', './manifest.json', './icon.svg', './exercicios-pt.json'];
const MAX_MEDIA = 600;

// Sem skipWaiting automático: a versão nova fica "waiting" e o app mostra o
// aviso "Nova versão disponível". Ela só assume quando a pessoa toca em
// Atualizar (mensagem SKIP_WAITING abaixo) — nunca no meio de um treino.
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => c.add(f).catch(() => { })))));
});

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== MEDIA).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trimMedia() {
  const c = await caches.open(MEDIA);
  const keys = await c.keys();
  if (keys.length > MAX_MEDIA) await Promise.all(keys.slice(0, keys.length - MAX_MEDIA).map(k => c.delete(k)));
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Arquivos do próprio site: rede primeiro (pega atualizações) e cache se estiver offline.
  if (url.origin === location.origin) {
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)) }
        return res;
      }).catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
    );
    return;
  }

  // Biblioteca de exercícios (GitHub) e SDK do Supabase: usa o cache e atualiza em segundo plano.
  if (url.hostname === 'raw.githubusercontent.com' || url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(
      caches.open(MEDIA).then(async c => {
        const cached = await c.match(req);
        const net = fetch(req).then(res => {
          if (res && (res.ok || res.type === 'opaque')) { c.put(req, res.clone()).then(trimMedia) }
          return res;
        }).catch(() => cached);
        return cached || net;
      })
    );
  }
});
