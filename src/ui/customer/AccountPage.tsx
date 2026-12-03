'use client';

import { Gift, LogOut } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { CustomerAccount } from '@/shared/types';
import { api, ApiError } from '../api';
import type { Key } from '../dictionary';
import { formatDay, useI18n } from '../i18n';
import { useApp } from '../store';

interface Wallet {
  account: CustomerAccount;
  ledger: {
    id: number;
    kind: string;
    points: number;
    note: string | null;
    createdAt: string;
    orderId: number | null;
  }[];
}

export default function AccountPage() {
  const { t, locale } = useI18n();
  const { meta, money, refreshMeta } = useApp();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ phone: string; demoCode?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const signedIn = Boolean(meta?.account);
  const load = useCallback(
    () =>
      api<Wallet>('/api/account')
        .then(setWallet)
        .catch(() => setWallet(null)),
    [],
  );
  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  if (!meta)
    return <div className="skeleton narrow" style={{ height: 260, marginInline: 'auto' }} aria-busy="true" />;
  const { loyalty } = meta;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      setError(
        code === 'otp_unavailable'
          ? t('account.unavailable')
          : code === 'invalid_code'
            ? t('account.badCode')
            : code === 'invalid_phone'
              ? t('checkout.phoneInvalid')
              : t('common.error'),
      );
    } finally {
      setBusy(false);
    }
  }

  if (signedIn && wallet) {
    const { account, ledger } = wallet;
    return (
      <div className="narrow stack" style={{ marginInline: 'auto' }}>
        <h1 className="h1">{t('account.title')}</h1>
        <section className="card ticket">
          <div className="ticket-top">
            <span className="muted">
              {account.name} · <span className="num">{account.phone}</span>
            </span>
            <p className="muted" style={{ marginTop: 10 }}>
              {t('account.points')}
            </p>
            <p className="ticket-code num" style={{ textAlign: 'start' }}>
              {account.points}
            </p>
            <p className="muted">
              {t('account.worth', {
                value: money(Math.floor(account.points / loyalty.blockPoints) * loyalty.blockValueMinor),
              })}
            </p>
            {account.reservedPoints > 0 && (
              <p className="muted">{t('account.reserved', { n: account.reservedPoints })}</p>
            )}
          </div>
          <p className="small muted" style={{ padding: '14px 20px' }}>
            <Gift size={15} aria-hidden="true" />{' '}
            {t('account.rule', {
              earn: loyalty.earnPerUnit,
              block: loyalty.blockPoints,
              value: money(loyalty.blockValueMinor),
            })}
          </p>
        </section>
        <section className="card pad stack">
          <h2 className="h2">{t('account.ledger')}</h2>
          {ledger.length === 0 ? (
            <p className="muted">{t('account.ledgerEmpty')}</p>
          ) : (
            <table className="plain">
              <tbody>
                {ledger.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {t(`ledger.${row.kind}` as Key)}
                      <br />
                      <span className="small muted num">
                        {formatDay(row.createdAt, meta.shop.timeZone, locale)}
                      </span>
                    </td>
                    <td className="num" style={{ textAlign: 'end', fontWeight: 700 }}>
                      {row.points > 0 ? `+${row.points}` : row.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <button
          type="button"
          className="btn block"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api('/api/account/logout', { method: 'POST' });
              setWallet(null);
              setSent(null);
              await refreshMeta();
            })
          }
        >
          <LogOut size={18} aria-hidden="true" /> {t('account.logout')}
        </button>
      </div>
    );
  }

  return (
    <div className="narrow stack" style={{ marginInline: 'auto' }}>
      <h1 className="h1">{t('account.title')}</h1>
      <p className="muted">{t('account.intro')}</p>
      <p className="notice">
        <Gift size={18} aria-hidden="true" />
        <span>
          {t('account.rule', {
            earn: loyalty.earnPerUnit,
            block: loyalty.blockPoints,
            value: money(loyalty.blockValueMinor),
          })}
        </span>
      </p>
      {!sent ? (
        <form
          className="card pad stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () =>
              setSent(
                await api<{ phone: string; demoCode?: string }>('/api/account/otp', { body: { phone } }),
              ),
            );
          }}
        >
          <label className="field">
            <span>{t('account.phone')}</span>
            <input
              className="input num"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              style={{ textAlign: 'start' }}
            />
          </label>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="btn primary block"
            disabled={busy || phone.replace(/\D/g, '').length < 8}
          >
            {t('account.send')}
          </button>
        </form>
      ) : (
        <form
          className="card pad stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              setWallet(
                await api<Wallet>('/api/account/verify', { body: { phone: sent.phone, code, name } }),
              );
              await refreshMeta();
            });
          }}
        >
          {sent.demoCode && (
            <p className="notice warn" role="status">
              <span>
                {t('account.demoCode')}{' '}
                <strong className="num" data-testid="demo-code">
                  {sent.demoCode}
                </strong>
              </span>
            </p>
          )}
          <label className="field">
            <span>{t('account.code')}</span>
            <input
              className="input num"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              autoFocus
              style={{ textAlign: 'start', letterSpacing: '0.3em' }}
            />
          </label>
          <label className="field">
            <span>{t('account.name')}</span>
            <input
              className="input"
              autoComplete="name"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="btn primary block"
            disabled={busy || code.length !== 6 || !name.trim()}
          >
            {t('account.verify')}
          </button>
          <button type="button" className="btn quiet block" onClick={() => setSent(null)}>
            {t('common.back')}
          </button>
        </form>
      )}
    </div>
  );
}
