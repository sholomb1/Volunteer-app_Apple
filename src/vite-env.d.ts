/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv }

// C12 Aug 13 — vite.config define()s these from android/app/build.gradle.
declare const __APP_VERSION_CODE__: string;
declare const __APP_VERSION_NAME__: string;
declare const __IOS_VERSION_NAME__: string; // Dec 2: the iPhone app's version (Xcode MARKETING_VERSION)
declare const __BUILD_TIME__: string; // Oct 14 client
