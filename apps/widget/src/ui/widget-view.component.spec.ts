import { createWidgetController } from '../core/widget.controller';
import { appendSafeMessageContent } from './dom.util';
import { WidgetViewComponent } from './widget-view.component';

describe('FR-INT-003, NFR-UX-002 & T1.6.4/T1.6.7 Shadow DOM Widget UI, XSS safety & a11y', () => {
  afterEach(() => {
    document.body.textContent = '';
  });

  it('auto-links https URLs safely and blocks javascript: / HTML XSS payloads', () => {
    const el = document.createElement('div');
    appendSafeMessageContent(
      el,
      'Visit https://kconnect.example.com/help or <img src=x onerror=alert(1)> javascript:alert(2)',
    );

    expect(el.querySelectorAll('img')).toHaveLength(0);
    expect(el.querySelectorAll('script')).toHaveLength(0);
    const links = el.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.href).toBe('https://kconnect.example.com/help');
    expect(links[0]?.rel).toBe('noopener noreferrer nofollow');
    expect(links[0]?.target).toBe('_blank');
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('renders inside Shadow DOM with role=dialog, aria-live, ESC close, and safe text rendering', () => {
    const controller = createWidgetController({ locale: 'vi' });
    const view = new WidgetViewComponent(controller, document.body);
    const shadow = view.getShadowRoot();

    const launcher = shadow.querySelector<HTMLButtonElement>('.kc-launcher');
    const panel = shadow.querySelector<HTMLDivElement>('.kc-panel');
    const body = shadow.querySelector<HTMLDivElement>('.kc-body');

    expect(launcher).not.toBeNull();
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('aria-modal')).toBe('true');
    expect(body?.getAttribute('aria-live')).toBe('polite');
    expect(panel?.style.display).toBe('none');

    // Click launcher -> opens dialog
    launcher?.click();
    expect(panel?.style.display).toBe('flex');

    // Press ESC inside panel -> closes dialog
    panel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel?.style.display).toBe('none');
    expect(controller.getState().is_open).toBe(false);

    view.destroy();
    controller.destroy();
  });
});
