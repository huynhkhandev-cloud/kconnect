import type { Metadata } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { AppProviders } from '@/components/providers/AppProviders';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: '--font-kconnect-sans',
  subsets: ['latin', 'vietnamese'],
  display: 'swap',
});

const jetBrainsMono = JetBrains_Mono({
  variable: '--font-kconnect-mono',
  subsets: ['latin', 'vietnamese'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'KConnect — Customer Support Workbench',
  description: 'Omnichannel customer support and live chat workspace.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="vi"
      className={`${plusJakartaSans.variable} ${jetBrainsMono.variable} h-full`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
