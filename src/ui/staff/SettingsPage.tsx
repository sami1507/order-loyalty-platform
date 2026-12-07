'use client';

import { CalendarOff, Pencil, Plus, TicketPercent, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AdminCoupon, Interval, ShopSettings } from '@/server/shopSettings';
import { api, ApiError } from '../api';
import { OpenBadge, Sheet } from '../components';
import { dictionary, type Key } from '../dictionary';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { StaffShell } from './StaffShell';

type Result = { ok: true } | { ok: false; message: string };
type Send = (body: Record<string, unknown>, done: Key) => Promise<Result>;

const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** A closing time at or before the opening time means the period runs past midnight. */
const pastMidnight = (i: Interval) => i.closes <= i.opens;

// --------------------------------------------------------- weekly hours ---

function WeekEditor({ settings, send }: { settings: ShopSettings; send: Send }) {
  const { t } = useI18n();
  const saved = settings.week.days;
  const [days, setDays] = useState<Interval[][]>(() => saved.map((d) => d.map((i) => ({ ...i }))));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(days) !== JSON.stringify(saved);

  const change = (weekday: number, next: Interval[]) => {
    setError(null);
    setDays((all) => all.map((list, i) => (i === weekday ? next : list)));
  };

  async function save() {
    setBusy(true);
    const res = await send(
      { action: 'hours.save', signature: settings.week.signature, days },
      'set.hoursSaved',
    );
    setBusy(false);
    if (!res.ok) setError(res.message);
  }

  return (
    <section className="card pad stack" aria-labelledby="set-hours">
      <div className="spread">
        <h2 id="set-hours" className="h2">
          {t('set.hours')}
        </h2>
        <OpenBadge open={settings.open} />
      </div>
      <p className="small muted">{t('set.hoursHelp', { tz: settings.timeZone })}</p>

      <div>
        {days.map((list, weekday) => {
          const dayName = t(`day.${weekday}` as Key);
          return (
            <div key={weekday} className="set-day" role="group" aria-label={dayName} data-day={weekday}>
              <h3>{dayName}</h3>
              <div className="set-periods">
                {list.length === 0 && <span className="tag bad">{t('set.closedDay')}</span>}
                {list.map((period, index) => (
                  <div key={index} className="set-period">
                    <input
                      className="input num"
                      type="time"
                      required
                      value={period.opens}
                      aria-label={`${dayName} — ${t('set.opens')}`}
                      onChange={(e) =>
                        change(
                          weekday,
                          list.map((p, i) => (i === index ? { ...p, opens: e.target.value } : p)),
                        )
                      }
                    />
                    <span aria-hidden="true">–</span>
                    <input
                      className="input num"
                      type="time"
                      required
                      value={period.closes}
                      aria-label={`${dayName} — ${t('set.closes')}`}
                      onChange={(e) =>
                        change(
                          weekday,
                          list.map((p, i) => (i === index ? { ...p, closes: e.target.value } : p)),
                        )
                      }
                    />
                    {pastMidnight(period) && <span className="tag warn">{t('set.nextDay')}</span>}
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`${t('set.removePeriod')} — ${dayName}`}
                      title={t('set.removePeriod')}
                      onClick={() =>
                        change(
                          weekday,
                          list.filter((_, i) => i !== index),
                        )
                      }
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="btn sm"
                disabled={list.length >= 3}
                aria-label={`${t('set.addPeriod')} — ${dayName}`}
                onClick={() => change(weekday, [...list, { opens: '09:00', closes: '17:00' }])}
              >
                <Plus size={16} aria-hidden="true" /> {t('set.addPeriod')}
              </button>
            </div>
          );
        })}
      </div>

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
          onClick={() => {
            setDays(saved.map((d) => d.map((i) => ({ ...i }))));
            setError(null);
          }}
        >
          {t('set.discard')}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!dirty || busy || days.some((d) => d.some((i) => !i.opens || !i.closes))}
          onClick={() => void save()}
        >
          {t('set.saveHours')}
        </button>
      </div>

      <h3 className="h2">{t('set.preview')}</h3>
      <div className="set-preview">
        {settings.preview.map((d) => (
          <div
            key={d.date}
            className={`set-prev${d.date === settings.today ? ' today' : ''}`}
            data-date={d.date}
          >
            <strong>{t(`day.${d.weekday}` as Key)}</strong>
            <span className="small muted num">{shortDate(d.date)}</span>
            {d.date === settings.today && <span className="tag ember">{t('set.today')}</span>}
            {d.exception && <span className="tag warn">{t('set.exceptionTag')}</span>}
            {d.intervals.length === 0 ? (
              <span className="tag bad">{t('set.closedDay')}</span>
            ) : (
              d.intervals.map((i) => (
                <span key={i.opens} className="num small">
                  {i.opens}–{i.closes}
                  {i.nextDay && <span className="muted"> +1</span>}
                </span>
              ))
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

// ------------------------------------------------------ dated exceptions ---

function Exceptions({ settings, send }: { settings: ShopSettings; send: Send }) {
  const { t } = useI18n();
  const [date, setDate] = useState('');
  const [closed, setClosed] = useState(true);
  const [opens, setOpens] = useState('10:00');
  const [closes, setCloses] = useState('16:00');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await send(
      {
        action: 'exception.save',
        date,
        isClosed: closed,
        opens: closed ? null : opens,
        closes: closed ? null : closes,
        note: note.trim() || null,
      },
      'set.exceptionSaved',
    );
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setDate('');
    setNote('');
  }

  return (
    <section className="card pad stack" aria-labelledby="set-exceptions">
      <h2 id="set-exceptions" className="h2">
        <CalendarOff size={18} aria-hidden="true" /> {t('set.exceptions')}
      </h2>
      <p className="small muted">{t('set.exceptionsHelp')}</p>

      {settings.exceptions.length === 0 ? (
        <p className="muted">{t('set.noExceptions')}</p>
      ) : (
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
          {settings.exceptions.map((x) => (
            <li key={x.date} className="set-row" data-exception={x.date}>
              <span>
                <strong className="num">{x.date}</strong>{' '}
                {x.isClosed ? (
                  <span className="tag bad">{t('set.exClosed')}</span>
                ) : (
                  <span className="tag warn num">
                    {x.opens}–{x.closes}
                  </span>
                )}
                {x.note && <span className="small muted"> — {x.note}</span>}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('set.removeException', { date: x.date })}
                title={t('set.removeException', { date: x.date })}
                onClick={() =>
                  void send({ action: 'exception.delete', date: x.date }, 'set.exceptionRemoved')
                }
              >
                <Trash2 size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="stack" onSubmit={add}>
        <div className="madmin-grid set-grid">
          <label className="field">
            <span>{t('set.date')}</span>
            <input
              className="input num"
              type="date"
              required
              min={settings.today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label className="field">
            <span>
              {t('set.note')} <span className="muted small">({t('common.optional')})</span>
            </span>
            <input className="input" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        <fieldset className="group">
          <legend className="sr">{t('set.exceptions')}</legend>
          <label className="opt">
            <input type="radio" name="exception-kind" checked={closed} onChange={() => setClosed(true)} />
            <span>{t('set.exClosed')}</span>
          </label>
          <label className="opt">
            <input type="radio" name="exception-kind" checked={!closed} onChange={() => setClosed(false)} />
            <span>{t('set.exSpecial')}</span>
          </label>
        </fieldset>
        {!closed && (
          <div className="set-period">
            <input
              className="input num"
              type="time"
              required
              value={opens}
              aria-label={t('set.opens')}
              onChange={(e) => setOpens(e.target.value)}
            />
            <span aria-hidden="true">–</span>
            <input
              className="input num"
              type="time"
              required
              value={closes}
              aria-label={t('set.closes')}
              onChange={(e) => setCloses(e.target.value)}
            />
            {closes <= opens && <span className="tag warn">{t('set.nextDay')}</span>}
          </div>
        )}
        {error && (
          <p className="notice bad" role="alert">
            {error}
          </p>
        )}
        <div>
          <button type="submit" className="btn primary" disabled={busy || !date}>
            {t('set.addException')}
          </button>
        </div>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- coupons ---

type CouponState = 'active' | 'off' | 'scheduled' | 'expired' | 'used';
function couponState(c: AdminCoupon, today: string): CouponState {
  if (!c.isActive) return 'off';
  if (c.maxUses !== null && c.usedCount >= c.maxUses) return 'used';
  if (c.startsOn && c.startsOn > today) return 'scheduled';
  if (c.endsOn && c.endsOn < today) return 'expired';
  return 'active';
}

function CouponForm({
  coupon,
  send,
  onDone,
}: {
  coupon: AdminCoupon | null;
  send: Send;
  onDone: () => void;
}) {
  const { t, locale } = useI18n();
  const { meta } = useApp();
  const [code, setCode] = useState(coupon?.code ?? '');
  const [kind, setKind] = useState<'percent' | 'amount'>(coupon?.kind ?? 'percent');
  const [value, setValue] = useState(
    coupon ? String(coupon.kind === 'percent' ? coupon.value : coupon.value / 100) : '',
  );
  const [minOrder, setMinOrder] = useState(coupon ? String(coupon.minSubtotalMinor / 100) : '0');
  const [maxUses, setMaxUses] = useState(coupon?.maxUses ? String(coupon.maxUses) : '');
  const [startsOn, setStartsOn] = useState(coupon?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(coupon?.endsOn ?? '');
  const [active, setActive] = useState(coupon?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // "₪" rather than "ILS" next to the amount fields.
  const currency = meta
    ? (new Intl.NumberFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
        style: 'currency',
        currency: meta.shop.currency,
      })
        .formatToParts(0)
        .find((part) => part.type === 'currency')?.value ?? meta.shop.currency)
    : '';

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = Number(value);
    const min = Number(minOrder || 0);
    const uses = maxUses.trim() === '' ? null : Number(maxUses);
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !Number.isFinite(min) ||
      min < 0 ||
      (uses !== null && !(uses >= 1))
    ) {
      return setError(t('set.err.validation'));
    }
    setBusy(true);
    setError(null);
    const res = await send(
      {
        action: 'coupon.save',
        ...(coupon ? { id: coupon.id, version: coupon.version } : {}),
        code: code.trim().toUpperCase(),
        kind,
        value: kind === 'percent' ? Math.round(amount) : Math.round(amount * 100),
        minSubtotalMinor: Math.round(min * 100),
        maxUses: uses === null ? null : Math.round(uses),
        startsOn: startsOn || null,
        endsOn: endsOn || null,
        isActive: active,
      },
      'set.couponSaved',
    );
    setBusy(false);
    if (res.ok) onDone();
    else setError(res.message);
  }

  return (
    <form className="madmin-form" onSubmit={submit}>
      <div className="sheet-body">
        <h1 id="coupon-title" className="h2" style={{ paddingInlineEnd: 44 }}>
          {coupon ? t('set.editCoupon', { code: coupon.code }) : t('set.newCoupon')}
        </h1>
        <label className="field">
          <span>{t('set.code')}</span>
          <input
            className="input num"
            style={{ textAlign: 'start', textTransform: 'uppercase' }}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            minLength={3}
            maxLength={20}
            pattern="[A-Za-z0-9]{3,20}"
            autoComplete="off"
            autoCapitalize="characters"
            disabled={coupon !== null}
            aria-describedby="coupon-code-help"
          />
          <span id="coupon-code-help" className="small muted">
            {t('set.codeHelp')}
          </span>
        </label>
        <div className="madmin-grid set-grid">
          <label className="field">
            <span>{t('set.kind')}</span>
            <select
              className="input"
              value={kind}
              onChange={(e) => setKind(e.target.value as 'percent' | 'amount')}
            >
              <option value="percent">{t('set.kind.percent')}</option>
              <option value="amount">{t('set.kind.amount')}</option>
            </select>
          </label>
          <label className="field">
            <span>
              {kind === 'percent' ? t('set.value.percent') : `${t('set.value.amount')} (${currency})`}
            </span>
            <input
              className="input num"
              style={{ textAlign: 'start' }}
              inputMode="decimal"
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <label className="field">
            <span>
              {t('set.minOrder')} ({currency})
            </span>
            <input
              className="input num"
              style={{ textAlign: 'start' }}
              inputMode="decimal"
              value={minOrder}
              onChange={(e) => setMinOrder(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('set.maxUses')}</span>
            <input
              className="input num"
              style={{ textAlign: 'start' }}
              inputMode="numeric"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              aria-describedby="coupon-uses-help"
            />
            <span id="coupon-uses-help" className="small muted">
              {t('set.maxUsesHelp')}
            </span>
          </label>
          <label className="field">
            <span>
              {t('set.startsOn')} <span className="muted small">({t('common.optional')})</span>
            </span>
            <input
              className="input num"
              type="date"
              value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
            />
          </label>
          <label className="field">
            <span>
              {t('set.endsOn')} <span className="muted small">({t('common.optional')})</span>
            </span>
            <input
              className="input num"
              type="date"
              value={endsOn}
              min={startsOn || undefined}
              onChange={(e) => setEndsOn(e.target.value)}
            />
          </label>
        </div>
        <label className="switch" style={{ borderBottom: 0 }}>
          <span>{t('set.active')}</span>
          <input
            type="checkbox"
            role="switch"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
        </label>
        {error && (
          <p className="notice bad" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn grow" onClick={onDone}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn primary grow" disabled={busy}>
          {t('set.saveCoupon')}
        </button>
      </div>
    </form>
  );
}

function Coupons({ settings, send }: { settings: ShopSettings; send: Send }) {
  const { t } = useI18n();
  const { money } = useApp();
  // `undefined`: closed · `null`: a new code · a coupon: editing it.
  const [editing, setEditing] = useState<AdminCoupon | null | undefined>(undefined);
  const tone: Record<CouponState, string> = {
    active: 'ok',
    off: '',
    scheduled: 'warn',
    expired: 'bad',
    used: 'bad',
  };

  return (
    <section className="card pad stack" aria-labelledby="set-coupons">
      <div className="spread">
        <h2 id="set-coupons" className="h2">
          <TicketPercent size={18} aria-hidden="true" /> {t('set.coupons')}
        </h2>
        <button type="button" className="btn sm primary" onClick={() => setEditing(null)}>
          <Plus size={16} aria-hidden="true" /> {t('set.newCoupon')}
        </button>
      </div>
      <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
        {settings.coupons.map((c) => {
          const state = couponState(c, settings.today);
          return (
            <li key={c.id} className={`set-row${state === 'active' ? '' : ' off'}`} data-coupon={c.code}>
              <span className="stack" style={{ gap: 4 }}>
                <span className="row wrap">
                  <strong className="set-code num">{c.code}</strong>
                  <span className={`tag ${tone[state]}`}>{t(`set.state.${state}` as Key)}</span>
                </span>
                <span className="small muted">
                  <span className="num">
                    {t('set.off', { value: c.kind === 'percent' ? `${c.value}%` : money(c.value) })}
                  </span>
                  {c.minSubtotalMinor > 0 && (
                    <span className="num"> · {t('set.min', { value: money(c.minSubtotalMinor) })}</span>
                  )}
                  <span className="num">
                    {' · '}
                    {c.maxUses === null
                      ? t('set.usesUnlimited', { used: c.usedCount })
                      : t('set.uses', { used: c.usedCount, max: c.maxUses })}
                  </span>
                  {c.startsOn && <span className="num"> · {t('set.from', { date: c.startsOn })}</span>}
                  {c.endsOn && <span className="num"> · {t('set.until', { date: c.endsOn })}</span>}
                </span>
              </span>
              <button
                type="button"
                className="btn sm"
                onClick={() => setEditing(c)}
                aria-label={t('set.editCoupon', { code: c.code })}
              >
                <Pencil size={16} aria-hidden="true" /> {t('madmin.edit')}
              </button>
            </li>
          );
        })}
      </ul>

      <Sheet open={editing !== undefined} onClose={() => setEditing(undefined)} labelledBy="coupon-title">
        {editing !== undefined && (
          <CouponForm
            // A newer copy fetched after a conflict reopens the form on it.
            key={editing ? `${editing.id}:${editing.version}` : 'new'}
            coupon={editing ? (settings.coupons.find((c) => c.id === editing.id) ?? editing) : null}
            send={send}
            onDone={() => setEditing(undefined)}
          />
        )}
      </Sheet>
    </section>
  );
}

// ------------------------------------------------------------------ page ---

function SettingsScreen() {
  const { t } = useI18n();
  const { toast, refreshMeta } = useApp();
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [problem, setProblem] = useState<'denied' | 'failed' | null>(null);

  const load = useCallback(async () => {
    try {
      setSettings(await api<ShopSettings>('/api/staff/settings'));
      setProblem(null);
    } catch (err) {
      setProblem(err instanceof ApiError && err.status === 403 ? 'denied' : 'failed');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const send = useCallback<Send>(
    async (body, done) => {
      try {
        const res = await api<{ settings: ShopSettings }>('/api/staff/settings', { body });
        setSettings(res.settings);
        toast(t(done));
        void refreshMeta(); // the open / closed badge may have changed
        return { ok: true };
      } catch (err) {
        const code = err instanceof ApiError && err.status !== 0 ? err.code : null;
        const details = err instanceof ApiError ? err.details : null;
        // Someone else saved first: show their version before the user decides again.
        if (code === 'stale_settings') await load();
        const key = `set.err.${code}`;
        const message =
          code && key in dictionary.ar
            ? t(key as Key, {
                day: typeof details?.weekday === 'number' ? t(`day.${details.weekday}` as Key) : '',
                used: details?.used ?? '',
              })
            : t('common.error');
        return { ok: false, message };
      }
    },
    [load, refreshMeta, t, toast],
  );

  if (problem === 'denied') {
    return (
      <p className="notice warn" style={{ margin: 16 }}>
        {t('set.err.role_required')}
      </p>
    );
  }
  if (problem === 'failed' && !settings) {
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
  if (!settings) return <div className="shell" aria-busy="true" />;

  return (
    <main className="shell stack" style={{ gap: 22 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1 className="h1">{t('set.title')}</h1>
        <p className="muted">{t('set.intro')}</p>
      </div>
      {/* Remount on a new signature so the draft starts from what the server now holds. */}
      <WeekEditor key={settings.week.signature} settings={settings} send={send} />
      <Exceptions settings={settings} send={send} />
      <Coupons settings={settings} send={send} />
    </main>
  );
}

export default function SettingsPage() {
  const { t } = useI18n();
  const { meta } = useApp();
  return (
    <StaffShell active="settings">
      {meta?.staff && !meta.staff.role ? (
        <p className="notice warn" style={{ margin: 16 }}>
          {t('staff.noMembership')}
        </p>
      ) : (
        <SettingsScreen />
      )}
    </StaffShell>
  );
}
