'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { OpenState } from '@/shared/types';
import { api, ApiError } from '../api';
import { OpenBadge, PromptDialog } from '../components';
import type { Key } from '../dictionary';
import { formatDay, useI18n } from '../i18n';
import { useApp } from '../store';
import { StaffShell } from './StaffShell';

interface Overview {
  canManage: boolean;
  open: OpenState;
  summary: {
    orders: number;
    open: number;
    completed: number;
    dropped: number;
    paidMinor: number;
    unpaidMinor: number;
    avgPrepMinutes: number | null;
  };
  top: { nameAr: string; nameEn: string; qty: number }[];
  products: {
    id: number;
    nameAr: string;
    nameEn: string;
    isAvailable: boolean;
    stockQty: number | null;
    categoryAr: string;
    categoryEn: string;
  }[];
  hours: { weekday: number; opens: string; closes: string }[];
  override: { mode: 'open' | 'closed'; until: string; reason: string } | null;
  log: { id: number; action: string; reason: string | null; by: string | null; at: string }[];
}
type Ask = 'pause' | 'closed' | 'open';

function Manage() {
  const { t, L, pick, locale } = useI18n();
  const { meta, money, clock, toast, refreshMeta } = useApp();
  const [data, setData] = useState<Overview | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api<Overview>('/api/staff/manage')
        .then(setData)
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  }, [load]);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    try {
      setData(await api<Overview>('/api/staff/manage', { body }));
      void refreshMeta();
      return true;
    } catch (err) {
      toast(err instanceof ApiError && err.status !== 0 ? err.message : t('common.error'), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <div className="shell" aria-busy="true" />;
  const s = data.summary;
  const tile = (label: string, value: string | number) => (
    <div className="tile">
      <div className="v num">{value}</div>
      <div className="small muted">{label}</div>
    </div>
  );
  const minutes = () =>
    Number((document.getElementById('ask-minutes') as HTMLInputElement | null)?.value) || 30;

  return (
    <main className="shell stack" style={{ gap: 22 }}>
      <section className="stack" aria-labelledby="m-today">
        <h1 id="m-today" className="h1">
          {t('manage.today')}
        </h1>
        <div className="tiles">
          {tile(t('manage.orders'), s.orders)}
          {tile(t('manage.openOrders'), s.open)}
          {tile(t('manage.completed'), s.completed)}
          {tile(t('manage.dropped'), s.dropped)}
          {tile(t('manage.paid'), money(s.paidMinor))}
          {tile(t('manage.unpaid'), money(s.unpaidMinor))}
          {tile(
            t('manage.avgPrep'),
            s.avgPrepMinutes === null ? '—' : `${s.avgPrepMinutes} ${t('common.minutes')}`,
          )}
        </div>
        <div className="card pad stack">
          <h2 className="h2">{t('manage.top')}</h2>
          {data.top.length === 0 ? (
            <p className="muted">{t('manage.none')}</p>
          ) : (
            <ol style={{ margin: 0, paddingInlineStart: 20 }}>
              {data.top.map((p) => (
                <li key={p.nameEn}>
                  {L(p)} — <span className="num">{p.qty}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <section className="card pad stack" aria-labelledby="m-ordering">
        <div className="spread">
          <h2 id="m-ordering" className="h2">
            {t('manage.ordering')}
          </h2>
          <OpenBadge open={data.open} />
        </div>
        {!data.canManage && <p className="notice small">{t('manage.leadOnly')}</p>}
        {data.open.pausedReason && !data.open.acceptingOrders && (
          <p className="notice warn">{data.open.pausedReason}</p>
        )}
        {data.override && (
          <p className="notice warn">
            {t('manage.overrideActive', { time: clock(data.override.until), reason: data.override.reason })}
          </p>
        )}
        {data.canManage && (
          <div className="row wrap">
            {data.open.acceptingOrders || !data.open.isOpen ? (
              <button
                type="button"
                className="btn"
                disabled={busy || !data.open.isOpen}
                onClick={() => setAsk('pause')}
              >
                {t('manage.pause')}
              </button>
            ) : (
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void send({ action: 'resume' })}
              >
                {t('manage.resume')}
              </button>
            )}
            <button type="button" className="btn danger" disabled={busy} onClick={() => setAsk('closed')}>
              {t('manage.forceClosed')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setAsk('open')}>
              {t('manage.forceOpen')}
            </button>
            {data.override && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void send({ action: 'clear_override' })}
              >
                {t('manage.clearOverride')}
              </button>
            )}
          </div>
        )}
        <div className="spread">
          <h3 className="h2">{t('manage.hours')}</h3>
          {data.canManage && (
            <Link href="/staff/settings" className="btn sm">
              {t('set.editHours')}
            </Link>
          )}
        </div>
        <table className="plain">
          <tbody>
            {[0, 1, 2, 3, 4, 5, 6].map((day) => (
              <tr key={day}>
                <th scope="row">{t(`day.${day}` as Key)}</th>
                <td className="num">
                  {data.hours
                    .filter((h) => h.weekday === day)
                    .map((h) => `${h.opens}–${h.closes}`)
                    .join(' · ') || t('open.closed')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted num">{meta?.shop.timeZone}</p>
      </section>

      <section className="card pad stack" aria-labelledby="m-products">
        <h2 id="m-products" className="h2">
          {t('manage.products')}
        </h2>
        <div>
          {data.products.map((p) => (
            <label key={p.id} className="switch">
              <span>
                {L(p)} <span className="small muted">· {pick(p.categoryAr, p.categoryEn)}</span>
                {p.stockQty !== null && (
                  <span className="tag warn num" style={{ marginInlineStart: 8 }}>
                    {t('menu.left', { n: p.stockQty })}
                  </span>
                )}
              </span>
              <span className="row">
                <span className="small muted">
                  {p.isAvailable ? t('manage.available') : t('menu.soldOut')}
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={p.isAvailable}
                  disabled={busy}
                  onChange={(e) =>
                    void send({ action: 'product', productId: p.id, isAvailable: e.target.checked })
                  }
                />
              </span>
            </label>
          ))}
        </div>
      </section>

      {data.canManage && (
        <section className="card pad stack" aria-labelledby="m-log">
          <h2 id="m-log" className="h2">
            {t('manage.log')}
          </h2>
          {data.log.length === 0 ? (
            <p className="muted">{t('manage.none')}</p>
          ) : (
            <table className="plain">
              <tbody>
                {data.log.map((l) => (
                  <tr key={l.id}>
                    <td className="num small">
                      {formatDay(l.at, meta?.shop.timeZone ?? 'Asia/Jerusalem', locale)}
                    </td>
                    <td dir="ltr" style={{ textAlign: 'start' }}>
                      {l.action}
                    </td>
                    <td>{l.reason ?? ''}</td>
                    <td className="small muted">{l.by ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <PromptDialog
        open={ask !== null}
        busy={busy}
        label={t('common.reason')}
        confirmLabel={t('common.confirm')}
        danger={ask === 'closed'}
        title={
          ask === 'pause'
            ? t('manage.pause')
            : ask === 'closed'
              ? t('manage.forceClosed')
              : t('manage.forceOpen')
        }
        onClose={() => setAsk(null)}
        onSubmit={async (reason) => {
          const body =
            ask === 'pause'
              ? { action: 'pause', reason, minutes: minutes() }
              : { action: 'override', mode: ask, minutes: minutes(), reason };
          if (await send(body)) setAsk(null);
        }}
      >
        <label className="field">
          <span>{t('manage.pauseFor')}</span>
          <input
            id="ask-minutes"
            className="input num"
            type="number"
            min={5}
            max={ask === 'pause' ? 600 : 1440}
            defaultValue={ask === 'pause' ? 20 : 60}
            required
          />
        </label>
      </PromptDialog>
    </main>
  );
}

export default function ManagePage() {
  const { t } = useI18n();
  const { meta } = useApp();
  return (
    <StaffShell active="manage">
      {meta?.staff && !meta.staff.role ? (
        <p className="notice warn" style={{ margin: 16 }}>
          {t('staff.noMembership')}
        </p>
      ) : (
        <Manage />
      )}
    </StaffShell>
  );
}
