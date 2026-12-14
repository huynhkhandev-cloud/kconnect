import type { KConnectGlobalFn, QueuedWidgetCall } from '../widget-global.types';

declare const __WIDGET_CDN_BASE__: string;
declare const __WIDGET_DEFAULT_ENTRY__: string;

const DEFAULT_ENTRY = typeof __WIDGET_DEFAULT_ENTRY__ === 'string' ? __WIDGET_DEFAULT_ENTRY__ : '';

function resolveBaseUrl(): string {
  if (typeof __WIDGET_CDN_BASE__ === 'string' && __WIDGET_CDN_BASE__.length > 0) {
    return __WIDGET_CDN_BASE__.replace(/\/+$/, '');
  }
  const currentScript = document.currentScript as HTMLScriptElement | null;
  if (currentScript?.src) {
    return currentScript.src.replace(/\/[^/]+$/, '');
  }
  return '';
}

function loadMainBundle(baseUrl: string): void {
  const injectScript = (entryFile: string): void => {
    const script = document.createElement('script');
    script.async = true;
    script.src = baseUrl ? `${baseUrl}/${entryFile}` : entryFile;
    document.head.appendChild(script);
  };

  const manifestUrl = baseUrl ? `${baseUrl}/manifest.json` : 'manifest.json';
  fetch(manifestUrl)
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest: { entry?: string } | null) => {
      injectScript(manifest?.entry ?? DEFAULT_ENTRY);
    })
    .catch(() => {
      if (DEFAULT_ENTRY) {
        injectScript(DEFAULT_ENTRY);
      }
    });
}

(function initLoader(): void {
  if (window.KConnect?.loaded) {
    return;
  }

  const queue: QueuedWidgetCall[] = window.KConnect?.q ?? [];
  const stub: KConnectGlobalFn = (command: string, ...args: unknown[]) => {
    queue.push([command, ...args]);
  };
  stub.q = queue;
  stub.loaded = false;
  window.KConnect = stub;

  const baseUrl = resolveBaseUrl();
  const scheduleLoad = (): void => {
    loadMainBundle(baseUrl);
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(scheduleLoad);
  } else if (document.readyState === 'complete') {
    setTimeout(scheduleLoad, 0);
  } else {
    window.addEventListener('load', scheduleLoad, { once: true });
  }
})();
