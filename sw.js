// Lưu đệm phần vỏ app để mở được khi không có mạng. Không bao giờ lưu đệm gọi GitHub.
const PHIEN_BAN = 'nt-v10';
const VO = ['./', 'index.html', 'app.css', 'fonts.css', 'app.js', 'db.js', 'gh.js', 'chia.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'fonts/bvp-400-latin.woff2', 'fonts/bvp-400-vietnamese.woff2', 'fonts/bvp-500-latin.woff2', 'fonts/bvp-500-vietnamese.woff2',
  'fonts/bvp-600-latin.woff2', 'fonts/bvp-600-vietnamese.woff2', 'fonts/bvp-700-latin.woff2', 'fonts/bvp-700-vietnamese.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(PHIEN_BAN).then(c => c.addAll(VO)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== PHIEN_BAN).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Mạng trước để luôn có bản mới; mất mạng thì dùng bản đã lưu.
  e.respondWith(
    // no-cache: luôn hỏi lại GitHub Pages xem có bản mới không (Pages giữ bản cũ tới 10 phút).
    fetch(e.request, { cache: 'no-cache' }).then(r => {
      if (r.ok) { const sao = r.clone(); caches.open(PHIEN_BAN).then(c => c.put(e.request, sao)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
