import { createWidgetController } from './core/widget.controller';
import { WidgetViewComponent } from './ui/widget-view.component';
import type { KConnectGlobalFn } from './widget-global.types';

declare const __WIDGET_API_URL__: string;

export { createWidgetController, resolveWidgetLocale } from './core/widget.controller';
export type { WidgetState } from './core/widget.controller';
export { WidgetViewComponent } from './ui/widget-view.component';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const queued = window.KConnect?.q ?? [];
  const defaultApiUrl =
    window.kconnectSettings?.api_url ??
    (typeof __WIDGET_API_URL__ === 'string' ? __WIDGET_API_URL__ : '');

  const controller = createWidgetController({
    apiBaseUrl: defaultApiUrl,
    locale: window.kconnectSettings?.locale,
  });

  const mountUi = (): void => {
    if (document.body) {
      new WidgetViewComponent(controller, document.body);
    }
  };

  if (document.body) {
    mountUi();
  } else {
    window.addEventListener('DOMContentLoaded', mountUi, { once: true });
  }

  const api: KConnectGlobalFn = (command: string, ...args: unknown[]) =>
    controller.dispatch(command, ...args);
  api.loaded = true;
  window.KConnect = api;

  if (window.kconnectSettings?.channel_token) {
    controller.dispatch('init', window.kconnectSettings);
  }

  for (const [command, ...args] of queued) {
    controller.dispatch(command, ...args);
  }
}
