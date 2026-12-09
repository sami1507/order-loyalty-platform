'use client';

import { Lock, MapPin } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { IdentityValues, ShopIdentity } from '@/server/identity';
import { api, ApiError } from '../api';
import { dictionary, type Key } from '../dictionary';
import { formatMoney, useI18n } from '../i18n';
import { useApp } from '../store';
import { StaffShell } from './StaffShell';

/** The form keeps what was typed; numbers are parsed when saving. */
type Draft = { [K in keyof IdentityValues]: IdentityValues[K] extends boolean ? boolean : string };

const MONEY = ['serviceFeeMinor', 'loyaltyBlockValueMinor'] as const;
function toDraft(v: IdentityValues): Draft {
  const draft = Object.fromEntries(
    Object.entries(v).map(([k, value]) => [
      k,
      typeof value === 'boolean' ? value : value === null ? '' : String(value),
    ]),
  ) as Draft;
  for (const key of MONEY) draft[key] = String(v[key] / 100);
  draft.taxRateBp = String(v.taxRateBp / 100); // shown as a percentage
  return draft;
}
/** Returns the values to send, or the first field that is not a usable number. */
function fromDraft(d: Draft): IdentityValues | { invalid: keyof IdentityValues } {
  const whole = ['basePrepMin', 'basePrepMax', 'loyaltyEarnPerUnit', 'loyaltyBlockPoints'] as const;
  const numbers: Partial<Record<keyof IdentityValues, number>> = {};
  for (const key of whole) numbers[key] = Number(d[key]);
  for (const key of MONEY) numbers[key] = Math.round(Number(d[key]) * 100);
  numbers.taxRateBp = Math.round(Number(d.taxRateBp) * 100);
  numbers.latitude = Number(d.latitude);
  numbers.longitude = Number(d.longitude);
  for (const [key, n] of Object.entries(numbers) as [keyof IdentityValues, number][]) {
    const mustBeWhole = (whole as readonly string[]).includes(key);
    if (d[key] === '' || !Number.isFinite(n) || (mustBeWhole && !Number.isInteger(n)))
      return { invalid: key };
  }
  return { ...(d as unknown as IdentityValues), ...numbers } as IdentityValues;
}

function Section({
  id,
  title,
  help,
  children,
}: {
  id: string;
  title: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <section className="card pad stack" aria-labelledby={id}>
      <h2 id={id} className="h2">
        {title}
      </h2>
      {help && <p className="small muted">{help}</p>}
      {children}
    </section>
  );
}

function IdentityForm({
  identity,
  onSaved,
}: {
  identity: ShopIdentity;
  onSaved: (next: ShopIdentity) => void;
}) {
  const { t, locale } = useI18n();
  const { toast, refreshMeta } = useApp();
  const [draft, setDraft] = useState<Draft>(() => toDraft(identity.values));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(identity.values));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setError(null);
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const input = (
    key: keyof Draft,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
    help?: string,
  ) => (
    <label className="field">
      <span>{label}</span>
      <input
        className={`input${props.inputMode ? ' num' : ''}`}
        style={props.inputMode ? { textAlign: 'start' } : undefined}
        value={draft[key] as string}
        onChange={(e) => set(key, e.target.value as never)}
        aria-describedby={help ? `idn-${key}-help` : undefined}
        {...props}
      />
      {help && (
        <span id={`idn-${key}-help`} className="small muted">
          {help}
        </span>
      )}
    </label>
  );
  // Policies are a sentence or two: a text area shows all of it.
  const area = (key: 'cancelPolicyAr' | 'cancelPolicyEn', label: string, dir: 'rtl' | 'ltr') => (
    <label className="field">
      <span>
        {label} <span className="muted small">({t('common.optional')})</span>
      </span>
      <textarea
        className="input"
        dir={dir}
        maxLength={300}
        value={draft[key]}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const toggle = (key: 'isDemo' | 'isDemoLocation', label: string, help: string) => (
    <label className="switch" style={{ borderBottom: 0 }}>
      <span>
        {label}
        <br />
        <span className="small muted">{help}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={draft[key]}
        onChange={(e) => set(key, e.target.checked)}
      />
    </label>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    const values = fromDraft(draft);
    if ('invalid' in values) return setError(t('idn.err.number'));
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ changed: string[]; identity: ShopIdentity }>('/api/staff/identity', {
        body: { signature: identity.signature, values },
      });
      toast(t('idn.saved'));
      void refreshMeta(); // the header, the customer pages and the open badge read from it
      onSaved(res.identity);
    } catch (err) {
      const code = err instanceof ApiError && err.status !== 0 ? err.code : null;
      const key = `idn.err.${code}`;
      setError(code && key in dictionary.ar ? t(key as Key) : t('common.error'));
      if (code === 'stale_identity') onSaved(await api<ShopIdentity>('/api/staff/identity'));
      setBusy(false);
    }
  }

  // A worked example in the owner's own numbers, so the rule cannot be misread.
  const currency = identity.values.currency;
  const blockValue = Math.round(Number(draft.loyaltyBlockValueMinor) * 100);
  const example =
    Number.isFinite(blockValue) && Number(draft.loyaltyBlockPoints) > 0
      ? t('idn.loyaltyExample', {
          earn: draft.loyaltyEarnPerUnit || '0',
          unit: formatMoney(100, currency, locale),
          block: draft.loyaltyBlockPoints,
          value: formatMoney(blockValue, currency, locale),
        })
      : '';
  const fixed = identity.locked ? t('idn.lockedHelp') : t('idn.unlockedHelp');

  return (
    <form className="stack" style={{ gap: 22 }} onSubmit={submit} noValidate>
      <Section id="idn-names" title={t('idn.names')}>
        <div className="madmin-grid set-grid">
          {input('nameAr', t('idn.nameAr'), { required: true, maxLength: 60, dir: 'rtl' })}
          {input('nameEn', t('idn.nameEn'), { required: true, maxLength: 60, dir: 'ltr' })}
          {input('taglineAr', t('idn.taglineAr'), { maxLength: 120, dir: 'rtl' })}
          {input('taglineEn', t('idn.taglineEn'), { maxLength: 120, dir: 'ltr' })}
        </div>
        <label className="field">
          <span>{t('idn.kind')}</span>
          <select className="input" value={draft.kind} onChange={(e) => set('kind', e.target.value)}>
            {identity.kinds.map((k) => (
              <option key={k} value={k}>
                {t(`idn.kind.${k}` as Key)}
              </option>
            ))}
          </select>
        </label>
        {toggle('isDemo', t('idn.isDemo'), t('idn.isDemoHelp'))}
      </Section>

      <Section id="idn-place" title={t('idn.place')}>
        <div className="madmin-grid set-grid">
          {input('branchNameAr', t('idn.branchAr'), { required: true, maxLength: 60, dir: 'rtl' })}
          {input('branchNameEn', t('idn.branchEn'), { required: true, maxLength: 60, dir: 'ltr' })}
          {input('addressAr', t('idn.addressAr'), { required: true, maxLength: 160, dir: 'rtl' })}
          {input('addressEn', t('idn.addressEn'), { required: true, maxLength: 160, dir: 'ltr' })}
          {input('latitude', t('idn.latitude'), { inputMode: 'decimal', required: true })}
          {input('longitude', t('idn.longitude'), { inputMode: 'decimal', required: true })}
        </div>
        <p className="small">
          <MapPin size={15} aria-hidden="true" />{' '}
          <a
            href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(draft.latitude)}&mlon=${encodeURIComponent(draft.longitude)}#map=17/${encodeURIComponent(draft.latitude)}/${encodeURIComponent(draft.longitude)}`}
            target="_blank"
            rel="noreferrer"
          >
            {t('idn.checkMap')}
          </a>
        </p>
        {input(
          'phone',
          t('idn.phone'),
          { type: 'tel', inputMode: 'tel', maxLength: 24 },
          t('common.optional'),
        )}
        {toggle('isDemoLocation', t('idn.isDemoLocation'), t('idn.isDemoLocationHelp'))}
      </Section>

      <Section id="idn-prep" title={t('idn.prep')} help={t('idn.prepHelp')}>
        <div className="madmin-grid set-grid">
          {input('basePrepMin', t('idn.prepMin'), { inputMode: 'numeric', required: true })}
          {input('basePrepMax', t('idn.prepMax'), { inputMode: 'numeric', required: true })}
        </div>
        <div className="madmin-grid set-grid">
          {area('cancelPolicyAr', t('idn.policyAr'), 'rtl')}
          {area('cancelPolicyEn', t('idn.policyEn'), 'ltr')}
        </div>
      </Section>

      <Section id="idn-money" title={t('idn.money')} help={t('idn.moneyHelp')}>
        <div className="madmin-grid set-grid">
          {input('serviceFeeMinor', `${t('idn.fee')} (${currency})`, {
            inputMode: 'decimal',
            required: true,
          })}
          {input('taxRateBp', t('idn.tax'), { inputMode: 'decimal', required: true })}
        </div>
      </Section>

      <Section id="idn-loyalty" title={t('idn.loyalty')}>
        <div className="madmin-grid set-grid">
          {input(
            'loyaltyEarnPerUnit',
            t('idn.earn'),
            { inputMode: 'numeric', required: true },
            t('idn.earnHelp'),
          )}
          {input('loyaltyBlockPoints', t('idn.block'), { inputMode: 'numeric', required: true })}
          {input('loyaltyBlockValueMinor', `${t('idn.blockValue')} (${currency})`, {
            inputMode: 'decimal',
            required: true,
          })}
        </div>
        {example && <p className="notice">{example}</p>}
      </Section>

      <Section id="idn-fixed" title={t('idn.fixed')}>
        <p className={`notice${identity.locked ? ' warn' : ''}`}>
          {identity.locked && <Lock size={18} aria-hidden="true" />}
          <span>{fixed}</span>
        </p>
        <div className="madmin-grid set-grid">
          {input('currency', t('idn.currency'), {
            maxLength: 3,
            dir: 'ltr',
            disabled: identity.locked,
            autoCapitalize: 'characters',
          })}
          {input('timeZone', t('idn.timeZone'), { maxLength: 64, dir: 'ltr', disabled: identity.locked })}
        </div>
      </Section>

      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
      <div className="set-bar">
        {dirty && <span className="tag warn">{t('set.unsaved')}</span>}
        <span className="grow" />
        <button
          type="button"
          className="btn"
          disabled={!dirty || busy}
          onClick={() => setDraft(toDraft(identity.values))}
        >
          {t('set.discard')}
        </button>
        <button type="submit" className="btn primary" disabled={!dirty || busy}>
          {t('idn.save')}
        </button>
      </div>
    </form>
  );
}

function IdentityScreen() {
  const { t } = useI18n();
  const [identity, setIdentity] = useState<ShopIdentity | null>(null);
  const [problem, setProblem] = useState<'denied' | 'failed' | null>(null);

  const load = useCallback(async () => {
    try {
      setIdentity(await api<ShopIdentity>('/api/staff/identity'));
      setProblem(null);
    } catch (err) {
      setProblem(err instanceof ApiError && err.status === 403 ? 'denied' : 'failed');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (problem === 'denied') {
    return (
      <p className="notice warn" style={{ margin: 16 }}>
        {t('idn.err.role_required')}
      </p>
    );
  }
  if (problem === 'failed' && !identity) {
    return (
      <div className="shell stack">
        <p className="notice bad" role="alert">
          {t('common.error')}
        </p>
        <div>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('common.retry')}
          </button>
        </div>
      </div>
    );
  }
  if (!identity) return <div className="shell" aria-busy="true" />;

  return (
    <main className="shell stack" style={{ gap: 22 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1 className="h1">{t('idn.title')}</h1>
        <p className="muted">{t('idn.intro')}</p>
      </div>
      {/* A new fingerprint means newer data: start the form again from it. */}
      <IdentityForm key={identity.signature} identity={identity} onSaved={setIdentity} />
    </main>
  );
}

export default function IdentityPage() {
  const { t } = useI18n();
  const { meta } = useApp();
  return (
    <StaffShell active="identity">
      {meta?.staff && !meta.staff.role ? (
        <p className="notice warn" style={{ margin: 16 }}>
          {t('staff.noMembership')}
        </p>
      ) : (
        <IdentityScreen />
      )}
    </StaffShell>
  );
}
