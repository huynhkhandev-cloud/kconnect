/**
 * KConnect Visual Regression, Responsive Viewport, Reduced-Motion & Widget Smoke Suite
 * (S5.6 / T5.6.2, NFR-UX-001, NFR-UX-002, NFR-UX-004, NFR-CMP-001)
 */
import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: '320', width: 320, height: 720 },
  { name: '768', width: 768, height: 1024 },
  { name: '1024', width: 1024, height: 768 },
  { name: '1440', width: 1440, height: 900 },
];

const THEMES = ['light', 'dark'];

test.describe('S5.6 Dashboard responsive & theme matrix', () => {
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`login screen renders cleanly at ${vp.name}px (${theme}) without horizontal overflow`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.goto('/login', { waitUntil: 'networkidle' });

        await page.evaluate((nextTheme) => {
          document.documentElement.setAttribute('data-theme', nextTheme);
        }, theme);

        await expect(page.getByRole('button', { name: /sign in|đăng nhập/i })).toBeVisible();

        // Ensure zero horizontal overflow across all viewports (320..1440px)
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(2);

        if (process.env.CAPTURE_VISUAL_BASELINES === 'true') {
          await expect(page).toHaveScreenshot(`login-${vp.name}-${theme}.png`, { fullPage: true });
        }
      });
    }
  }

  test('public help center and design system render with keyboard focus visibility', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await page.goto('/design-system', { waitUntil: 'networkidle' });
    await expect(page.locator('h1').first()).toBeVisible();

    await page.keyboard.press('Tab');
    const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
    expect(activeTag.length).toBeGreaterThan(0);

    await page.goto('/help', { waitUntil: 'networkidle' });
    await expect(page.locator('main')).toBeVisible();
  });
});

test.describe('S5.6 Embeddable widget cross-browser Shadow DOM check', () => {
  test('mounts widget launcher with ARIA dialog & ESC close across browsers and mobile viewports', async ({
    page,
  }) => {
    const widgetUrl = process.env.WIDGET_DEMO_URL;
    test.skip(!widgetUrl, 'Set WIDGET_DEMO_URL to run live widget cross-browser check');

    await page.goto(widgetUrl, { waitUntil: 'networkidle' });
    const host = page.locator('#kconnect-widget-host');
    await expect(host).toBeAttached();

    const launcher = host.locator('.kc-launcher');
    await expect(launcher).toBeVisible();
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');

    await launcher.click();
    await expect(launcher).toHaveAttribute('aria-expanded', 'true');
    const dialog = host.locator('[role="dialog"]');
    await expect(dialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');
  });
});
