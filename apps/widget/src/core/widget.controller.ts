import { SUPPORTED_LOCALES, type SupportedLocale } from '@kconnect/shared/constants';

export interface WidgetState {
  is_open: boolean;
  unread_count: number;
  is_online: boolean;
  ticket_id: string | null;
  locale: SupportedLocale;
}

type WidgetCommandHandler = (...args: unknown[]) => unknown;

export function resolveWidgetLocale(input?: string): SupportedLocale {
  if (input && (SUPPORTED_LOCALES as readonly string[]).includes(input)) {
    return input as SupportedLocale;
  }
  return 'vi';
}

export function createWidgetController(options?: { locale?: string }): {
  dispatch: (command: string, ...args: unknown[]) => unknown;
  getState: () => WidgetState;
} {
  let state: WidgetState = {
    is_open: false,
    unread_count: 0,
    is_online: true,
    ticket_id: null,
    locale: resolveWidgetLocale(options?.locale),
  };

  const handlers: Record<string, WidgetCommandHandler> = {
    open: () => {
      state = { ...state, is_open: true };
    },
    close: () => {
      state = { ...state, is_open: false };
    },
    toggle: () => {
      state = { ...state, is_open: !state.is_open };
    },
    getState: () => ({ ...state }),
  };

  const dispatch = (command: string, ...args: unknown[]): unknown => {
    const handler = handlers[command];
    return handler ? handler(...args) : undefined;
  };

  return {
    dispatch,
    getState: () => ({ ...state }),
  };
}
