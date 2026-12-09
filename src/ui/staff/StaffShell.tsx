'use client';

import { KeyRound, LogOut } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { api, ApiError } from '../api';
import { BrandMark, EnvStrips, LangToggle, OpenBadge, Sheet } from '../components';
import type { Key } from '../dictionary';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { PasswordForm } from './PasswordForm';

const DEMO = [
  ['owner@mawqid.demo', 'role.owner', ''],
  ['manager@mawqid.demo', 'role.manager', ''],
  ['cashier@mawqid.demo', 'role.cashier', ''],
  ['kitchen@mawqid.demo', 'role.prep', 'staff.station.kitchen'],
  ['bar@mawqid.demo', 'role.prep', 'staff.station.bar'],
  ['dev@mawqid.demo', 'dev.title', ''],
] as const;

export function StaffLogin() {
  const { t } = useI18n();
  const { meta, refreshMeta } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn(body: unknown) {
    setBusy(true);
    setError(null);
    try {
      await api('/api/staff/login', { body });
      await refreshMeta();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'invalid_credentials'
          ? t('staff.badLogin')
          : err instanceof ApiError && err.status === 429
            ? err.message
            : t('common.error'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell narrow stack" style={{ paddingTop: 48 }}>
      <div className="row">
        <BrandMark size={48} />
        <h1 className="h1">{t('staff.login')}</h1>
      </div>
      <form
        className="card pad stack"
        onSubmit={(e) => {
          e.preventDefault();
          void signIn({ email, password });
        }}
      >
        <label className="field">
          <span>{t('staff.email')}</span>
          <input
            className="input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            dir="ltr"
          />
        </label>
        <label className="field">
          <span>{t('staff.password')}</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            dir="ltr"
          />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary block" disabled={busy}>
          {t('staff.signIn')}
        </button>
      </form>
      {meta?.demoMode && (
        <section className="card pad stack">
          <h2 className="h2">{t('staff.demoAccounts')}</h2>
          <div className="row wrap">
            {DEMO.map(([demo, role, station]) => (
              <button
                key={demo}
                type="button"
                className="btn sm"
                disabled={busy}
                onClick={() => void signIn({ demo })}
                data-demo={demo}
              >
                {t(role as Key)}
                {station && ` — ${t(station as Key)}`}
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

/** Frame for every staff screen: signs in first, then shows the dark operations theme. */
export function StaffShell({
  active,
  children,
  tools,
}: {
  active: 'board' | 'manage' | 'menu' | 'settings' | 'team' | 'identity' | 'dev';
  children: ReactNode;
  tools?: ReactNode;
}) {
  const { t, pick } = useI18n();
  const { meta, refreshMeta, toast } = useApp();
  const [changingPassword, setChangingPassword] = useState(false);

  if (!meta) return <div className="ops" data-theme="ops" aria-busy="true" />;
  if (!meta.staff) {
    return (
      <div className="ops" data-theme="ops">
        <EnvStrips />
        <StaffLogin />
      </div>
    );
  }
  const { staff } = meta;
  const signOut = () => void api('/api/staff/logout', { method: 'POST' }).then(refreshMeta);
  // Signed in with a temporary password: the server refuses everything else until it is replaced.
  if (staff.mustChangePassword) {
    return (
      <div className="ops" data-theme="ops">
        <EnvStrips />
        <main className="shell narrow stack" style={{ paddingTop: 48 }}>
          <div className="row">
            <BrandMark size={48} />
            <h1 className="h1">{t('pw.forcedTitle')}</h1>
          </div>
          <p className="muted">{t('pw.forcedHelp', { name: staff.fullName })}</p>
          <div className="card pad">
            <PasswordForm temporary onDone={() => void refreshMeta()} />
          </div>
          <div>
            <button type="button" className="btn quiet" onClick={signOut}>
              <LogOut size={18} aria-hidden="true" /> {t('staff.logout')}
            </button>
          </div>
        </main>
      </div>
    );
  }
  const tab = (key: typeof active, href: string, label: string) => (
    <Link
      href={href}
      className={`chip${active === key ? ' on' : ''}`}
      aria-current={active === key ? 'page' : undefined}
    >
      {label}
    </Link>
  );
  return (
    <div className="ops" data-theme="ops">
      <EnvStrips />
      <header className="ops-bar">
        <BrandMark size={36} />
        <strong>{pick(meta.shop.nameAr, meta.shop.nameEn)}</strong>
        <OpenBadge open={meta.open} />
        <nav className="row wrap" aria-label={t('staff.title')}>
          {staff.role && tab('board', '/staff', t('staff.board'))}
          {staff.role && tab('manage', '/staff/manage', t('staff.manage'))}
          {(staff.role === 'owner' || staff.role === 'manager') &&
            tab('menu', '/staff/menu', t('staff.menu'))}
          {(staff.role === 'owner' || staff.role === 'manager') &&
            tab('settings', '/staff/settings', t('staff.settings'))}
          {(staff.role === 'owner' || staff.role === 'manager') &&
            tab('team', '/staff/team', t('staff.team'))}
          {staff.role === 'owner' && tab('identity', '/staff/identity', t('staff.identity'))}
          {staff.role && (
            <Link href="/display" className="chip" target="_blank">
              {t('staff.display')}
            </Link>
          )}
          {staff.isDeveloper && tab('dev', '/dev', t('dev.title'))}
        </nav>
        <span className="grow" />
        {tools}
        <span className="small muted">
          {staff.fullName}
          {staff.role && ` · ${t(`role.${staff.role}` as Key)}`}
        </span>
        <LangToggle />
        <button
          type="button"
          className="icon-btn"
          aria-label={t('pw.change')}
          title={t('pw.change')}
          onClick={() => setChangingPassword(true)}
        >
          <KeyRound size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('staff.logout')}
          title={t('staff.logout')}
          onClick={signOut}
        >
          <LogOut size={20} aria-hidden="true" />
        </button>
      </header>
      {children}
      <Sheet open={changingPassword} onClose={() => setChangingPassword(false)} labelledBy="pw-title" small>
        <div className="sheet-body">
          <h1 id="pw-title" className="h2" style={{ paddingInlineEnd: 44 }}>
            {t('pw.change')}
          </h1>
          <PasswordForm
            temporary={false}
            onCancel={() => setChangingPassword(false)}
            onDone={() => {
              setChangingPassword(false);
              toast(t('pw.saved'));
            }}
          />
        </div>
      </Sheet>
    </div>
  );
}
