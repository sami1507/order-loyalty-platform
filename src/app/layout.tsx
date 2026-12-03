import '@fontsource-variable/readex-pro';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { brandFontCss } from '@/server/brandFont';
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

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = (await cookies()).get('olp_locale')?.value === 'en' ? 'en' : 'ar';
  // True only when the owner installed the licensed font on this machine (docs/FONTS.md).
  const brandFont = brandFontCss() !== null;
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <body>
        {brandFont && <link rel="preload" href="/brand-font.css" as="style" />}
        <Providers locale={locale} brandFont={brandFont}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
