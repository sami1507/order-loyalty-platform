'use client';

import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Key } from '../dictionary';
import { useI18n } from '../i18n';

const MIN = 10; // the server enforces the same minimum

/**
 * "Current password, new password, again". Used on the screen a temporary
 * password leads to, and in the dialog behind the key button.
 */
export function PasswordForm({
  temporary,
  onDone,
  onCancel,
}: {
  temporary: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next.length < MIN) return setError(t('pw.err.password_short', { n: MIN }));
    if (next !== again) return setError(t('pw.err.mismatch'));
    setBusy(true);
    setError(null);
    try {
      await api('/api/staff/password', { body: { current, next } });
      onDone();
    } catch (err) {
      const code = err instanceof ApiError && err.status !== 0 ? err.code : '';
      const known = ['wrong_password', 'password_same', 'password_is_email', 'password_short'];
      setError(
        known.includes(code)
          ? t(`pw.err.${code}` as Key, { n: MIN })
          : err instanceof ApiError && err.status === 429
            ? err.message
            : t('common.error'),
      );
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label className="field">
        <span>{temporary ? t('pw.temporary') : t('pw.current')}</span>
        <input
          className="input"
          type="password"
          dir="ltr"
          required
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </label>
      <label className="field">
        <span>{t('pw.next')}</span>
        <input
          className="input"
          type="password"
          dir="ltr"
          required
          minLength={MIN}
          maxLength={200}
          autoComplete="new-password"
          aria-describedby="pw-rule"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <span id="pw-rule" className="small muted">
          {t('pw.rule', { n: MIN })}
        </span>
      </label>
      <label className="field">
        <span>{t('pw.again')}</span>
        <input
          className="input"
          type="password"
          dir="ltr"
          required
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
      </label>
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        {onCancel && (
          <button type="button" className="btn grow" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
        <button type="submit" className="btn primary grow" disabled={busy}>
          {t('pw.save')}
        </button>
      </div>
    </form>
  );
}
