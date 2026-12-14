export type QueuedWidgetCall = [command: string, ...args: unknown[]];

export interface KConnectGlobalFn {
  (command: string, ...args: unknown[]): unknown;
  q?: QueuedWidgetCall[];
  loaded?: boolean;
}

export interface KConnectWidgetSettings {
  channel_token?: string;
  locale?: string;
  position?: 'left' | 'right';
  requires_consent?: boolean;
  identity?: {
    external_id?: string;
    email?: string;
    name?: string;
    phone?: string;
    hash?: string;
    attributes?: Record<string, unknown>;
  };
}

declare global {
  interface Window {
    KConnect?: KConnectGlobalFn;
    kconnectSettings?: KConnectWidgetSettings;
  }
}
