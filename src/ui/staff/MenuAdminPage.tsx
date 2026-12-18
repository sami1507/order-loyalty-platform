'use client';

import QRCode from 'qrcode';
import { ImageOff, Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import type { AdminProduct, MenuAdmin } from '@/server/menuAdmin';
import { api, ApiError } from '../api';
import { Sheet } from '../components';
import { dictionary, type Key } from '../dictionary';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { StaffShell } from './StaffShell';

type Tab = 'products' | 'options' | 'categories';
type Category = MenuAdmin['categories'][number];
type Group = MenuAdmin['groups'][number];
type Option = Group['options'][number];
type Result = { ok: true; id: number | null } | { ok: false; message: string; stale: boolean };
type Send = (body: Record<string, unknown>, done?: Key) => Promise<Result>;

/** "42" or "42.5" → 4200 / 4250. Empty or not a number → null. */
function toMinor(text: string): number | null {
  const value = Number(text.replace(',', '.'));
  if (text.trim() === '' || !Number.isFinite(value)) return null;
  return Math.round(value * 100);
}
const fromMinor = (minor: number) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));
const wholeOrNull = (text: string) => (text.trim() === '' ? null : Math.trunc(Number(text)));

/** "₪" rather than "ILS": what is left of a formatted amount once the digits are removed. */
function useCurrencySymbol() {
  const { money } = useApp();
  return money(0).replace(/[\d\s.,]/g, '') || '¤';
}

function useGroupRule() {
  const { t } = useI18n();
  return (g: Group) =>
    g.minSelect === 1 && g.maxSelect === 1
      ? t('madmin.groupRule.one')
      : g.minSelect === 0
        ? t('madmin.groupRule.optional', { max: g.maxSelect })
        : t('madmin.groupRule.range', { min: g.minSelect, max: g.maxSelect });
}

// --------------------------------------------------------------- product ---

function ProductForm({
  menu,
  product,
  send,
  onDone,
  onStale,
  note,
}: {
  menu: MenuAdmin;
  product: AdminProduct | null;
  send: Send;
  onDone: () => void;
  /** The copy being edited was outdated: the parent reopens the form on the fresh one. */
  onStale: (message: string) => void;
  note: string | null;
}) {
  const { t, L } = useI18n();
  const { money } = useApp();
  const rule = useGroupRule();
  const uid = useId();
  const currency = useCurrencySymbol();
  const [f, setF] = useState(() => ({
    nameAr: product?.nameAr ?? '',
    nameEn: product?.nameEn ?? '',
    descAr: product?.descAr ?? '',
    descEn: product?.descEn ?? '',
    price: product ? fromMinor(product.priceMinor) : '',
    categoryId: product?.categoryId ?? menu.categories[0]?.id ?? 0,
    stationCode: product?.stationCode ?? menu.stations[0]?.code ?? '',
    prep: String(product?.prepMinutes ?? 5),
    stock: product?.stockQty == null ? '' : String(product.stockQty),
    max: product?.maxPerOrder == null ? '' : String(product.maxPerOrder),
    isAvailable: product?.isAvailable ?? true,
    isFeatured: product?.isFeatured ?? false,
    image: product?.image ?? null,
    groupIds: product?.groupIds ?? [],
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) =>
    setF((old) => ({ ...old, [key]: value }));
  const priceMinor = toMinor(f.price);

  async function run(body: Record<string, unknown>, done: Key) {
    setBusy(true);
    setError(null);
    const result = await send(body, done);
    setBusy(false);
    if (result.ok) onDone();
    else if (result.stale) onStale(result.message);
    else setError(result.message);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (priceMinor === null || priceMinor < 0) return;
    void run(
      {
        action: 'product.save',
        ...(product ? { id: product.id, version: product.version } : {}),
        nameAr: f.nameAr,
        nameEn: f.nameEn,
        descAr: f.descAr || null,
        descEn: f.descEn || null,
        priceMinor,
        categoryId: f.categoryId,
        stationCode: f.stationCode,
        image: f.image,
        isAvailable: f.isAvailable,
        isFeatured: f.isFeatured,
        prepMinutes: Math.trunc(Number(f.prep)) || 0,
        stockQty: wholeOrNull(f.stock),
        maxPerOrder: wholeOrNull(f.max),
        groupIds: f.groupIds,
      },
      product ? 'madmin.saved' : 'madmin.created',
    );
  }

  return (
    <form className="madmin-form" onSubmit={submit} aria-busy={busy}>
      <div className="sheet-body">
        <h1 id="madmin-form-title" className="h2" style={{ paddingInlineEnd: 44 }}>
          {product ? t('madmin.editTitle', { name: L(product) }) : t('madmin.newTitle')}
        </h1>

        <div className="madmin-grid">
          <label className="field">
            <span>{t('madmin.nameAr')}</span>
            <input
              className="input"
              dir="rtl"
              lang="ar"
              required
              maxLength={80}
              value={f.nameAr}
              onChange={(e) => set('nameAr', e.target.value)}
              autoFocus={!product}
            />
          </label>
          <label className="field">
            <span>{t('madmin.nameEn')}</span>
            <input
              className="input"
              dir="ltr"
              lang="en"
              required
              maxLength={80}
              value={f.nameEn}
              onChange={(e) => set('nameEn', e.target.value)}
            />
          </label>
          <label className="field">
            <span>
              {t('madmin.descAr')} <span className="muted small">· {t('common.optional')}</span>
            </span>
            <textarea
              className="input"
              dir="rtl"
              lang="ar"
              maxLength={400}
              value={f.descAr}
              onChange={(e) => set('descAr', e.target.value)}
            />
          </label>
          <label className="field">
            <span>
              {t('madmin.descEn')} <span className="muted small">· {t('common.optional')}</span>
            </span>
            <textarea
              className="input"
              dir="ltr"
              lang="en"
              maxLength={400}
              value={f.descEn}
              onChange={(e) => set('descEn', e.target.value)}
            />
          </label>
        </div>

        <div className="madmin-grid three">
          <label className="field">
            <span>{t('madmin.price', { currency })}</span>
            <input
              className="input num"
              dir="ltr"
              inputMode="decimal"
              required
              pattern="[0-9]{1,5}([.,][0-9]{1,2})?"
              value={f.price}
              onChange={(e) => set('price', e.target.value)}
              aria-describedby={`${uid}-price`}
            />
            <span id={`${uid}-price`} className="small muted" aria-live="polite">
              {priceMinor !== null && priceMinor >= 0
                ? t('madmin.priceShown', { price: money(priceMinor) })
                : ' '}
            </span>
          </label>
          <label className="field">
            <span>{t('madmin.category')}</span>
            <select
              className="input"
              value={f.categoryId}
              onChange={(e) => set('categoryId', Number(e.target.value))}
            >
              {menu.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {L(c)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('madmin.station')}</span>
            <select
              className="input"
              value={f.stationCode}
              onChange={(e) => set('stationCode', e.target.value)}
            >
              {menu.stations.map((s) => (
                <option key={s.code} value={s.code}>
                  {L(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('madmin.prep')}</span>
            <input
              className="input num"
              type="number"
              min={0}
              max={120}
              required
              value={f.prep}
              onChange={(e) => set('prep', e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('madmin.stock')}</span>
            <input
              className="input num"
              type="number"
              min={0}
              max={100000}
              value={f.stock}
              onChange={(e) => set('stock', e.target.value)}
              aria-describedby={`${uid}-stock`}
            />
            <span id={`${uid}-stock`} className="small muted">
              {t('madmin.stockHelp')}
            </span>
          </label>
          <label className="field">
            <span>{t('madmin.maxPerOrder')}</span>
            <input
              className="input num"
              type="number"
              min={1}
              max={50}
              value={f.max}
              onChange={(e) => set('max', e.target.value)}
              aria-describedby={`${uid}-max`}
            />
            <span id={`${uid}-max`} className="small muted">
              {t('madmin.maxHelp')}
            </span>
          </label>
        </div>

        <div>
          <label className="switch">
            <span>{t('madmin.available')}</span>
            <input
              type="checkbox"
              role="switch"
              checked={f.isAvailable}
              onChange={(e) => set('isAvailable', e.target.checked)}
            />
          </label>
          <label className="switch">
            <span>{t('madmin.featured')}</span>
            <input
              type="checkbox"
              role="switch"
              checked={f.isFeatured}
              onChange={(e) => set('isFeatured', e.target.checked)}
            />
          </label>
        </div>

        {menu.groups.length > 0 && (
          <fieldset className="madmin-set">
            <legend className="label">{t('madmin.groups')}</legend>
            <div className="madmin-checks">
              {menu.groups.map((g) => (
                <label key={g.id} className="madmin-check">
                  <input
                    type="checkbox"
                    checked={f.groupIds.includes(g.id)}
                    onChange={(e) =>
                      set(
                        'groupIds',
                        e.target.checked ? [...f.groupIds, g.id] : f.groupIds.filter((id) => id !== g.id),
                      )
                    }
                  />
                  <span>
                    <strong>{L(g)}</strong>
                    <span className="small muted">
                      {' '}
                      · {rule(g)} · {t('madmin.optionsCount', { n: g.options.length })}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className="madmin-set">
          <legend className="label">{t('madmin.picture')}</legend>
          <div className="madmin-pics">
            <label className="madmin-pic">
              <input
                type="radio"
                name={`${uid}-pic`}
                className="sr"
                checked={f.image === null}
                onChange={() => set('image', null)}
              />
              <span className="madmin-pic-box" aria-hidden="true">
                <ImageOff size={22} />
              </span>
              <span className="sr">{t('madmin.noPicture')}</span>
            </label>
            {menu.images.map((src) => {
              const owner = menu.products.find((p) => p.image === src);
              const name = owner ? L(owner) : src.replace(/^.*\/|\.\w+$/g, '').replaceAll('-', ' ');
              return (
                <label key={src} className="madmin-pic" title={name}>
                  <input
                    type="radio"
                    name={`${uid}-pic`}
                    className="sr"
                    checked={f.image === src}
                    onChange={() => set('image', src)}
                  />
                  <img className="madmin-pic-box" src={src} alt="" width={72} height={54} loading="lazy" />
                  <span className="sr">{name}</span>
                </label>
              );
            })}
          </div>
          <p className="small muted">{t('madmin.pictureHelp')}</p>
        </fieldset>

        {product && (
          <div className="madmin-archive">
            <p className="small muted">{t('madmin.archiveHelp')}</p>
            <button
              type="button"
              className={`btn sm${product.archived ? '' : ' danger'}`}
              disabled={busy}
              onClick={() =>
                void run(
                  {
                    action: 'product.archive',
                    id: product.id,
                    version: product.version,
                    archived: !product.archived,
                  },
                  product.archived ? 'madmin.restoredDone' : 'madmin.archivedDone',
                )
              }
            >
              {product.archived ? t('madmin.restore') : t('madmin.archive')}
            </button>
          </div>
        )}

        {(error ?? note) && (
          <p className={`notice ${error ? 'bad' : 'warn'}`} role="alert">
            {error ?? note}
          </p>
        )}
        <p className="sr" aria-live="polite">
          {busy ? t('common.loading') : ''}
        </p>
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn grow" onClick={onDone} disabled={busy}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn primary grow" disabled={busy}>
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}

function Products({ menu, send }: { menu: MenuAdmin; send: Send }) {
  const { t, L, pick } = useI18n();
  const { money } = useApp();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<number | 'all' | 'archived'>('all');
  const [editingId, setEditingId] = useState<number | 'new' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Always the copy the server has now, so a reload after "someone else changed this" reopens the form on it.
  const editing = editingId === 'new' ? 'new' : (menu.products.find((p) => p.id === editingId) ?? null);
  const open = (id: number | 'new' | null) => {
    setNote(null);
    setEditingId(id);
  };
  const categories = useMemo(() => new Map(menu.categories.map((c) => [c.id, c])), [menu.categories]);
  const stations = useMemo(() => new Map(menu.stations.map((s) => [s.code, s])), [menu.stations]);
  const archivedCount = menu.products.filter((p) => p.archived).length;

  const needle = search.trim().toLowerCase();
  const shown = menu.products.filter((p) => {
    if (filter === 'archived' ? !p.archived : p.archived) return false;
    if (typeof filter === 'number' && p.categoryId !== filter) return false;
    return !needle || p.nameAr.toLowerCase().includes(needle) || p.nameEn.toLowerCase().includes(needle);
  });
  const chip = (key: typeof filter, label: string, count: number) => (
    <button
      key={String(key)}
      type="button"
      className="chip"
      aria-pressed={filter === key}
      onClick={() => setFilter(key)}
    >
      {label} <span className="num madmin-count">{count}</span>
    </button>
  );

  return (
    <section className="stack" aria-label={t('madmin.tab.products')}>
      <div className="madmin-tools">
        <label className="search grow">
          <Search size={20} aria-hidden="true" />
          <span className="sr">{t('madmin.search')}</span>
          <input
            className="input"
            type="search"
            placeholder={t('madmin.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button type="button" className="btn primary" onClick={() => open('new')}>
          <Plus size={20} aria-hidden="true" /> {t('madmin.add')}
        </button>
      </div>
      <div className="chips" role="group" aria-label={t('madmin.category')}>
        {chip('all', t('madmin.all'), menu.products.length - archivedCount)}
        {menu.categories.map((c) => chip(c.id, L(c), c.products))}
        {archivedCount > 0 && chip('archived', t('madmin.archived'), archivedCount)}
      </div>

      {shown.length === 0 ? (
        <div className="empty">
          <p>{t('madmin.noResults')}</p>
          {(needle || filter !== 'all') && (
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
            >
              {t('madmin.clearSearch')}
            </button>
          )}
        </div>
      ) : (
        <ul className="madmin-list">
          {shown.map((p) => {
            const category = categories.get(p.categoryId);
            const station = stations.get(p.stationCode);
            return (
              <li key={p.id} className={`madmin-row${p.archived ? ' off' : ''}`}>
                {p.image ? (
                  <img className="madmin-thumb" src={p.image} alt="" width={64} height={48} loading="lazy" />
                ) : (
                  <span className="madmin-thumb none" aria-hidden="true">
                    <ImageOff size={18} />
                  </span>
                )}
                <div className="madmin-main">
                  <strong>{L(p)}</strong>
                  <span className="small muted">
                    {category ? L(category) : ''}
                    {station ? ` · ${L(station)}` : ''} · {p.prepMinutes} {t('common.minutes')}
                  </span>
                  <span className="madmin-tags">
                    {p.archived && <span className="tag bad">{t('madmin.tag.archived')}</span>}
                    {!p.archived && !p.isAvailable && <span className="tag bad">{t('menu.soldOut')}</span>}
                    {!p.archived && category && !category.isVisible && (
                      <span className="tag warn">{t('madmin.tag.hidden')}</span>
                    )}
                    {p.stockQty !== null && (
                      <span className="tag warn num">{t('menu.left', { n: p.stockQty })}</span>
                    )}
                    {p.isFeatured && <span className="tag ember">{t('madmin.tag.featured')}</span>}
                  </span>
                </div>
                <span className="madmin-price num">{money(p.priceMinor)}</span>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => open(p.id)}
                  aria-label={`${t('madmin.edit')}: ${pick(p.nameAr, p.nameEn)}`}
                >
                  {t('madmin.edit')}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Sheet open={editing !== null} onClose={() => open(null)} labelledBy="madmin-form-title">
        {editing !== null && (
          <ProductForm
            key={editing === 'new' ? 'new' : `${editing.id}:${editing.version}`}
            menu={menu}
            product={editing === 'new' ? null : editing}
            send={send}
            onDone={() => open(null)}
            onStale={setNote}
            note={note}
          />
        )}
      </Sheet>
    </section>
  );
}

// --------------------------------------------------------------- options ---

function OptionRow({ option, send }: { option: Option; send: Send }) {
  const { t } = useI18n();
  const currency = useCurrencySymbol();
  const [nameAr, setNameAr] = useState(option.nameAr);
  const [nameEn, setNameEn] = useState(option.nameEn);
  const [delta, setDelta] = useState(fromMinor(option.priceDeltaMinor));
  const [isAvailable, setAvailable] = useState(option.isAvailable);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minor = toMinor(delta);
  const dirty =
    nameAr !== option.nameAr ||
    nameEn !== option.nameEn ||
    minor !== option.priceDeltaMinor ||
    isAvailable !== option.isAvailable;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (minor === null) return;
    setBusy(true);
    setError(null);
    const result = await send(
      {
        action: 'option.save',
        id: option.id,
        version: option.version,
        nameAr,
        nameEn,
        priceDeltaMinor: minor,
        isAvailable,
      },
      'madmin.saved',
    );
    setBusy(false);
    if (!result.ok) setError(result.message);
  }

  return (
    <form className="madmin-opt" onSubmit={submit}>
      <label className="field">
        <span className="madmin-cap">{t('madmin.nameAr')}</span>
        <input
          className="input"
          dir="rtl"
          lang="ar"
          required
          maxLength={80}
          placeholder={t('madmin.nameAr')}
          value={nameAr}
          onChange={(e) => setNameAr(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="madmin-cap">{t('madmin.nameEn')}</span>
        <input
          className="input"
          dir="ltr"
          lang="en"
          required
          maxLength={80}
          placeholder={t('madmin.nameEn')}
          value={nameEn}
          onChange={(e) => setNameEn(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="madmin-cap">{t('madmin.delta', { currency })}</span>
        <input
          className="input num"
          dir="ltr"
          inputMode="decimal"
          required
          pattern="-?[0-9]{1,4}([.,][0-9]{1,2})?"
          value={delta}
          onChange={(e) => setDelta(e.target.value)}
        />
      </label>
      <label className="madmin-check">
        <input type="checkbox" checked={isAvailable} onChange={(e) => setAvailable(e.target.checked)} />
        <span>{t('madmin.optionAvailable')}</span>
      </label>
      <button type="submit" className="btn sm primary" disabled={busy || !dirty}>
        {t('common.save')}
      </button>
      {error && (
        <p className="notice bad madmin-wide" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function NewGroup({ send }: { send: Send }) {
  const { t } = useI18n();
  const currency = useCurrencySymbol();
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const get = (key: string) => String(data.get(key) ?? '').trim();
    const names = (i: string) => ({ nameAr: get('ar' + i), nameEn: get('en' + i) });
    const options = Array.from({ length: count }, (_, i) => ({
      ...names(String(i)),
      priceDeltaMinor: toMinor(get('price' + i)),
    }));
    const minSelect = Number(get('min')),
      maxSelect = Number(get('max'));
    if (
      minSelect > maxSelect ||
      (['nameAr', 'nameEn'] as const).some(
        (key) => new Set(options.map((o) => o[key].toLowerCase())).size < count,
      )
    ) {
      setError(t('madmin.distinct'));
      return;
    }
    setBusy(true);
    const result = await send(
      { action: 'group.create', ...names(''), options, minSelect, maxSelect },
      'madmin.saved',
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    form.reset();
    setCount(1);
    setError('');
  }
  const fields = (i = '') => (
    <>
      <label className="field">
        {t('madmin.nameAr')}
        <input className="input" name={'ar' + i} dir="rtl" lang="ar" required maxLength={80} />
      </label>
      <label className="field">
        {t('madmin.nameEn')}
        <input className="input" name={'en' + i} dir="ltr" lang="en" required maxLength={80} />
      </label>
    </>
  );
  return (
    <details className="card pad">
      <summary className="h2">{t('madmin.newGroup')}</summary>
      <form className="stack" onSubmit={submit}>
        <fieldset disabled={busy} className="stack" style={{ minWidth: 0, border: 0, padding: 0 }}>
          <div className="madmin-opt">
            {fields()}
            <label className="field">
              {t('madmin.min')}
              <input
                className="input"
                type="number"
                name="min"
                required
                min={0}
                max={count}
                defaultValue="0"
              />
            </label>
            <label className="field">
              {t('madmin.max')}
              <input
                className="input"
                type="number"
                name="max"
                required
                min={1}
                max={count}
                defaultValue="1"
              />
            </label>
          </div>
          {Array.from({ length: count }, (_, i) => (
            <div className="madmin-opt" key={i}>
              {fields(String(i))}
              <label className="field">
                {t('madmin.delta', { currency })}
                <input
                  className="input"
                  name={'price' + i}
                  dir="ltr"
                  type="number"
                  min="0"
                  max="1000"
                  step="0.01"
                  required
                  defaultValue="0"
                />
              </label>
            </div>
          ))}
          <div className="spread">
            <button
              className="btn sm"
              type="button"
              disabled={count >= 24}
              onClick={() => setCount(count + 1)}
            >
              {t('madmin.addChoice')}
            </button>
            {count > 1 && (
              <button type="button" className="btn sm" onClick={() => setCount(count - 1)}>
                {t('cart.remove')}
              </button>
            )}
            <button className="btn primary" type="submit">
              {t('common.save')}
            </button>
          </div>
          {error && (
            <p className="notice bad" role="alert">
              {error}
            </p>
          )}
        </fieldset>
      </form>
    </details>
  );
}

function Options({ menu, send }: { menu: MenuAdmin; send: Send }) {
  const { t, L } = useI18n();
  const rule = useGroupRule();
  const currency = useCurrencySymbol();
  return (
    <section className="stack" aria-label={t('madmin.tab.options')}>
      <NewGroup send={send} />
      {menu.groups.map((g) => (
        <div key={g.id} className="card pad stack">
          <div className="spread">
            <h2 className="h2">{L(g)}</h2>
            <span className="small muted">
              {rule(g)} ·{' '}
              {t('madmin.usedBy', {
                n: menu.products.filter((p) => !p.archived && p.groupIds.includes(g.id)).length,
              })}
            </span>
          </div>
          <div className="madmin-opt head small muted" aria-hidden="true">
            <span>{t('madmin.nameAr')}</span>
            <span>{t('madmin.nameEn')}</span>
            <span>{t('madmin.delta', { currency })}</span>
            <span />
            <span />
          </div>
          {g.options.map((o) => (
            <OptionRow key={`${o.id}:${o.version}`} option={o} send={send} />
          ))}
        </div>
      ))}
    </section>
  );
}

// ------------------------------------------------------------ categories ---

function CategoryRow({ category, send }: { category: Category | null; send: Send }) {
  const { t } = useI18n();
  const [nameAr, setNameAr] = useState(category?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(category?.nameEn ?? '');
  const [isVisible, setVisible] = useState(category?.isVisible ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = category
    ? nameAr !== category.nameAr || nameEn !== category.nameEn || isVisible !== category.isVisible
    : nameAr.trim() !== '' && nameEn.trim() !== '';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await send(
      {
        action: 'category.save',
        ...(category ? { id: category.id, version: category.version } : {}),
        nameAr,
        nameEn,
        isVisible,
      },
      'madmin.saved',
    );
    setBusy(false);
    if (!result.ok) setError(result.message);
    else if (!category) {
      setNameAr('');
      setNameEn('');
    }
  }

  return (
    <form className="madmin-opt" onSubmit={submit}>
      <label className="field">
        <span className="madmin-cap">{t('madmin.nameAr')}</span>
        <input
          className="input"
          dir="rtl"
          lang="ar"
          required
          maxLength={80}
          placeholder={t('madmin.nameAr')}
          value={nameAr}
          onChange={(e) => setNameAr(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="madmin-cap">{t('madmin.nameEn')}</span>
        <input
          className="input"
          dir="ltr"
          lang="en"
          required
          maxLength={80}
          placeholder={t('madmin.nameEn')}
          value={nameEn}
          onChange={(e) => setNameEn(e.target.value)}
        />
      </label>
      <span className="small muted num">
        {category ? t('madmin.productsCount', { n: category.products }) : ''}
      </span>
      <label className="madmin-check">
        <input type="checkbox" checked={isVisible} onChange={(e) => setVisible(e.target.checked)} />
        <span>{t('madmin.visible')}</span>
      </label>
      <button type="submit" className="btn sm primary" disabled={busy || !dirty}>
        {category ? t('common.save') : t('madmin.addCategory')}
      </button>
      {error && (
        <p className="notice bad madmin-wide" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function Categories({ menu, send }: { menu: MenuAdmin; send: Send }) {
  const { t, L } = useI18n();
  const { toast } = useApp();
  return (
    <section className="card pad stack" aria-label={t('madmin.tab.categories')}>
      <p className="small muted">{t('madmin.hideHelp')}</p>
      <div className="madmin-opt head small muted" aria-hidden="true">
        <span>{t('madmin.nameAr')}</span>
        <span>{t('madmin.nameEn')}</span>
        <span />
        <span />
        <span />
      </div>
      {menu.categories.map((c, index) => (
        <div key={c.id}>
          {index > 0 && (
            <button
              type="button"
              className="btn sm"
              onClick={async () => {
                const result = await send(
                  { action: 'category.move', ids: menu.categories.map((item) => item.id), index },
                  'madmin.saved',
                );
                if (!result.ok) toast(result.message, 'error');
              }}
            >
              ↑ {t('madmin.move', { name: L(c) })}
            </button>
          )}
          <CategoryRow key={`${c.id}:${c.version}`} category={c} send={send} />
        </div>
      ))}
      <h2 className="h2">{t('madmin.addCategory')}</h2>
      <CategoryRow category={null} send={send} />
    </section>
  );
}

// ------------------------------------------------------------------ page ---

function MenuCode() {
  const { t } = useI18n();
  const [src, setSrc] = useState('');
  useEffect(() => {
    void QRCode.toDataURL(new URL('/', location.origin).href, { width: 512, margin: 4 })
      .then(setSrc)
      .catch(() => setSrc(''));
  }, []);
  return src ? (
    <a className="btn sm" download="menu-qr.png" href={src}>
      {t('madmin.qr')}
    </a>
  ) : null;
}
function MenuAdminScreen() {
  const { t } = useI18n();
  const { toast } = useApp();
  const [menu, setMenu] = useState<MenuAdmin | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('products');

  const load = useCallback(async () => {
    try {
      setMenu(await api<MenuAdmin>('/api/staff/menu'));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const send = useCallback<Send>(
    async (body, done) => {
      try {
        const res = await api<{ id: number | null; menu: MenuAdmin }>('/api/staff/menu', { body });
        setMenu(res.menu);
        if (done) toast(t(done));
        return { ok: true, id: res.id };
      } catch (err) {
        const code = err instanceof ApiError && err.status !== 0 ? err.code : null;
        // Someone else saved first: fetch their version before answering, so the form can reopen on it.
        const stale = code === 'stale_menu';
        if (stale) await load();
        const key = `madmin.err.${code}`;
        const message = code && key in dictionary.ar ? t(key as Key) : t('common.error');
        return { ok: false, message, stale };
      }
    },
    [load, t, toast],
  );

  if (failed && !menu)
    return (
      <main className="shell stack">
        <div className="empty" role="alert">
          <p>{t('madmin.loadFailed')}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('common.retry')}
          </button>
        </div>
      </main>
    );
  if (!menu)
    return (
      <main className="shell stack" aria-busy="true">
        <div className="skeleton" style={{ height: 48 }} />
        <div className="skeleton" style={{ height: 320 }} />
      </main>
    );

  const tabs: [Tab, Key][] = [
    ['products', 'madmin.tab.products'],
    ['options', 'madmin.tab.options'],
    ['categories', 'madmin.tab.categories'],
  ];
  return (
    <main className="shell stack" style={{ gap: 18 }}>
      <header className="stack" style={{ gap: 6 }}>
        <h1 className="h1">{t('madmin.title')}</h1>
        <p className="muted">{t('madmin.intro')}</p>
        <MenuCode />
      </header>
      <div className="chips" style={{ flexWrap: 'wrap' }} role="group" aria-label={t('madmin.title')}>
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="chip"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {tab === 'products' && <Products menu={menu} send={send} />}
      {tab === 'options' && <Options menu={menu} send={send} />}
      {tab === 'categories' && <Categories menu={menu} send={send} />}
    </main>
  );
}

export default function MenuAdminPage() {
  const { t } = useI18n();
  const { meta } = useApp();
  const role = meta?.staff?.role;
  return (
    <StaffShell active="menu">
      {meta?.staff && role !== 'owner' && role !== 'manager' ? (
        <p className="notice warn" style={{ margin: 16 }}>
          {t('madmin.leadOnly')}
        </p>
      ) : (
        <MenuAdminScreen />
      )}
    </StaffShell>
  );
}
