'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { BrandMark, EnvStrips } from '../components';
import { useI18n } from '../i18n';
import { useLive } from '../live';

interface Screen {
  preparing: string[];
  ready: string[];
  nameAr: string;
  nameEn: string;
}

/** The screen customers look at in the shop: order numbers only, never a name or a phone. */
export default function DisplayPage() {
  const { t, pick } = useI18n();
  const [data, setData] = useState<Screen | null>(null);
  const load = useCallback(
    () =>
      api<Screen>('/api/display')
        .then(setData)
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useLive('/api/display/events', load, 5000);

  const list = (codes: string[]) =>
    codes.length === 0 ? (
      <p className="muted">{t('display.none')}</p>
    ) : (
      <div className="display-codes">
        {codes.map((c) => (
          <span key={c} className="num">
            {c}
          </span>
        ))}
      </div>
    );
  return (
    <div className="display" data-theme="ops">
      <div>
        <EnvStrips />
        <header className="ops-bar">
          <BrandMark size={44} />
          <strong style={{ fontSize: '1.5rem' }}>{data ? pick(data.nameAr, data.nameEn) : ''}</strong>
        </header>
      </div>
      <main className="display-cols">
        <section className="display-col" aria-labelledby="d-prep">
          <h2 id="d-prep">{t('display.preparing')}</h2>
          {list(data?.preparing ?? [])}
        </section>
        <section className="display-col ready" aria-labelledby="d-ready" aria-live="polite">
          <h2 id="d-ready">{t('display.ready')}</h2>
          {list(data?.ready ?? [])}
        </section>
      </main>
    </div>
  );
}
