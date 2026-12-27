import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';
import type { OutputChunk } from 'rollup';

// C12 Aug 13 — expose the APK versionCode + versionName as build-time
// constants. Read from android/app/build.gradle so bumping the Android
// version file is the single source of truth. Falls back to 0/dev when the
// gradle file isn't findable (e.g. running an isolated test build).
import fs from 'node:fs';
import path from 'node:path';
function readGradleVersion() {
  try {
    const src = fs.readFileSync(path.resolve('android/app/build.gradle'), 'utf8');
    const code = /versionCode\s+(\d+)/.exec(src)?.[1] ?? '0';
    const name = /versionName\s+"([^"]+)"/.exec(src)?.[1] ?? 'dev';
    return { code, name };
  } catch { return { code: '0', name: 'dev' }; }
}
const APP_VERSION = readGradleVersion();
// Dec 2 client: the iPhone app's own version (App Store "1.0.47"), from the Xcode project, so the iPhone
// banner can compare it with what the App Store has now.
function readIosVersion(): string {
  try {
    const src = fs.readFileSync(path.resolve('ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    return /MARKETING_VERSION = ([0-9.]+);/.exec(src)?.[1] ?? '';
  } catch { return ''; }
}
const IOS_VERSION = readIosVersion();

// Oct 25 client: What's new screenshots (public/whats-new/) stay out of the phone app build —
// they'd only make the app download bigger; the app loads them from the website when tapped.
function dropWhatsNewPicsInApp(): Plugin {
  let outDir = 'dist';
  return {
    name: 'zlz-drop-whats-new-pics',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      if (process.env.BUILD_TARGET !== 'cap') return;
      fs.rmSync(path.join(outDir, 'whats-new'), { recursive: true, force: true });
    },
  };
}

// Oct 14 client: publish version.json (app version + build time) next to index.html,
// i.e. /rescue/version.json on the site. The phone app reads it from the live site to
// tell drivers when a newer app is in the store (src/app-version-check.ts).
function versionJson(): Plugin {
  return {
    name: 'zlz-version-json',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({
          versionCode: Number(APP_VERSION.code) || 0,
          versionName: APP_VERSION.name,
          builtAt: new Date().toISOString(),
        }, null, 2) + '\n',
      });
    },
  };
}

// Dec 24 speed: the service worker pre-downloads only what the driver app, the store login and the
// kiosk need: the main file, what it loads up front, the screens it opens directly (not the office
// ones) and the whole kiosk. Office screens (Coordinator portal, and everything only it opens)
// load when opened and the worker keeps them then (src/push-sw.ts runtime cache).
const OFFICE_ROOTS = /[\\/]src[\\/](?:screens[\\/](?:CoordinatorPortal|AdminPickupDetail)|portal-sections|staff-invite)\.tsx$/;
const precacheKeep = new Set<string>();
function precachePlan(): Plugin {
  return {
    name: 'zlz-precache-plan',
    apply: 'build',
    generateBundle(_o, bundle) {
      const chunks = new Map<string, OutputChunk>();
      for (const f of Object.values(bundle)) if (f.type === 'chunk') chunks.set(f.fileName, f);
      const entry = [...chunks.values()].find((c) => c.isEntry && /index\.html$/.test(c.facadeModuleId ?? ''));
      if (!entry) return; // the service worker's own build
      precacheKeep.clear();
      // By the modules inside (a lazy screen's chunk often has no facadeModuleId).
      const office = (f: string) => !!chunks.get(f)?.moduleIds.some((m) => OFFICE_ROOTS.test(m));
      const kiosk = (f: string) => !office(f) && !!chunks.get(f)?.moduleIds.some((m) => /[\\/]src[\\/]kiosk[\\/]/.test(m));
      const add = (f: string) => {
        const c = chunks.get(f);
        if (!c || precacheKeep.has(f)) return;
        precacheKeep.add(f);
        for (const i of c.imports) add(i);
        for (const i of c.dynamicImports) if (kiosk(i)) add(i); // the kiosk works offline-ish: all of it
      };
      add(entry.fileName);
      for (const i of entry.dynamicImports) if (!office(i)) add(i);
      for (const f of chunks.keys()) if (kiosk(f)) add(f);
    },
  };
}

export default defineConfig({
  define: {
    __APP_VERSION_CODE__: JSON.stringify(APP_VERSION.code),
    __APP_VERSION_NAME__: JSON.stringify(APP_VERSION.name),
    __IOS_VERSION_NAME__: JSON.stringify(IOS_VERSION),
    // Oct 14 client: when this bundle was built (What's new shows unreleased items as live with this time on the live site).
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    versionJson(), // Oct 14 client
    dropWhatsNewPicsInApp(), // Oct 25 client
    precachePlan(), // Dec 24 speed
    VitePWA({
      // Oct 14 client: no service worker in the phone app build (BUILD_TARGET=cap):
      // the files are inside the app, and a SW there only risks serving stale files.
      disable: process.env.BUILD_TARGET === 'cap',
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      // Custom SW (src/push-sw.ts) adds a push event listener on top of the
      // workbox-generated precache. Required for Web Push API delivery.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'push-sw.ts',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Dec 24 speed: big pictures only the office uses (flyer / email pictures) or nothing uses
        // load when needed instead of on every install. App icons stay.
        globIgnores: ['**/node_modules/**/*', 'steady-van.png', 'dispatcher-desk.png', 'zlz-source.png', 'zlz-icon-mark.png', 'icon-options.png', 'whats-new/**'],
        manifestTransforms: [async (entries) => ({
          manifest: precacheKeep.size ? entries.filter((e) => !/^assets\/.+\.js$/.test(e.url) || precacheKeep.has(e.url)) : entries,
          warnings: [],
        })],
      },
      manifest: {
        name: "Zeh L'Zeh Rescue",
        short_name: "Zeh L'Zeh",
        description: "Rescue food. Help families.",
        theme_color: '#0f766e',     // teal-700, matches hero gradient
        background_color: '#0a0f1a',// near-black for splash
        display: 'standalone',
        orientation: 'portrait',
        start_url: process.env.BUILD_TARGET === 'host' ? '/' : '/rescue/',
        scope:     process.env.BUILD_TARGET === 'host' ? '/' : '/rescue/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  // Build targets:
  //   • default web → /rescue/  (served from staging.zehlzeh.org/rescue/)
  //   • cap (APK)   → ./        (Capacitor WebView, relative assets)
  //   • host        → /         (external static host: Firebase / Vercel / Netlify)
  base: process.env.BUILD_TARGET === 'cap'  ? './'
      : process.env.BUILD_TARGET === 'host' ? '/'
      : '/rescue/',
  server: { port: 5175, host: true },
  // Oct 11 client: speed — React + router + react-query in their own long-lived
  // chunk (changes rarely, stays cached across app updates); leaflet only with
  // the map screens. Everything else: Rollup's default split per lazy screen.
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|@remix-run|@tanstack)[\\/]/.test(id)) return 'react-vendor';
          if (/[\\/]node_modules[\\/]leaflet[\\/]/.test(id)) return 'leaflet';
          return undefined;
        },
      },
    },
  },
});
