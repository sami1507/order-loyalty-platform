'use client';

import { useEffect, type ReactNode } from 'react';
import type { Locale } from '@/shared/types';
import { Toasts } from './components';
import { LocaleProvider } from './i18n';
import { AppProvider } from './store';

export function Providers({
  locale,
  brandFont,
  children,
}: {
  locale: Locale;
  brandFont: boolean;
  children: ReactNode;
}) {
  // The brand font arrives after first paint: text shows at once in the fallback and
  // swaps when the stylesheet is in, instead of a few hundred kilobytes blocking the page.
  useEffect(() => {
    if (!brandFont || document.querySelector('link[data-brand-font]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/brand-font.css';
    link.dataset.brandFont = '';
    document.head.append(link);
  }, [brandFont]);

  return (
    <LocaleProvider initial={locale}>
      <AppProvider>
        {children}
        <Toasts />
      </AppProvider>
    </LocaleProvider>
  );
}
