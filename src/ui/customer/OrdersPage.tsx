'use client';

import { ClipboardList, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { TrackedOrder } from '@/shared/types';
import { api } from '../api';
import type { Key } from '../dictionary';
import { formatDay, useI18n } from '../i18n';
import { useApp } from '../store';

function Notifications() {
  const { t } = useI18n();
  const { clock } = useApp();
  type Item = { id: number; orderId: number; code: string; at: string; kind: string };
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const res = await api<{ items: Item[] }>('/api/notifications');
        if (alive) {
          setItems(res.items);
          setFailed(false);
        }
      } catch {
        if (alive) setFailed(true);
      }
    }
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <details className="card pad">
      <summary className="h2">{t('orders.notifications')}</summary>
      {failed && <p role="alert">{t('common.error')}</p>}
      {!items && !failed && <div aria-busy="true" className="skeleton" />}
      {items?.length === 0 && <p>{t('orders.empty')}</p>}
      {items?.map((item) => (
        <Link className="spread" key={item.id} href={'/t/' + item.orderId}>
          <span>
            <bdi>{item.code}</bdi> ·{' '}
            {t(
              (item.kind === 'paid'
                ? 'track.pay.paid'
                : item.kind === 'eta_changed'
                  ? 'track.etaChanged'
                  : 'track.status.' + (item.kind === 'placed' ? 'pending' : item.kind)) as Key,
            )}
          </span>
          <time dateTime={item.at}>{clock(item.at)}</time>
        </Link>
      ))}
    </details>
  );
}

export default function OrdersPage() {
  const router = useRouter();
  const { t, L, locale } = useI18n();
  const { meta, money, addLine, toast } = useApp();
  const [orders, setOrders] = useState<TrackedOrder[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<{ orders: TrackedOrder[] }>('/api/orders')
      .then((res) => setOrders(res.orders))
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p className="notice bad">{t('common.error')}</p>;
  if (!orders)
    return <div className="skeleton narrow" style={{ height: 260, marginInline: 'auto' }} aria-busy="true" />;
  if (orders.length === 0) {
    return (
      <div className="empty card">
        <ClipboardList size={44} aria-hidden="true" />
        <h1 className="h2">{t('orders.empty')}</h1>
        <p className="muted">{t('orders.emptyHint')}</p>
        <Link href="/" className="btn primary">
          {t('cart.browse')}
        </Link>
      </div>
    );
  }
  const tone = (o: TrackedOrder) =>
    o.status === 'completed' ? 'ok' : o.status === 'rejected' || o.status === 'cancelled' ? 'bad' : 'ember';

  return (
    <div className="narrow stack" style={{ marginInline: 'auto' }}>
      <h1 className="h1">{t('orders.title')}</h1>
      <Notifications />
      {orders.map((o) => (
        <article key={o.id} className="card pad stack" style={{ gap: 8 }}>
          <div className="spread">
            <strong className="num" style={{ fontSize: '1.3rem' }}>
              {o.code}
            </strong>
            <span className={`tag ${tone(o)}`}>{t(`track.status.${o.status}` as Key)}</span>
          </div>
          <p className="small muted num">
            {formatDay(o.placedAt, meta?.shop.timeZone ?? 'Asia/Jerusalem', locale)}
          </p>
          <p className="small">{o.items.map((i) => `${i.qty}× ${L(i)}`).join(' · ')}</p>
          <div className="spread">
            <span className="price num">{money(o.totalMinor)}</span>
            <span className="row">
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  for (const item of o.items)
                    if (item.productId)
                      addLine({
                        productId: item.productId,
                        qty: item.qty,
                        optionIds: item.optionIds,
                        note: item.note ?? undefined,
                      });
                  toast(t('orders.reordered'), 'info');
                  router.push('/cart');
                }}
              >
                <RotateCcw size={16} aria-hidden="true" /> {t('track.reorder')}
              </button>
              <Link href={`/t/${o.id}`} className="btn sm primary">
                {t('orders.open')}
              </Link>
            </span>
          </div>
        </article>
      ))}
    </div>
  );
}
