import { createWidgetController } from './core/widget.controller';
import type { KConnectGlobalFn } from './widget-global.types';

export { createWidgetController, resolveWidgetLocale } from './core/widget.controller';
export type { WidgetState } from './core/widget.controller';

if (typeof window !== 'undefined') {
  const queued = window.KConnect?.q ?? [];
  const controller = createWidgetController({ locale: window.kconnectSettings?.locale });
  const api: KConnectGlobalFn = (command: string, ...args: unknown[]) =>
    controller.dispatch(command, ...args);
  api.loaded = true;
  window.KConnect = api;

  for (const [command, ...args] of queued) {
    controller.dispatch(command, ...args);
  }
}
