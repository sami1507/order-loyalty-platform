import '@fontsource-variable/readex-pro';
import './globals.css';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from '@/ui/Providers';

export const metadata: Metadata = {
  title: { default: 'مَوقِد — اطلب واستلم من المحل', template: '%s · مَوقِد' },
  description:
    'اطلب من المنيو، تابع طلبك لحظة بلحظة، واستلمه من المحل. Order ahead, track it live, pick it up.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icons/icon.svg', apple: '/icons/icon-192.png' },
};
export const viewport: Viewport = {
  themeColor: '#2a1b12',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

/**
 * Brand font integration point. Licensed font files are never committed: when
 * the owner places them in public/fonts/licensed (see docs/FONTS.md) they are
 * picked up here; otherwise the interface uses the bundled Readex Pro.
 */
const BRAND_FONT = [
  ['brand-regular.woff2', 400],
  ['brand-medium.woff2', 500],
  ['brand-bold.woff2', 700],
] as const;
function brandFontCss(): string {
  const dir = resolve(process.cwd(), 'public/fonts/licensed');
  return BRAND_FONT.filter(([file]) => existsSync(resolve(dir, file)))
    .map(
      ([file, weight]) =>
        `@font-face{font-family:'Brand Sans';src:url('/fonts/licensed/${file}') format('woff2');font-weight:${weight};font-display:swap}`,
    )
    .join('');
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = (await cookies()).get('olp_locale')?.value === 'en' ? 'en' : 'ar';
  const fontCss = brandFontCss();
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <body>
        {fontCss && <style>{fontCss}</style>}
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
