// Runs beside the page. On a phone it keeps the page's own files, so the app opens without the Mac too. No chat is ever kept.
// The server puts BUILD and KEEP in front: which version this is, and which files to keep. On the Mac it keeps none. It also fills in the app's name.
const NAME = `page-${BUILD}`;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(keep());
});
async function keep() {
  if (!KEEP.length) return;
  const files = await Promise.all(KEEP.map(async (path) => {
    const answer = await fetch(path, { cache: 'no-store' });
    if (!answer.ok) throw new Error(path);
    // Read right away. A browser allows few connections at once, and an answer that nobody reads keeps one.
    return [path, await answer.blob(), answer.headers];
  }));
  // All of one version or none. The app may have been restarted with another one just now.
  if (!(await files.find(([path]) => path === '/')[1].text()).includes(`data-build="${BUILD}"`)) throw new Error('not this version');
  const cache = await caches.open(NAME);
  await Promise.all(files.map(([path, body, headers]) => cache.put(path, new Response(body, { headers }))));
}
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== NAME) await caches.delete(name);
  await self.clients.claim();
})()));

// An alert, in the form that newer iPhones also understand by themselves. Every push has to show something.
self.addEventListener('push', (e) => {
  let alert = { title: '{{app}}', navigate: '/' };
  try {
    alert = e.data.json().notification;
  } catch {}
  const { title, body, tag, lang, dir, navigate } = alert;
  e.waitUntil(self.registration.showNotification(title, { body, tag, lang, dir, data: navigate, icon: '/icon-192.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(lead(e.notification.data ?? '/'));
});
/** An open page goes there itself. Without one, a new one opens. */
async function lead(to) {
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const page = pages.find((one) => one.focused) ?? pages.find((one) => one.visibilityState === 'visible') ?? pages[0];
  if (!page) return self.clients.openWindow(to);
  page.postMessage({ lead: new URL(to, location.origin).hash });
  await page.focus().catch(() => {});
}

self.addEventListener('fetch', (e) => {
  const { pathname, origin } = new URL(e.request.url);
  if (e.request.method !== 'GET' || origin !== location.origin || !KEEP.includes(pathname)) return;
  e.respondWith(caches.open(NAME).then((cache) => cache.match(pathname)).then((kept) => kept ?? fetch(e.request)));
});
