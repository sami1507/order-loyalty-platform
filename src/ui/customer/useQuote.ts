'use client';

import { useEffect, useRef, useState } from 'react';
import type { OpenState, Quote } from '@/shared/types';
import { api } from '../api';
import { useApp } from '../store';

/** Ask the server to price the current cart. Runs again, debounced, whenever the cart changes. */
export function useQuote() {
  const { cart, cartReady, coupon, redeem, meta } = useApp();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [open, setOpen] = useState<OpenState | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  const accountId = meta?.account?.id ?? null;

  useEffect(() => {
    if (!cartReady) return;
    if (cart.length === 0) {
      setQuote(null);
      return;
    }
    const mine = ++seq.current;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api<{ quote: Quote; open: OpenState }>('/api/quote', {
          body: {
            lines: cart.map(({ productId, qty, optionIds, note }) => ({ productId, qty, optionIds, note })),
            couponCode: coupon || null,
            redeemPoints: accountId ? redeem : 0,
          },
        });
        if (mine !== seq.current) return; // a newer request is already on its way
        setQuote(res.quote);
        setOpen(res.open);
        setFailed(false);
      } catch {
        if (mine === seq.current) setFailed(true);
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [cart, cartReady, coupon, redeem, accountId, nonce]);

  return { quote, open, loading, failed, retry: () => setNonce((n) => n + 1), setQuote };
}
