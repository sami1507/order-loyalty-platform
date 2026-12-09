'use client';

import { Copy, KeyRound, Pencil, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Team, TeamMember } from '@/server/team';
import type { StaffRole } from '@/shared/types';
import { api, ApiError } from '../api';
import { Sheet } from '../components';
import { dictionary, type Key } from '../dictionary';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { StaffShell } from './StaffShell';

type Result = { ok: true; temporaryPassword: string | null } | { ok: false; message: string };
type Send = (body: Record<string, unknown>) => Promise<Result>;
/** `null`: a new account · a member: editing them. */
type Editing = TeamMember | null | undefined;

/** A temporary password, shown exactly once to the person who has to hand it over. */
function OneTimePassword({
  email,
  password,
  onClose,
}: {
  email: string;
  password: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div className="sheet-body">
      <h1 id="team-dialog" className="h2" style={{ paddingInlineEnd: 44 }}>
        {t('team.tempTitle')}
      </h1>
      <p className="muted">
        <bdi>{email}</bdi>
      </p>
      <p className="team-secret num" data-testid="temporary-password">
        {password}
      </p>
      <p className="notice warn">{t('team.tempHelp')}</p>
      <div className="row">
        <button
          type="button"
          className="btn grow"
          onClick={() =>
            void navigator.clipboard?.writeText(password).then(
              () => setCopied(true),
              () => undefined,
            )
          }
        >
          <Copy size={16} aria-hidden="true" /> {copied ? t('team.copied') : t('team.copy')}
        </button>
        <button type="button" className="btn primary grow" onClick={onClose}>
          {t('team.tempDone')}
        </button>
      </div>
    </div>
  );
}

function MemberForm({
  team,
  member,
  send,
  onSaved,
  onCancel,
}: {
  team: Team;
  member: TeamMember | null;
  send: Send;
  onSaved: (email: string, temporaryPassword: string | null) => void;
  onCancel: () => void;
}) {
  const { t, pick } = useI18n();
  const [email, setEmail] = useState(member?.email ?? '');
  const [fullName, setFullName] = useState(member?.fullName ?? '');
  const [role, setRole] = useState<StaffRole>(member?.role ?? team.assignableRoles.at(-1) ?? 'cashier');
  const [station, setStation] = useState(member?.stationCode ?? team.stations[0]?.code ?? '');
  const [active, setActive] = useState(member?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Nobody changes their own role or switches themselves off; the server refuses it too.
  const self = member?.isMe ?? false;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const common = { fullName: fullName.trim(), role, stationCode: role === 'prep' ? station : null };
    const res = await send(
      member
        ? { action: 'member.update', id: member.id, version: member.version, ...common, isActive: active }
        : { action: 'member.create', email: email.trim(), ...common },
    );
    setBusy(false);
    if (res.ok) onSaved(member?.email ?? email.trim().toLowerCase(), res.temporaryPassword);
    else setError(res.message);
  }

  return (
    <form className="madmin-form" onSubmit={submit}>
      <div className="sheet-body">
        <h1 id="team-dialog" className="h2" style={{ paddingInlineEnd: 44 }}>
          {member ? t('team.edit', { name: member.fullName }) : t('team.new')}
        </h1>
        <label className="field">
          <span>{t('team.name')}</span>
          <input
            className="input"
            required
            minLength={2}
            maxLength={80}
            autoComplete="off"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('staff.email')}</span>
          <input
            className="input"
            type="email"
            dir="ltr"
            required
            maxLength={120}
            autoComplete="off"
            disabled={member !== null}
            aria-describedby="team-email-help"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <span id="team-email-help" className="small muted">
            {member ? t('team.emailFixed') : t('team.emailHelp')}
          </span>
        </label>
        <div className="madmin-grid set-grid">
          <label className="field">
            <span>{t('team.role')}</span>
            <select
              className="input"
              value={role}
              disabled={self}
              onChange={(e) => setRole(e.target.value as StaffRole)}
            >
              {team.assignableRoles.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}` as Key)}
                </option>
              ))}
            </select>
          </label>
          {role === 'prep' && (
            <label className="field">
              <span>{t('team.station')}</span>
              <select className="input" value={station} onChange={(e) => setStation(e.target.value)}>
                {team.stations.map((s) => (
                  <option key={s.code} value={s.code}>
                    {pick(s.nameAr, s.nameEn)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="small muted">{t(`team.can.${role}` as Key)}</p>
        {member && (
          <label className="switch" style={{ borderBottom: 0 }}>
            <span>
              {t('team.active')}
              <br />
              <span className="small muted">{self ? t('team.selfHelp') : t('team.activeHelp')}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={active}
              disabled={self}
              onChange={(e) => setActive(e.target.checked)}
            />
          </label>
        )}
        {!member && <p className="notice small">{t('team.newHelp')}</p>}
        {error && (
          <p className="notice bad" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn grow" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn primary grow" disabled={busy}>
          {member ? t('common.save') : t('team.create')}
        </button>
      </div>
    </form>
  );
}

function TeamScreen() {
  const { t, pick } = useI18n();
  const { toast } = useApp();
  const [team, setTeam] = useState<Team | null>(null);
  const [problem, setProblem] = useState<'denied' | 'failed' | null>(null);
  const [editing, setEditing] = useState<Editing>(undefined);
  const [resetting, setResetting] = useState<TeamMember | null>(null);
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setTeam(await api<Team>('/api/staff/team'));
      setProblem(null);
    } catch (err) {
      setProblem(err instanceof ApiError && err.status === 403 ? 'denied' : 'failed');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const send = useCallback<Send>(
    async (body) => {
      try {
        const res = await api<{ temporaryPassword: string | null; team: Team }>('/api/staff/team', { body });
        setTeam(res.team);
        return { ok: true, temporaryPassword: res.temporaryPassword };
      } catch (err) {
        const code = err instanceof ApiError && err.status !== 0 ? err.code : null;
        if (code === 'stale_team') await load(); // show the newer copy before they decide again
        const key = `team.err.${code}`;
        return { ok: false, message: code && key in dictionary.ar ? t(key as Key) : t('common.error') };
      }
    },
    [load, t],
  );

  if (problem === 'denied') {
    return (
      <p className="notice warn" style={{ margin: 16 }}>
        {t('team.err.role_required')}
      </p>
    );
  }
  if (problem === 'failed' && !team) {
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
  if (!team) return <div className="shell" aria-busy="true" />;

  const stationName = (code: string | null) => {
    const s = team.stations.find((x) => x.code === code);
    return s ? pick(s.nameAr, s.nameEn) : '';
  };
  const closeDialog = () => {
    setEditing(undefined);
    setResetting(null);
    setSecret(null);
  };

  return (
    <main className="shell stack" style={{ gap: 22 }}>
      <div className="spread" style={{ alignItems: 'start' }}>
        <div className="stack" style={{ gap: 6 }}>
          <h1 className="h1">{t('team.title')}</h1>
          <p className="muted">{t('team.intro')}</p>
        </div>
        <button type="button" className="btn primary" onClick={() => setEditing(null)}>
          <UserPlus size={18} aria-hidden="true" /> {t('team.new')}
        </button>
      </div>

      <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
        {team.members.map((m) => (
          <li key={m.id} className={`set-row${m.isActive ? '' : ' off'}`} data-member={m.email}>
            <span className="stack" style={{ gap: 4 }}>
              <span className="row wrap">
                <strong>{m.fullName}</strong>
                <span className="tag ember">
                  {t(`role.${m.role}` as Key)}
                  {m.role === 'prep' && m.stationCode && ` — ${stationName(m.stationCode)}`}
                </span>
                {m.isMe && <span className="tag">{t('team.you')}</span>}
                {!m.isActive && <span className="tag bad">{t('team.off')}</span>}
                {m.isActive && m.mustChangePassword && <span className="tag warn">{t('team.pending')}</span>}
              </span>
              <span className="small muted">
                <bdi>{m.email}</bdi>
              </span>
            </span>
            {m.canManage && (
              <span className="row wrap" style={{ justifyContent: 'end' }}>
                {!m.isMe && m.isActive && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => setResetting(m)}
                    aria-label={t('team.resetFor', { name: m.fullName })}
                  >
                    <KeyRound size={16} aria-hidden="true" /> {t('team.reset')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => setEditing(m)}
                  aria-label={t('team.edit', { name: m.fullName })}
                >
                  <Pencil size={16} aria-hidden="true" /> {t('madmin.edit')}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>

      <Sheet
        open={editing !== undefined || resetting !== null || secret !== null}
        onClose={closeDialog}
        labelledBy="team-dialog"
        small={secret !== null || resetting !== null}
      >
        {secret ? (
          <OneTimePassword email={secret.email} password={secret.password} onClose={closeDialog} />
        ) : resetting ? (
          <div className="sheet-body">
            <h1 id="team-dialog" className="h2" style={{ paddingInlineEnd: 44 }}>
              {t('team.resetFor', { name: resetting.fullName })}
            </h1>
            <p className="muted">{t('team.resetHelp')}</p>
            <div className="row">
              <button type="button" className="btn grow" autoFocus onClick={closeDialog}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn danger grow"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const res = await send({ action: 'member.reset_password', id: resetting.id });
                  setBusy(false);
                  if (res.ok && res.temporaryPassword)
                    setSecret({ email: resetting.email, password: res.temporaryPassword });
                  else {
                    closeDialog();
                    toast(res.ok ? t('common.error') : res.message, 'error');
                  }
                  setResetting(null);
                }}
              >
                {t('team.reset')}
              </button>
            </div>
          </div>
        ) : editing !== undefined ? (
          <MemberForm
            key={editing ? `${editing.id}:${editing.version}` : 'new'}
            team={team}
            member={editing ? (team.members.find((m) => m.id === editing.id) ?? editing) : null}
            send={send}
            onCancel={closeDialog}
            onSaved={(email, temporaryPassword) => {
              setEditing(undefined);
              if (temporaryPassword) setSecret({ email, password: temporaryPassword });
              else toast(t('team.saved'));
            }}
          />
        ) : null}
      </Sheet>
    </main>
  );
}

export default function TeamPage() {
  const { t } = useI18n();
  const { meta } = useApp();
  return (
    <StaffShell active="team">
      {meta?.staff && !meta.staff.role ? (
        <p className="notice warn" style={{ margin: 16 }}>
          {t('staff.noMembership')}
        </p>
      ) : (
        <TeamScreen />
      )}
    </StaffShell>
  );
}
