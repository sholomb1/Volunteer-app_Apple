/**
 * Dec 24 speed: react-query's "is the app in front?" signal. Timed refreshes (refetchInterval) skip
 * while it is false, and lists with refetchOnWindowFocus refresh as soon as it turns true again.
 * Web: the tab's visibilitychange (react-query's default). Phone app (Capacitor): also the
 * native pause / resume events and, when the App plugin is in the build, appStateChange, since
 * visibilitychange is not reliable inside the app's WebView.
 */
import { focusManager } from '@tanstack/react-query';

focusManager.setEventListener((handleFocus) => {
  if (typeof document === 'undefined') return undefined;
  const onVis = () => handleFocus(document.visibilityState !== 'hidden');
  const onPause = () => handleFocus(false);
  const onResume = () => handleFocus(true);
  document.addEventListener('visibilitychange', onVis, false);
  document.addEventListener('pause', onPause, false);
  document.addEventListener('resume', onResume, false);
  let handle: { remove?: () => unknown } | null = null;
  let gone = false;
  try {
    const cap = (window as any).Capacitor;
    const AppPlugin = cap?.isNativePlatform?.() === true ? cap?.Plugins?.App : null;
    if (AppPlugin?.addListener) {
      void Promise.resolve(AppPlugin.addListener('appStateChange', (st: any) => handleFocus(!!st?.isActive)))
        .then((h: any) => { if (gone) h?.remove?.(); else handle = h; })
        .catch(() => { /* no App plugin */ });
    }
  } catch { /* web */ }
  return () => {
    gone = true;
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('pause', onPause);
    document.removeEventListener('resume', onResume);
    try { handle?.remove?.(); } catch { /* ignore */ }
  };
});
