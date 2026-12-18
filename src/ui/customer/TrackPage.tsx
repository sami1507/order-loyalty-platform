'use client';

import {
  Bell,
  BellOff,
  Check,
  ChefHat,
  CircleX,
  Clock,
  HandPlatter,
  MapPin,
  PackageCheck,
  ReceiptText,
  SearchX,
  Store,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OrderStatus, TrackedOrder } from '@/shared/types';
import { api, ApiError } from '../api';
import { Sheet } from '../components';
import type { Key } from '../dictionary';
import { useI18n } from '../i18n';
import { useLive, useTick } from '../live';
import { useApp } from '../store';
import { mapLinks } from './CheckoutPage';
import { ReadyAlert } from './ReadyAlert';
import { Totals } from './Totals';

const FLOW: OrderStatus[] = ['pending', 'accepted', 'preparing', 'ready', 'completed'];
const ICONS = {
  pending: Clock,
  accepted: Check,
  preparing: ChefHat,
  ready: PackageCheck,
  completed: HandPlatter,
} as const;

function Qr({ text }: { text: string }) {
  // Drawn as SVG rectangles from the QR matrix: no image request, no markup injection.
  const path = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    let d = '';
    for (let y = 0; y < modules.size; y++)
      for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return { d, size: modules.size };
  }, [text]);
  return (
    <svg
      className="qr"
      viewBox={`0 0 ${path.size} ${path.size}`}
      role="img"
      aria-label="QR"
      shapeRendering="crispEdges"
    >
      <path d={path.d} fill="#000" />
    </svg>
  );
}

export default function TrackPage() {
  const { ref } = useParams<{ ref: string }>();
  const router = useRouter();
  const { t, L, pick } = useI18n();
  const { meta, money, clock, toast, addLine } = useApp();
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [alerts, setAlerts] = useState<NotificationPermission | 'unsupported'>('default');
  const showPush =
    alerts !== 'unsupported' &&
    alerts !== 'denied' &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'serviceWorker' in navigator &&
    !!meta?.pushKey;
  const previous = useRef<{ status: OrderStatus; etaTo: string | null } | null>(null);
  const now = useTick(20_000);

  const announce = useCallback(
    (text: string) => {
      toast(text, 'info');
      // A notification from the open page; this is not Web Push and does not arrive when the tab is closed.
      if (
        typeof Notification !== 'undefined' &&
        !showPush &&
        Notification.permission === 'granted' &&
        document.visibilityState === 'hidden'
      ) {
        try {
          new Notification(text);
        } catch {
          /* some mobile browsers only allow notifications from a service worker */
        }
      }
    },
    [toast, showPush],
  );

  const load = useCallback(async () => {
    try {
      const { order: fresh } = await api<{ order: TrackedOrder }>(`/api/track/${encodeURIComponent(ref)}`);
      const before = previous.current;
      if (before && before.status !== fresh.status)
        announce(`${fresh.code} — ${t(`track.status.${fresh.status}` as Key)}`);
      else if (before && before.etaTo && fresh.etaTo && before.etaTo !== fresh.etaTo)
        announce(`${t('track.etaChanged')}: ${clock(fresh.etaTo)}`);
      previous.current = { status: fresh.status, etaTo: fresh.etaTo };
      setOrder(fresh);
      setMissing(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setMissing(true);
      // Anything else: keep what is on screen; the next ping or poll tries again.
    }
  }, [ref, announce, t, clock]);

  useEffect(() => {
    void load();
    setAlerts(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  }, [load]);
  const active = order ? ['pending', 'accepted', 'preparing', 'ready'].includes(order.status) : false;
  const connected = useLive(order && active ? `/api/track/${encodeURIComponent(ref)}/events` : null, load);

  async function act(
    action: 'arrive' | 'cancel' | 'simulate' | 'rating',
    body?: { stars: number } | { approve: boolean },
  ) {
    setBusy(true);
    try {
      const res = await api<{ order: TrackedOrder }>(`/api/track/${encodeURIComponent(ref)}/${action}`, {
        method: 'POST',
        body,
      });
      previous.current = { status: res.order.status, etaTo: res.order.etaTo };
      setOrder(res.order);
      if (body && 'approve' in body && !body.approve) toast(t('track.declined'), 'info');
      if (action === 'arrive') toast(t('track.arrived'));
    } catch {
      toast(t('common.error'), 'error');
      void load();
    } finally {
      setBusy(false);
      setConfirmCancel(false);
    }
  }

  if (missing) {
    return (
      <div className="empty card">
        <SearchX size={44} aria-hidden="true" />
        <h1 className="h2">{t('track.notFound')}</h1>
        <p className="muted">{t('track.notFoundHint')}</p>
        <Link href="/orders" className="btn primary">
          {t('nav.orders')}
        </Link>
      </div>
    );
  }
  if (!order)
    return <div className="skeleton narrow" style={{ height: 420, marginInline: 'auto' }} aria-busy="true" />;

  const dropped = order.status === 'rejected' || order.status === 'cancelled';
  const at = FLOW.indexOf(order.status);
  const minutesLeft = order.etaTo ? Math.round((Date.parse(order.etaTo) - now) / 60000) : null;
  const links = meta ? mapLinks(meta.branch.latitude, meta.branch.longitude) : null;

  return (
    <div className="narrow stack" style={{ marginInline: 'auto' }}>
      <article className="card ticket">
        <div className="ticket-top">
          <div className="spread">
            <span className="muted">{t('track.title')}</span>
            {active && (
              <span className={`live-dot${connected ? '' : ' off'}`} style={{ color: '#e9d2b3' }}>
                {connected ? t('track.live') : t('track.polling')}
              </span>
            )}
          </div>
          <h1 className="ticket-code num" style={{ textAlign: 'start' }}>
            {order.code}
          </h1>
          <p style={{ fontWeight: 700, fontSize: '1.15rem', marginTop: 8 }} role="status" aria-live="polite">
            {t(`track.status.${order.status}` as Key)}
          </p>
          {!dropped && <p className="muted">{t(`track.hint.${order.status}` as Key)}</p>}
          {(order.status === 'accepted' || order.status === 'preparing') && order.etaFrom && order.etaTo && (
            <p style={{ marginTop: 10 }}>
              <Clock size={16} aria-hidden="true" />{' '}
              <span className="num">
                {t('track.readyBetween', { from: clock(order.etaFrom), to: clock(order.etaTo) })}
              </span>
              <br />
              <span className="muted">
                {minutesLeft !== null && minutesLeft > 0
                  ? t('track.readyIn', { n: minutesLeft })
                  : t('track.readySoon')}
              </span>
            </p>
          )}
        </div>

        {dropped ? (
          <div style={{ padding: 20 }}>
            <p className="notice bad">
              <CircleX size={18} aria-hidden="true" />
              <span>
                {t('track.reason', {
                  reason:
                    order.closedReason === 'customer'
                      ? t('track.reason.customer')
                      : (order.closedReason ?? ''),
                })}
              </span>
            </p>
          </div>
        ) : (
          <>
            {order.status !== 'completed' && (
              <>
                <div className="pickup">
                  <div>
                    <span className="small muted">{t('track.pickupCode')}</span>
                    <div className="pickup-digits num">{order.pickupCode}</div>
                    <span className="small muted">{t('track.pickupHelp')}</span>
                  </div>
                  <Qr text={order.pickupCode} />
                </div>
                <div className="perf" />
              </>
            )}
            <div style={{ padding: 20 }}>
              <ol className="steps">
                {FLOW.map((status, i) => {
                  const Icon = ICONS[status as keyof typeof ICONS];
                  const state = i < at || order.status === 'completed' ? 'done' : i === at ? 'now' : '';
                  return (
                    <li key={status} className={`step ${state}`} aria-current={i === at ? 'step' : undefined}>
                      <span className="dot">
                        <Icon size={17} aria-hidden="true" />
                      </span>
                      <span style={{ paddingTop: 4 }}>{t(`track.status.${status}` as Key)}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </>
        )}
      </article>

      {order.status === 'completed' &&
        (order.rating ? (
          <p className="notice ok">{t('track.rated', { stars: order.rating })}</p>
        ) : (
          <section className="card pad stack">
            <h2 className="h2">{t('track.rate')}</h2>
            <div className="spread">
              {[1, 2, 3, 4, 5].map((stars) => (
                <button
                  key={stars}
                  type="button"
                  className="btn sm"
                  disabled={busy}
                  onClick={() => void act('rating', { stars })}
                >
                  {stars} ★
                </button>
              ))}
            </div>
          </section>
        ))}
      {meta?.env === 'sandbox' && !dropped && order.paymentStatus === 'unpaid' && (
        <div className="spread">
          <button
            type="button"
            disabled={busy}
            className="btn primary"
            onClick={() => void act('simulate', { approve: true })}
          >
            {t('track.approve')}
          </button>
          <button
            type="button"
            disabled={busy}
            className="btn"
            onClick={() => void act('simulate', { approve: false })}
          >
            {t('track.decline')}
          </button>
        </div>
      )}
      <p className={`notice ${order.paymentStatus === 'paid' ? 'ok' : ''}`}>
        <ReceiptText size={18} aria-hidden="true" />
        <span>{t(`track.pay.${order.paymentStatus}` as Key)}</span>
      </p>

      {active && (
        <section className="card pad stack">
          {order.arrivedAt ? (
            <p className="notice ok" role="status">
              <Check size={18} aria-hidden="true" />
              <span>{t('track.arrived')}</span>
            </p>
          ) : (
            <button
              type="button"
              className="btn primary block"
              disabled={busy}
              onClick={() => void act('arrive')}
            >
              <Store size={20} aria-hidden="true" /> {t('track.arrive')}
            </button>
          )}
          {meta && links && (
            <p className="small">
              <MapPin size={15} aria-hidden="true" /> {pick(meta.branch.addressAr, meta.branch.addressEn)} ·{' '}
              <a href={links.google} target="_blank" rel="noreferrer">
                Google Maps
              </a>{' '}
              ·{' '}
              <a href={links.waze} target="_blank" rel="noreferrer">
                Waze
              </a>
            </p>
          )}
          {showPush && meta?.pushKey && order.status !== 'ready' && (
            <ReadyAlert orderRef={ref} key={ref} publicKey={meta.pushKey} />
          )}
          {!showPush && alerts === 'default' && (
            <button
              type="button"
              className="btn block"
              onClick={() => void Notification.requestPermission().then(setAlerts)}
            >
              <Bell size={18} aria-hidden="true" /> {t('track.notify')}
            </button>
          )}
          {!showPush && alerts === 'granted' && (
            <p className="small muted">
              <Bell size={14} aria-hidden="true" /> {t('track.notifyOn')}
            </p>
          )}
          {alerts === 'denied' && (
            <p className="small muted">
              <BellOff size={14} aria-hidden="true" /> {t('track.notifyDenied')}
            </p>
          )}
          {order.status === 'pending' && (
            <button
              type="button"
              className="btn danger block"
              disabled={busy}
              onClick={() => setConfirmCancel(true)}
            >
              {t('track.cancel')}
            </button>
          )}
          {!order.hasAccount && <p className="small muted">{t('track.saveLink')}</p>}
        </section>
      )}

      <section className="card pad stack">
        <h2 className="h2">{t('track.summary')}</h2>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} className="stack">
          {order.items.map((item) => (
            <li key={item.id} className="spread" style={{ alignItems: 'start' }}>
              <span>
                <strong className="num">{item.qty}×</strong> {L(item)}
                {item.options.length > 0 && (
                  <span className="small muted">
                    {' '}
                    — {item.options.map((o) => pick(o.nameAr, o.nameEn)).join(' · ')}
                  </span>
                )}
                {item.note && <span className="small muted"> “{item.note}”</span>}
              </span>
              <span className="num">{money(item.lineTotalMinor)}</span>
            </li>
          ))}
        </ul>
        <Totals sums={order} />
        {order.pointsAwarded !== null ? (
          <p className="notice ok">{t('track.points', { n: order.pointsAwarded })}</p>
        ) : (
          order.hasAccount && !dropped && <p className="small muted">{t('track.pointsPending')}</p>
        )}
        {!active && (
          <button
            type="button"
            className="btn block"
            onClick={() => {
              for (const item of order.items)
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
            {t('track.reorder')}
          </button>
        )}
      </section>

      <Sheet open={confirmCancel} onClose={() => setConfirmCancel(false)} labelledBy="cancel-title" small>
        <div className="sheet-body">
          <h1 id="cancel-title" className="h2" style={{ paddingInlineEnd: 44 }}>
            {t('track.cancelConfirm')}
          </h1>
          <div className="row">
            <button type="button" className="btn grow" autoFocus onClick={() => setConfirmCancel(false)}>
              {t('common.back')}
            </button>
            <button
              type="button"
              className="btn danger grow"
              disabled={busy}
              onClick={() => void act('cancel')}
            >
              {t('track.cancel')}
            </button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
