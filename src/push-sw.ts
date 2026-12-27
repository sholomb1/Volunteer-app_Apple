/// <reference lib="webworker" />
/**
 * Service worker — combines Workbox precache + a Web Push handler.
 *
 *   • Workbox: same precache/skipWaiting/clientsClaim behavior we had with
 *     generateSW. Defined via the injectManifest entry point.
 *   • Push handler: receives JSON {title, body, data} from the server, shows
 *     a system notification, and routes notification clicks back into the app.
 */
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Dec 24 speed: the pre-download is only what the driver app, store login and kiosk need
// (vite.config.ts precachePlan). Office screens and pictures load when first opened and are
// kept here (file names change with every build, so a kept copy is never stale).
registerRoute(
  ({ request, url, sameOrigin }) => sameOrigin && request.method === 'GET'
    && /\/assets\/[^/]+\.(?:js|css|woff2?)$/.test(url.pathname),
  new CacheFirst({ cacheName: 'zlz-assets', plugins: [new ExpirationPlugin({ maxEntries: 200, purgeOnQuotaError: true })] }),
);

// One-time hard purge for the 2026-07-06 broadcast/address rollout.
// Old service-worker versions were holding onto the pre-rollout assets and
// keeping "Broadcast" / red-dot chat / autocomplete / queue-now hidden from
// tabs that had already installed the PWA. On install, wipe every cache
// storage this scope owns so the browser refetches everything from the
// origin (which is what we already deployed).
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      // Oct 8: keep Workbox's precache — it's being filled during this same
      // install, and wiping it left the offline cache half-empty.
      const names = await caches.keys();
      await Promise.all(names.filter((n) => !n.startsWith('workbox-precache')).map((n) => caches.delete(n)));
    } catch {
      /* ignore */
    }
  })());
});

// After the new SW activates, force every open tab to reload so the fresh
// bundle actually mounts — otherwise a client that never reloads would keep
// running the old code even after the new SW takes control.
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of clients) {
      // Oct 8: never reload a kiosk mid drop-off; it picks up the new build on its next start-over.
      if ((c as WindowClient).url.includes('/kiosk/')) continue;
      try { (c as WindowClient).navigate?.((c as WindowClient).url); } catch { /* ignore */ }
    }
  })());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload: { title?: string; body?: string; data?: Record<string, string> } = {};
  try { payload = event.data.json(); } catch { payload = { title: 'Zeh L\'Zeh', body: event.data.text() }; }
  const title = payload.title || "Zeh L'Zeh";
  const options: NotificationOptions & { renotify?: boolean } = {
    body: payload.body || '',
    icon: '/rescue/icon-192.png',
    badge: '/rescue/icon-192.png',
    data: payload.data ?? {},
    tag: payload.data?.tag ?? payload.data?.type ?? 'zlz', // Oct 11 client: each office alert its own notification
    renotify: true,
  };
  // Oct 11 client: alerts clear themselves — an office alert push carries the ids of alerts
  // that were handled since (resolved=1,2,3); close those pop-ups first, then show the new one.
  const resolved = String(payload.data?.resolved ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  event.waitUntil((async () => {
    if (resolved.length) {
      try {
        const tags = new Set(resolved.map((id) => `office_alert_${id}`));
        for (const n of await self.registration.getNotifications()) if (n.tag && tags.has(n.tag)) n.close();
      } catch { /* ignore */ }
    }
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification.data ?? {}) as Record<string, string>;
  // Oct 29 client: "update ready" push carries a full store link -- open it as-is.
  if (data.type === 'app_update' && /^https:\/\//.test(data.url ?? '')) {
    event.waitUntil(self.clients.openWindow ? self.clients.openWindow(data.url).then(() => undefined) : Promise.resolve());
    return;
  }
  const target = data.url ? `/rescue${data.url.startsWith('/') ? data.url : '/' + data.url}` : '/rescue/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if ('focus' in c) {
        try { (c as WindowClient).navigate?.(target); } catch { /* ignore */ }
        return (c as WindowClient).focus();
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
