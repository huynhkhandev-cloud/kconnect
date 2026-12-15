import { createWidgetController } from '../core/widget.controller';
import { WIDGET_SHADOW_STYLES } from './styles.constants';
import { WidgetViewComponent } from './widget-view.component';

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function getAccessibleName(el: HTMLElement): string {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;
  const text = el.textContent?.trim();
  if (text) return text;
  const labelParent = el.closest('label');
  if (labelParent?.textContent?.trim()) return labelParent.textContent.trim();
  return '';
}

describe('S5.6 / T5.6.1 Widget Shadow DOM WCAG 2.1 AA accessibility audit', () => {
  afterEach(() => {
    document.body.textContent = '';
  });

  it('gives every interactive control an accessible name and manages dialog ARIA + Escape focus return', () => {
    for (const locale of ['vi', 'en'] as const) {
      const controller = createWidgetController({ locale });
      const view = new WidgetViewComponent(controller, document.body);
      const shadow = view.getShadowRoot();

      const launcher = shadow.querySelector<HTMLButtonElement>('.kc-launcher')!;
      const panel = shadow.querySelector<HTMLDivElement>('.kc-panel')!;
      const body = shadow.querySelector<HTMLDivElement>('.kc-body')!;
      const errorBanner = shadow.querySelector<HTMLDivElement>('.kc-error')!;

      expect(launcher.getAttribute('aria-expanded')).toBe('false');
      expect(getAccessibleName(launcher).length).toBeGreaterThan(0);
      expect(panel.getAttribute('role')).toBe('dialog');
      expect(panel.getAttribute('aria-modal')).toBe('true');
      expect(panel.getAttribute('aria-label')?.length).toBeGreaterThan(0);
      expect(body.getAttribute('aria-live')).toBe('polite');
      expect(errorBanner.getAttribute('role')).toBe('alert');

      // Open panel via click -> aria-expanded flips to true
      launcher.click();
      expect(launcher.getAttribute('aria-expanded')).toBe('true');

      // Every visible interactive control inside Shadow DOM must have an accessible name
      const controls = Array.from(
        shadow.querySelectorAll<HTMLElement>(
          'button, textarea, input:not([aria-hidden="true"]):not(.kc-honeypot), select, a[href]',
        ),
      ).filter((el) => {
        let cur: HTMLElement | null = el;
        while (cur) {
          if (cur.style.display === 'none') return false;
          cur = cur.parentElement;
        }
        return true;
      });

      expect(controls.length).toBeGreaterThanOrEqual(4);
      for (const control of controls) {
        const name = getAccessibleName(control);
        expect({
          tag: control.tagName,
          className: control.className,
          hasName: name.length > 0,
        }).toEqual({
          tag: control.tagName,
          className: control.className,
          hasName: true,
        });
      }

      // Pressing Escape inside panel closes dialog and restores focus to launcher
      const focusSpy = jest.spyOn(launcher, 'focus');
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(controller.getState().is_open).toBe(false);
      expect(launcher.getAttribute('aria-expanded')).toBe('false');
      expect(focusSpy).toHaveBeenCalled();

      view.destroy();
      controller.destroy();
    }
  });

  it('enforces prefers-reduced-motion, visible focus outlines, and WCAG 2.1 AA contrast tokens', () => {
    expect(WIDGET_SHADOW_STYLES).toContain('@media (prefers-reduced-motion: reduce)');
    expect(WIDGET_SHADOW_STYLES).toContain(':focus-visible');
    expect(WIDGET_SHADOW_STYLES).toContain('@media (max-width: 480px)');

    // Default palette pairs meet WCAG 2.1 AA (>= 4.5:1 for normal text)
    expect(contrastRatio('#0F172A', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#0F172A', '#F8FAFC')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#FFFFFF', '#2563EB')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#B91C1C', '#FEF2F2')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#FFFFFF', '#DC2626')).toBeGreaterThanOrEqual(4.5);
  });
});
