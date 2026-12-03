'use client';

import type { ReactNode } from 'react';
import type { Locale } from '@/shared/types';
import { Toasts } from './components';
import { LocaleProvider } from './i18n';
import { AppProvider } from './store';

export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <LocaleProvider initial={locale}>
      <AppProvider>
        {children}
        <Toasts />
      </AppProvider>
    </LocaleProvider>
  );
}
