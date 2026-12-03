'use client';

import { FlaskConical, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Menu, OrderStatus, Quote } from '@/shared/types';
import { api, ApiError } from '../api';
import type { Key } from '../dictionary';
import { formatDay, useI18n } from '../i18n';
import { useApp } from '../store';
import { StaffShell } from './StaffShell';

interface Status {
  env: 'live' | 'sandbox';
  isSandbox: boolean;
  demoMode: boolean;
  orderPrefix: string;
  database: { name: string; version: string; serverTime: string };
  counts: Record<string, number>;
  migrations: { version: string; appliedAt: string }[];
  lastOrders: { code: string; status: OrderStatus; placedAt: string; totalMinor: number }[];
  links: { live: string; sandbox: string };
  tools: string[];
}

function Console() {
  const { t, locale } = useI18n();
  const { meta, money, toast } = useApp();
  const [status, setStatus] = useState<Status | null>(null);
  const [denied, setDenied] = useState(false);
  const [preview, setPreview] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api<Status>('/api/dev/status')
        .then(setStatus)
        .catch((err) => setDenied(err instanceof ApiError && err.status === 403)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (denied)
    return (
      <p className="notice warn" style={{ margin: 16 }}>
        {t('dev.needDev')}
      </p>
    );
  if (!status) return <div className="shell" aria-busy="true" />;
  const tz = meta?.shop.timeZone ?? 'Asia/Jerusalem';

  async function runPreview() {
    setBusy(true);
    try {
      const menu = await api<Menu>('/api/menu');
      const product =
        menu.products.find((p) => p.isAvailable && p.groupIds.length === 0) ?? menu.products[0]!;
      const res = await api<{ quote: Quote }>('/api/quote', {
        body: { lines: [{ productId: product.id, qty: 2, optionIds: [] }] },
      });
      setPreview(res.quote);
    } catch {
      toast(t('common.error'), 'error');
    } finally {
      setBusy(false);
    }
  }
  async function sendTest() {
    setBusy(true);
    try {
      const res = await api<{ code: string }>('/api/dev/test-order', { method: 'POST' });
      toast(t('dev.sent', { code: res.code }));
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : t('common.error'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell stack" style={{ gap: 20 }}>
      <h1 className="h1">{t('dev.title')}</h1>
      <div className="tiles">
        <div className="tile">
          <div className="v">{status.isSandbox ? t('dev.sandbox') : t('dev.live')}</div>
          <div className="small muted">{t('dev.env')}</div>
        </div>
        <div className="tile">
          <div className="v num" data-testid="db-name">
            {status.database.name}
          </div>
          <div className="small muted">
            {t('dev.database')} · PostgreSQL <span className="num">{status.database.version}</span>
          </div>
        </div>
        {Object.entries(status.counts).map(([k, v]) => (
          <div className="tile" key={k}>
            <div className="v num">{v}</div>
            <div className="small muted" dir="ltr">
              {k.replaceAll('_', ' ')}
            </div>
          </div>
        ))}
      </div>

      {status.isSandbox ? (
        <section className="card pad stack">
          <h2 className="h2">
            <FlaskConical size={18} aria-hidden="true" /> {t('dev.sandbox')}
          </h2>
          <div className="row wrap">
            <button type="button" className="btn" disabled={busy} onClick={() => void runPreview()}>
              {t('dev.preview')}
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void sendTest()}>
              {t('dev.sendTest')}
            </button>
          </div>
          <p className="small muted">{t('dev.previewHelp')}</p>
          <p className="small muted">{t('dev.sendTestHelp')}</p>
        </section>
      ) : (
        <section className="card pad stack">
          <p className="notice">
            <ShieldCheck size={18} aria-hidden="true" />
            <span>{t('dev.readOnly')}</span>
          </p>
          <div className="row wrap">
            <button type="button" className="btn" disabled={busy} onClick={() => void runPreview()}>
              {t('dev.preview')}
            </button>
          </div>
          <p className="small muted">{t('dev.previewHelp')}</p>
        </section>
      )}
      {preview && (
        <pre className="card pad small" dir="ltr" style={{ overflowX: 'auto', margin: 0 }}>
          {JSON.stringify(
            {
              lines: preview.lines.map((l) => ({
                name: l.nameEn,
                qty: l.qty,
                lineTotalMinor: l.lineTotalMinor,
              })),
              totalMinor: preview.totalMinor,
              eta: preview.eta,
              issues: preview.issues,
            },
            null,
            2,
          )}
        </pre>
      )}
      <p>
        <a href={status.isSandbox ? status.links.live : status.links.sandbox}>
          {t('dev.otherEnv')} →{' '}
          <span className="num">{status.isSandbox ? status.links.live : status.links.sandbox}</span>
        </a>
      </p>

      <section className="card pad stack">
        <h2 className="h2">{t('dev.lastOrders')}</h2>
        <table className="plain">
          <tbody>
            {status.lastOrders.map((o) => (
              <tr key={o.code}>
                <td className="num">
                  <strong>{o.code}</strong>
                </td>
                <td>{t(`track.status.${o.status}` as Key)}</td>
                <td className="num">{money(o.totalMinor)}</td>
                <td className="num small muted">{formatDay(o.placedAt, tz, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="card pad stack">
        <h2 className="h2">{t('dev.migrations')}</h2>
        <table className="plain">
          <tbody>
            {status.migrations.map((m) => (
              <tr key={m.version}>
                <td dir="ltr" style={{ textAlign: 'start' }}>
                  {m.version}
                </td>
                <td className="num small muted">{formatDay(m.appliedAt, tz, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}

export default function DevPage() {
  return (
    <StaffShell active="dev">
      <Console />
    </StaffShell>
  );
}
