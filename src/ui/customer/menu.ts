'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CartLineInput, Menu, MenuGroup, MenuProduct } from '@/shared/types';
import { api, ApiError } from '../api';

const CACHE_KEY = 'olp.menu.v1';
let memory: Menu | null = null;

/**
 * The menu, fresh from the server. If the network is gone, the last copy this
 * browser saw is shown instead and marked stale — never passed off as current.
 */
export function useMenu() {
  const [menu, setMenu] = useState<Menu | null>(memory);
  const [stale, setStale] = useState(false);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      const fresh = await api<Menu>('/api/menu');
      memory = fresh;
      setMenu(fresh);
      setStale(false);
      setFailed(false);
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(fresh));
      } catch {
        /* no offline copy then */
      }
    } catch (err) {
      let cached: Menu | null = memory;
      if (!cached) {
        try {
          cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as Menu | null;
        } catch {
          cached = null;
        }
      }
      if (cached && err instanceof ApiError && err.status === 0) {
        setMenu(cached);
        setStale(true);
      } else if (!cached) {
        setFailed(true);
      }
    }
  }, []);

  useEffect(() => {
    void reload();
    const wake = () => document.visibilityState === 'visible' && void reload();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    const id = setInterval(wake, 90_000);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      clearInterval(id);
    };
  }, [reload]);

  return { menu, stale, failed, reload };
}

export const groupsOf = (menu: Menu, product: MenuProduct): MenuGroup[] =>
  product.groupIds
    .map((id) => menu.groups.find((g) => g.id === id))
    .filter((g): g is MenuGroup => Boolean(g));

/** A display estimate only — the server prices the cart again before anything is saved. */
export function localUnitPrice(menu: Menu, line: CartLineInput): number | null {
  const product = menu.products.find((p) => p.id === line.productId);
  if (!product) return null;
  const options = menu.groups.flatMap((g) => g.options);
  return (
    product.priceMinor +
    line.optionIds.reduce((sum, id) => sum + (options.find((o) => o.id === id)?.priceDeltaMinor ?? 0), 0)
  );
}

export const canOrder = (p: MenuProduct) => p.isAvailable && (p.stockQty === null || p.stockQty > 0);
