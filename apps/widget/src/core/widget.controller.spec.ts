import { createWidgetController, resolveWidgetLocale } from './widget.controller';

describe('FR-INT-003 widget controller skeleton', () => {
  it('resolves supported locales and falls back to vi', () => {
    expect(resolveWidgetLocale('en')).toBe('en');
    expect(resolveWidgetLocale('vi')).toBe('vi');
    expect(resolveWidgetLocale('fr')).toBe('vi');
    expect(resolveWidgetLocale(undefined)).toBe('vi');
  });

  it('opens, closes, toggles, and exposes state snapshots', () => {
    const controller = createWidgetController({ locale: 'en' });
    expect(controller.getState()).toEqual({
      is_open: false,
      unread_count: 0,
      is_online: true,
      ticket_id: null,
      locale: 'en',
    });

    controller.dispatch('open');
    expect(controller.getState().is_open).toBe(true);

    controller.dispatch('close');
    expect(controller.getState().is_open).toBe(false);

    controller.dispatch('toggle');
    expect(controller.getState().is_open).toBe(true);
    expect(controller.dispatch('getState')).toEqual(controller.getState());
    expect(controller.dispatch('unknownCommand')).toBeUndefined();
  });
});
