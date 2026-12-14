import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { AppProviders } from '@/components/providers/AppProviders';
import { ComponentGallery } from './ComponentGallery';

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: jest.fn(),
    push: jest.fn(),
  }),
  usePathname: () => '/design-system',
}));

describe('NFR-UX-003 / T0.8.1 & T0.8.2 Design tokens, theming, and accessible base UI components', () => {
  it('renders component gallery with zero serious or critical axe violations in both light and dark themes', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AppProviders initialLocale="en">
        <ComponentGallery />
      </AppProviders>,
    );

    expect(
      screen.getByRole('heading', { name: /Warm Slate Workbench Primitives/i }),
    ).toBeInTheDocument();

    // Verify light theme accessibility
    const lightResults = await axe.run(container, {
      rules: {
        // jsdom does not compute visual CSS colors for color-contrast
        'color-contrast': { enabled: false },
      },
    });
    const seriousLight = lightResults.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(seriousLight).toEqual([]);

    // Toggle to dark theme and re-verify
    const themeToggle = screen.getByRole('button', { name: /toggle light\/dark theme/i });
    await user.click(themeToggle);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    const darkResults = await axe.run(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    const seriousDark = darkResults.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(seriousDark).toEqual([]);

    // Trigger toast feedback
    await user.click(screen.getByRole('button', { name: /trigger toast/i }));
    expect(screen.getByText('Ticket claimed')).toBeInTheDocument();
  });
});
