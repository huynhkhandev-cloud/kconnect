# KConnect Accessibility (WCAG 2.1 AA) & Cross-Browser Verification (S5.6)

This document records the automated accessibility audits, keyboard-only verification, contrast compliance, reduced-motion behavior, and cross-browser responsive matrix fulfilling `NFR-UX-001`, `NFR-UX-002`, `NFR-UX-004`, and `NFR-CMP-001` (`docs/13-testing.md §7`).

## 1. Automated WCAG 2.1 AA Audits (`T5.6.1`)

| Surface | Test Suite | Checks Enforced | Result |
| --- | --- | --- | --- |
| Dashboard Design System | `apps/dashboard/src/components/ui/ComponentGallery.test.tsx` | `axe-core` zero serious/critical violations in Light & Dark themes | PASS |
| Dashboard Core Flows (`LoginForm`, `AppShell`, `InboxWorkbench`) | `apps/dashboard/src/components/ui/AccessibilityAudit.test.tsx` | `axe-core` WCAG 2.1 A/AA rules in Light & Dark themes, ARIA landmarks (`nav`, `main`), keyboard `Tab` focus flow, programmatic WCAG AA `>= 4.5:1` contrast verification across all `tokens.css` light & dark text/semantic pairs, `@media (prefers-reduced-motion: reduce)` | PASS |
| Embeddable Shadow DOM Widget | `apps/widget/src/ui/widget-a11y.spec.ts` | `role="dialog"`, `aria-modal="true"`, `aria-live="polite"`, `role="alert"`, `aria-expanded`, non-empty accessible names for every visible control in `vi` & `en`, `Escape` close returning focus to launcher, focus trap, `prefers-reduced-motion`, WCAG AA `>= 4.5:1` contrast on widget palette | PASS |

### Accessibility Findings Remediated in S5.6
- `apps/dashboard/src/features/tickets/components/InboxWorkbench.tsx`:
  - Remediated critical `axe-core` WCAG 4.1.2 `label` violation on hidden `<input type="file">` by adding `aria-label="Attach file"`, `aria-hidden="true"`, and `tabIndex={-1}`.
- `apps/widget/src/ui/widget-view.component.ts`:
  - Added localized `aria-label` (`dict.closeLabel`) to the Shadow DOM dialog close button (`✕`).
  - Added localized `aria-label` (`dict.messageLabel`) to the message composer `<textarea>` in addition to `placeholder`.
  - Marked the visually hidden `<input type="file">` with `aria-hidden="true"` and `tabIndex = -1`.

## 2. Cross-Browser & Visual Regression Matrix (`T5.6.2`)

Configured in `ops/e2e/playwright.config.mjs`, `ops/e2e/smoke-visual-a11y.spec.mjs`, and `.github/workflows/visual-e2e.yml`:

| Browser / Device Profile | Viewports Tested | Themes | Reduced Motion | Widget Shadow DOM |
| --- | --- | --- | --- | --- |
| Desktop Chromium | 320, 768, 1024, 1440px | Light & Dark | `reduce` | Launcher, `role="dialog"`, `Escape` |
| Desktop Firefox | 320, 768, 1024, 1440px | Light & Dark | `reduce` | Launcher, `role="dialog"`, `Escape` |
| Desktop WebKit (Safari) | 320, 768, 1024, 1440px | Light & Dark | `reduce` | Launcher, `role="dialog"`, `Escape` |
| Mobile Chrome (Pixel 7) | 320, 768, 1024, 1440px | Light & Dark | `reduce` | Full-screen mobile dialog (`max-width: 480px`) |
| Mobile Safari (iPhone 14) | 320, 768, 1024, 1440px | Light & Dark | `reduce` | Full-screen mobile dialog (`max-width: 480px`) |
