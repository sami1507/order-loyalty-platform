'use client';
import { Bell } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';

export function ReadyAlert({ orderRef, publicKey }: { orderRef: string; publicKey: string }) {
  const { t, locale } = useI18n();
  const path = '/api/track/' + encodeURIComponent(orderRef) + '/push';
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    const check = async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return;
      const result = await api<{ enabled: boolean }>(path, {
        body: { action: 'check', endpoint: sub.endpoint },
      });
      if (current) setEnabled(result.enabled);
    };
    void check()
      .catch(() => {
        if (current) setFailed(true);
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [path]);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      if (!enabled && (await Notification.requestPermission()) !== 'granted') throw new Error();
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active) throw new Error();
      let sub = await reg.pushManager.getSubscription();
      if (!enabled && !sub) {
        const key = Uint8Array.from(atob(publicKey.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
          c.charCodeAt(0),
        );
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      }
      if (!sub) {
        setEnabled(false);
        return;
      }
      const body = enabled
        ? { action: 'disable', endpoint: sub.endpoint }
        : { ...sub.toJSON(), action: 'enable', locale };
      const result = await api<{ enabled: boolean }>(path, { body });
      setEnabled(result.enabled);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="btn block"
        disabled={busy}
        aria-pressed={enabled}
        onClick={() => void toggle()}
      >
        <Bell size={18} aria-hidden="true" />
        {t(enabled ? 'track.pushStop' : 'track.pushStart')}
      </button>
      <p role="status" className="small muted">
        {t(failed ? 'track.pushFailed' : enabled ? 'track.pushOn' : 'track.pushHint')}
      </p>
    </>
  );
}
