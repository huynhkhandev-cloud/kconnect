import type { WidgetEventHandler, WidgetEventName } from '../widget-global.types';

export class WidgetEventEmitter {
  private readonly listeners = new Map<WidgetEventName, Set<WidgetEventHandler>>();

  on(event: WidgetEventName, handler: WidgetEventHandler): void {
    let bucket = this.listeners.get(event);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(event, bucket);
    }
    bucket.add(handler);
  }

  off(event: WidgetEventName, handler: WidgetEventHandler): void {
    const bucket = this.listeners.get(event);
    if (bucket) {
      bucket.delete(handler);
    }
  }

  emit(event: WidgetEventName, detail?: unknown): void {
    const bucket = this.listeners.get(event);
    if (bucket) {
      for (const handler of Array.from(bucket)) {
        try {
          handler(detail);
        } catch {
          // Never allow host-page callback errors to break the widget
        }
      }
    }

    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent(`kconnect:${event}`, { detail }));
      } catch {
        // Ignore environments without window CustomEvent dispatch
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
