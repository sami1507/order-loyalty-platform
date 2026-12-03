'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Locale, Named } from '@/shared/types';
import { dictionary, type Key } from './dictionary';

interface I18n {
  locale: Locale;
  dir: 'rtl' | 'ltr';
  setLocale: (locale: Locale) => void;
  t: (key: Key, vars?: Record<string, string | number>) => string;
  /** Pick the Arabic or English name of something that has both. */
  L: (item: Named) => string;
  pick: (ar: string | null | undefined, en: string | null | undefined) => string;
}
const Ctx = createContext<I18n | null>(null);

export function LocaleProvider({ initial, children }: { initial: Locale; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initial);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    // A cookie, so the server renders the right direction on the next visit.
    document.cookie = `olp_locale=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }, []);

  const value = useMemo<I18n>(() => {
    const table = dictionary[locale];
    return {
      locale,
      dir: locale === 'ar' ? 'rtl' : 'ltr',
      setLocale,
      t: (key, vars) => {
        let text: string = table[key] ?? key;
        if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v));
        return text;
      },
      L: (item) => (locale === 'ar' ? item.nameAr : item.nameEn),
      pick: (a, e) => (locale === 'ar' ? a || e : e || a) ?? '',
    };
  }, [locale, setLocale]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useI18n outside LocaleProvider');
  return ctx;
}

// Latin digits in both languages: order numbers, prices and codes must read the same everywhere.
const tag = (locale: Locale) => (locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB');

export function formatMoney(minor: number, currency: string, locale: Locale): string {
  return new Intl.NumberFormat(tag(locale), {
    style: 'currency',
    currency,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(minor / 100);
}

/** A clock time in the shop's time zone, whatever zone the device is in. */
export function formatClock(iso: string, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(tag(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(new Date(iso));
}

export function formatDay(iso: string, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(tag(locale), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(new Date(iso));
}
