'use client';

import {
  BadgeCheck,
  Banknote,
  Check,
  Maximize,
  MapPin,
  Printer,
  Search,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StaffOrder, StaffRole } from '@/shared/types';
import { api, ApiError } from '../api';
import { PromptDialog } from '../components';
import type { Key } from '../dictionary';
import { useI18n } from '../i18n';
import { useLive, useTick } from '../live';
import { useApp } from '../store';
import { StaffShell } from './StaffShell';

interface Me {
  role: StaffRole;
  stationCode: string | null;
}
type Ask = { kind: 'reject' | 'cancel' | 'eta' | 'override' | 'complete'; order: StaffOrder };

/** A short two-tone chime, generated in the browser. Only plays after the staff member turned sound on. */
function chime(ctx: AudioContext) {
  [880, 1175].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.connect(gain).connect(ctx.destination);
    const start = ctx.currentTime + i * 0.18;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
    osc.start(start);
    osc.stop(start + 0.32);
  });
}

function Board() {
  const { t, L, pick } = useI18n();
  const { money, clock, toast } = useApp();
  const [orders, setOrders] = useState<StaffOrder[] | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [station, setStation] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [fresh, setFresh] = useState<number[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(false);
  const [printing, setPrinting] = useState<StaffOrder | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const known = useRef<Set<number> | null>(null);
  const soundRef = useRef(false);
  const now = useTick(15_000);

  const load = useCallback(async () => {
    try {
      const res = await api<{ orders: StaffOrder[]; me: Me }>('/api/staff/orders');
      setOrders(res.orders);
      setMe((prev) => {
        if (!prev && res.me.stationCode) setStation(res.me.stationCode);
        return res.me;
      });
      const pending = res.orders.filter((o) => o.status === 'pending');
      if (known.current) {
        const added = pending.filter((o) => !known.current!.has(o.id));
        if (added.length > 0) {
          setFresh((ids) => [...ids, ...added.map((o) => o.id)]);
          setTimeout(() => setFresh((ids) => ids.filter((id) => !added.some((o) => o.id === id))), 20_000);
          toast(t('staff.newOrder', { code: added.map((o) => o.code).join(', ') }), 'info');
          if (soundRef.current && audio.current) chime(audio.current);
        }
      }
      known.current = new Set(res.orders.map((o) => o.id));
    } catch {
      /* keep the last board; the next ping or poll retries */
    }
  }, [toast, t]);

  useEffect(() => {
    void load();
  }, [load]);
  const connected = useLive('/api/staff/events', load, 5000);

  const pendingCount = orders?.filter((o) => o.status === 'pending').length ?? 0;
  useEffect(() => {
    const base = t('staff.title');
    document.title = pendingCount > 0 ? `(${pendingCount}) ${base}` : base;
  }, [pendingCount, t]);

  async function act(order: StaffOrder, body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    try {
      await api(`/api/staff/orders/${order.id}`, { body });
      await load();
      return true;
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      if (code === 'wrong_pickup_code') setAskError(t('staff.wrongCode'));
      else if (code === 'items_not_ready') setAsk({ kind: 'override', order });
      else toast(err instanceof ApiError && err.status !== 0 ? err.message : t('common.error'), 'error');
      void load();
      return false;
    } finally {
      setBusy(false);
    }
  }

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (orders ?? []).filter(
      (o) =>
        (station === 'all' || o.items.some((i) => i.stationCode === station)) &&
        (!q || o.code.toLowerCase().includes(q) || o.contactName.toLowerCase().includes(q)),
    );
  }, [orders, station, search]);

  if (!orders || !me) return <div className="board" aria-busy="true" />;
  const front = me.role !== 'prep';
  const lead = me.role === 'owner' || me.role === 'manager';
  const stationName = (code: string) =>
    code === 'kitchen' || code === 'bar' ? t(`staff.station.${code}` as Key) : code;

  const card = (o: StaffOrder) => {
    const waiting = Math.max(0, Math.round((now - Date.parse(o.placedAt)) / 60000));
    const due = o.etaTo ? Math.round((Date.parse(o.etaTo) - now) / 60000) : null;
    const inProgress = o.status === 'accepted' || o.status === 'preparing';
    const late = inProgress && due !== null && due < 0;
    const items = station === 'all' ? o.items : o.items.filter((i) => i.stationCode === station);
    const mineWaiting = me.stationCode
      ? o.items.some((i) => i.stationCode === me.stationCode && !i.readyAt)
      : false;
    const unfinished = [...new Set(o.items.filter((i) => !i.readyAt).map((i) => i.stationCode))];
    return (
      <article
        key={o.id}
        className={`ocard${fresh.includes(o.id) ? ' is-new' : ''}${late ? ' is-late' : ''}${o.arrivedAt && o.status !== 'completed' ? ' is-arrived' : ''}`}
        data-order={o.code}
      >
        <div className="spread" style={{ alignItems: 'start' }}>
          <div>
            <div className="ocard-code num">{o.code}</div>
            <span className="small muted">
              <bdi>{o.contactName}</bdi>
              {front && (
                <>
                  <br />
                  <span className="num">{o.contactPhone}</span>
                </>
              )}
            </span>
          </div>
          <div className="row wrap" style={{ justifyContent: 'end' }}>
            {o.status === 'pending' && (
              <span className="tag warn num">{t('staff.waiting', { n: waiting })}</span>
            )}
            {inProgress && due !== null && (
              <span className={`tag num ${late ? 'bad' : 'ok'}`}>
                {late ? t('staff.late', { n: -due }) : t('staff.due', { n: due })}
              </span>
            )}
            {o.arrivedAt && o.status !== 'completed' && (
              <span className="tag ok">
                <MapPin size={13} aria-hidden="true" /> {t('staff.arrived')}
              </span>
            )}
            <span className={`tag ${o.paymentStatus === 'paid' ? 'ok' : ''}`}>
              {o.paymentStatus === 'paid' ? t('staff.paid') : t('staff.unpaid')}
            </span>
            {o.isMember && (
              <span className="tag">
                <BadgeCheck size={13} aria-hidden="true" /> {t('staff.member')}
              </span>
            )}
          </div>
        </div>

        <ul className="ocard-items">
          {items.map((i) => (
            <li key={i.id}>
              <span className="q num">{i.qty}×</span>
              <span>
                {L(i)}
                {i.options.length > 0 && (
                  <span className="small muted">
                    {' '}
                    — {i.options.map((op) => pick(op.nameAr, op.nameEn)).join(' · ')}
                  </span>
                )}
                {i.note && <strong className="small"> “{i.note}”</strong>}
              </span>
              <span className={`small ${i.readyAt ? 'done' : 'muted'}`}>
                {i.readyAt && <Check size={14} aria-hidden="true" />} {stationName(i.stationCode)}
              </span>
            </li>
          ))}
        </ul>
        {o.note && <p className="notice small">{o.note}</p>}
        <div className="spread small">
          <span className="num">{money(o.totalMinor)}</span>
          {inProgress && o.etaFrom && o.etaTo && (
            <span className="muted num">
              {t('staff.eta')}: {clock(o.etaFrom)}–{clock(o.etaTo)}
            </span>
          )}
          {(o.status === 'rejected' || o.status === 'cancelled') && (
            <span className="tag bad">{t(`track.status.${o.status}` as Key)}</span>
          )}
        </div>
        {(o.status === 'rejected' || o.status === 'cancelled') && o.closedReason && (
          <p className="small muted">
            {t('track.reason', {
              reason: o.closedReason === 'customer' ? t('track.reason.customer') : o.closedReason,
            })}
          </p>
        )}

        <div className="ocard-actions">
          {o.status === 'pending' && front && (
            <>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void act(o, { action: 'accept' })}
              >
                {t('staff.accept')}
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={busy}
                onClick={() => setAsk({ kind: 'reject', order: o })}
              >
                {t('staff.reject')}
              </button>
            </>
          )}
          {o.status === 'accepted' && (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void act(o, { action: 'start' })}
            >
              {t('staff.start')}
            </button>
          )}
          {inProgress && !front && mineWaiting && (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void act(o, { action: 'ready' })}
            >
              {t('staff.readyStation')}
            </button>
          )}
          {inProgress && front && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                unfinished.length > 0
                  ? setAsk({ kind: 'override', order: o })
                  : void act(o, { action: 'ready' })
              }
            >
              {t('staff.ready')}
            </button>
          )}
          {inProgress && front && (
            <>
              <button
                type="button"
                className="btn sm"
                disabled={busy}
                onClick={() => void act(o, { action: 'eta', addMinutes: 5 })}
                aria-label={`${t('staff.eta')} +5`}
              >
                +5
              </button>
              <button
                type="button"
                className="btn sm"
                disabled={busy}
                onClick={() => void act(o, { action: 'eta', addMinutes: 10 })}
                aria-label={`${t('staff.eta')} +10`}
              >
                +10
              </button>
              <button
                type="button"
                className="btn sm"
                disabled={busy}
                onClick={() => setAsk({ kind: 'eta', order: o })}
              >
                {t('staff.etaManual')}
              </button>
            </>
          )}
          {o.status === 'ready' && front && (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => setAsk({ kind: 'complete', order: o })}
            >
              {t('staff.handover')}
            </button>
          )}
          {front &&
            o.paymentStatus === 'unpaid' &&
            o.status !== 'rejected' &&
            o.status !== 'cancelled' &&
            o.status !== 'pending' && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void act(o, { action: 'pay' })}
              >
                <Banknote size={18} aria-hidden="true" /> {t('staff.pay')}
              </button>
            )}
          {lead && (inProgress || o.status === 'ready') && (
            <button
              type="button"
              className="btn sm danger"
              disabled={busy}
              onClick={() => setAsk({ kind: 'cancel', order: o })}
            >
              {t('staff.cancelOrder')}
            </button>
          )}
          {front && o.status !== 'pending' && (
            <button
              type="button"
              className="btn sm quiet"
              aria-label={`${t('staff.print')} ${o.code}`}
              onClick={() => {
                setPrinting(o);
                setTimeout(() => window.print(), 80);
              }}
            >
              <Printer size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </article>
    );
  };

  const column = (key: string, title: string, list: StaffOrder[]) => (
    <section className="col" aria-labelledby={`col-${key}`} data-col={key}>
      <div className="col-head">
        <h2 id={`col-${key}`} className="h2">
          {title}
        </h2>
        <span className="n num">{list.length}</span>
      </div>
      {list.length === 0 ? (
        <p className="muted small" style={{ padding: 8 }}>
          {t('staff.colEmpty')}
        </p>
      ) : (
        list.map(card)
      )}
    </section>
  );

  const prompt =
    ask &&
    {
      reject: {
        title: `${t('staff.reject')} ${ask.order.code}`,
        label: t('common.reason'),
        confirm: t('staff.reject'),
        danger: true,
      },
      cancel: {
        title: `${t('staff.cancelOrder')} ${ask.order.code}`,
        label: t('common.reason'),
        confirm: t('staff.cancelOrder'),
        danger: true,
      },
      override: {
        title: t('staff.readyOverride'),
        label: t('common.reason'),
        confirm: t('staff.ready'),
        danger: false,
      },
      eta: {
        title: `${t('staff.etaManual')} ${ask.order.code}`,
        label: t('common.reason'),
        confirm: t('common.save'),
        danger: false,
      },
      complete: {
        title: `${t('staff.handover')} ${ask.order.code}`,
        label: t('staff.pickupCode'),
        confirm: t('staff.handover'),
        danger: false,
      },
    }[ask.kind];

  return (
    <>
      <div className="ops-bar" style={{ position: 'static' }}>
        <div className="search grow" style={{ minWidth: 200 }}>
          <Search size={18} aria-hidden="true" />
          <input
            className="input"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('staff.search')}
            aria-label={t('staff.search')}
          />
        </div>
        <div className="row" role="group" aria-label={t('staff.station.all')}>
          {['all', 'kitchen', 'bar'].map((s) => (
            <button
              key={s}
              type="button"
              className="chip"
              aria-pressed={station === s}
              onClick={() => setStation(s)}
            >
              {t(`staff.station.${s}` as Key)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="chip"
          aria-pressed={sound}
          onClick={() => {
            const next = !sound;
            if (next) {
              audio.current ??= new AudioContext();
              void audio.current.resume();
              chime(audio.current); // lets the staff member hear what the alert sounds like
            }
            soundRef.current = next;
            setSound(next);
          }}
        >
          {sound ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}{' '}
          {sound ? t('staff.sound.on') : t('staff.sound.off')}
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('staff.fullscreen')}
          title={t('staff.fullscreen')}
          onClick={() =>
            void (document.fullscreenElement
              ? document.exitFullscreen()
              : document.documentElement.requestFullscreen?.())
          }
        >
          <Maximize size={20} aria-hidden="true" />
        </button>
        <span className={`live-dot${connected ? '' : ' off'}`}>
          {connected ? t('track.live') : t('track.polling')}
        </span>
      </div>

      <main className="board">
        {column(
          'pending',
          t('staff.col.pending'),
          visible.filter((o) => o.status === 'pending'),
        )}
        {column(
          'progress',
          t('staff.col.progress'),
          visible.filter((o) => o.status === 'accepted' || o.status === 'preparing'),
        )}
        {column(
          'ready',
          t('staff.col.ready'),
          visible.filter((o) => o.status === 'ready'),
        )}
        {column(
          'closed',
          t('staff.col.closed'),
          visible.filter((o) => ['completed', 'rejected', 'cancelled'].includes(o.status)).reverse(),
        )}
      </main>

      {prompt && ask && (
        <PromptDialog
          open
          title={prompt.title}
          label={prompt.label}
          confirmLabel={prompt.confirm}
          danger={prompt.danger}
          busy={busy}
          error={askError}
          inputMode={ask.kind === 'complete' ? 'numeric' : 'text'}
          minLength={ask.kind === 'complete' ? 4 : 3}
          onClose={() => {
            setAsk(null);
            setAskError(null);
          }}
          onSubmit={async (value) => {
            setAskError(null);
            const { kind, order } = ask;
            if (kind === 'eta') {
              const minutes = Number(
                (document.getElementById('eta-minutes') as HTMLInputElement | null)?.value,
              );
              if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) return;
              if (await act(order, { action: 'eta', minutesFromNow: minutes, reason: value })) setAsk(null);
              return;
            }
            const body =
              kind === 'reject'
                ? { action: 'reject', reason: value }
                : kind === 'cancel'
                  ? { action: 'cancel', reason: value }
                  : kind === 'override'
                    ? { action: 'ready', reason: value }
                    : { action: 'complete', pickupCode: value };
            if (await act(order, body)) setAsk(null);
          }}
        >
          {ask.kind === 'override' && (
            <p className="notice warn small">
              {t('staff.itemsNotReady', {
                stations: [
                  ...new Set(
                    ask.order.items.filter((i) => !i.readyAt).map((i) => stationName(i.stationCode)),
                  ),
                ].join('، '),
              })}
            </p>
          )}
          {ask.kind === 'eta' && (
            <label className="field">
              <span>{t('staff.etaMinutes')}</span>
              <input
                id="eta-minutes"
                className="input num"
                type="number"
                min={1}
                max={180}
                defaultValue={20}
                inputMode="numeric"
                required
              />
            </label>
          )}
        </PromptDialog>
      )}

      {printing && (
        <div className="receipt" aria-hidden="true">
          <h2>{printing.code}</h2>
          <p>{printing.contactName}</p>
          <hr />
          {printing.items.map((i) => (
            <p key={i.id}>
              {i.qty}× {L(i)} — {money(i.lineTotalMinor)}
              {i.options.length > 0 && (
                <>
                  <br />
                  {i.options.map((op) => pick(op.nameAr, op.nameEn)).join(' · ')}
                </>
              )}
              {i.note && (
                <>
                  <br />“{i.note}”
                </>
              )}
            </p>
          ))}
          <hr />
          <p>
            <strong>
              {t('cart.total')}: {money(printing.totalMinor)}
            </strong>
          </p>
          <p>
            {printing.paymentStatus === 'paid' ? t('staff.paid') : t('staff.unpaid')} · {t('checkout.cash')}
          </p>
          <p>{clock(printing.placedAt)}</p>
        </div>
      )}
    </>
  );
}

export default function BoardPage() {
  const { t } = useI18n();
  const { meta } = useApp();
  return (
    <StaffShell active="board">
      {meta?.staff && !meta.staff.role ? (
        <p className="notice warn" style={{ margin: 16 }}>
          {t('staff.noMembership')}
        </p>
      ) : (
        <Board />
      )}
    </StaffShell>
  );
}
