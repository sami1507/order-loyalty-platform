'use client';

import { Clock, Heart, Plus, Search, ShoppingBag, Store, TriangleAlert, UtensilsCrossed } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { MenuProduct } from '@/shared/types';
import { OpenBadge } from '../components';
import { formatDay, useI18n } from '../i18n';
import { useApp } from '../store';
import { ProductSheet } from './ProductSheet';
import { canOrder, localUnitPrice, useMenu } from './menu';

export default function MenuPage() {
  const { t, L, pick, locale } = useI18n();
  const { meta, money, clock, cart, cartCount, addLine, favourites, toggleFavourite, toast } = useApp();
  const { menu, stale, failed, reload } = useMenu();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<number | 'all'>('all');
  const [onlyFav, setOnlyFav] = useState(false);
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [open, setOpen] = useState<MenuProduct | null>(null);

  const filtered = useMemo(() => {
    if (!menu) return [];
    const q = query.trim().toLowerCase();
    return menu.products.filter(
      (p) =>
        (category === 'all' || p.categoryId === category) &&
        (!onlyFav || favourites.includes(p.id)) &&
        (!onlyAvailable || canOrder(p)) &&
        (!q || [p.nameAr, p.nameEn, p.descAr, p.descEn].some((s) => s?.toLowerCase().includes(q))),
    );
  }, [menu, query, category, onlyFav, onlyAvailable, favourites]);

  if (failed) {
    return (
      <div className="empty card">
        <TriangleAlert size={40} aria-hidden="true" />
        <h1 className="h2">{t('common.error')}</h1>
        <button type="button" className="btn primary" onClick={() => void reload()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  const filtering = query.trim() !== '' || category !== 'all' || onlyFav || onlyAvailable;
  const cartTotal = menu ? cart.reduce((sum, l) => sum + (localUnitPrice(menu, l) ?? 0) * l.qty, 0) : 0;

  const card = (p: MenuProduct) => {
    const orderable = canOrder(p);
    const fav = favourites.includes(p.id);
    return (
      <article key={p.id} className={`card product${orderable ? '' : ' is-out'}`}>
        <button type="button" className="product-open" onClick={() => setOpen(p)} aria-haspopup="dialog">
          <span className="product-media">
            {p.image && (
              <img className="product-img" src={p.image} alt="" loading="lazy" width={480} height={360} />
            )}
            {orderable && (
              <span className="add" aria-hidden="true">
                <Plus size={22} />
              </span>
            )}
          </span>
          <span className="product-body">
            <strong className="product-name">{L(p)}</strong>
            <span className="product-desc">{pick(p.descAr, p.descEn)}</span>
            <span className="row wrap" style={{ marginTop: 'auto', paddingTop: 6 }}>
              <span className="price num">{money(p.priceMinor)}</span>
              {!orderable && <span className="tag bad">{t('menu.soldOut')}</span>}
              {orderable && p.stockQty !== null && (
                <span className="tag warn">{t('menu.left', { n: p.stockQty })}</span>
              )}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="fav"
          aria-pressed={fav}
          aria-label={`${fav ? t('menu.fav.remove') : t('menu.fav.add')}: ${L(p)}`}
          onClick={() => toggleFavourite(p.id)}
        >
          <Heart size={20} fill={fav ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
      </article>
    );
  };

  return (
    <div className="stack" style={{ gap: 0 }}>
      <section className="hero">
        <div className="row wrap">{meta && <OpenBadge open={meta.open} />}</div>
        <h1 className="h1">
          {meta
            ? pick(meta.shop.taglineAr, meta.shop.taglineEn) || pick(meta.shop.nameAr, meta.shop.nameEn)
            : ' '}
        </h1>
        <div className="row wrap">
          <span className="tag">
            <Store size={14} aria-hidden="true" /> {t('brand.pickup')}
          </span>
          {meta && (
            <span className="tag num">
              <Clock size={14} aria-hidden="true" /> {meta.branch.basePrepMin}–{meta.branch.basePrepMax}{' '}
              {t('common.minutes')}
            </span>
          )}
          {meta?.shop.isDemo && <span className="tag">{t('env.demo')}</span>}
        </div>
      </section>

      {meta && !meta.open.isOpen && (
        <p className="notice warn" style={{ marginTop: 12 }}>
          <Clock size={18} aria-hidden="true" />
          <span>
            {meta.open.opensAt ? t('open.closedHelp', { time: clock(meta.open.opensAt) }) : t('open.closed')}
          </span>
        </p>
      )}
      {meta && meta.open.isOpen && !meta.open.acceptingOrders && (
        <p className="notice warn" style={{ marginTop: 12 }}>
          <Clock size={18} aria-hidden="true" />
          <span>
            {t('open.pausedHelp', { reason: meta.open.pausedReason ? ` — ${meta.open.pausedReason}` : '' })}
          </span>
        </p>
      )}
      {stale && menu && (
        <p className="notice warn" style={{ marginTop: 12 }} role="status">
          <TriangleAlert size={18} aria-hidden="true" />
          <span>
            {t('common.offlineMenu', {
              time: formatDay(menu.generatedAt, meta?.shop.timeZone ?? 'Asia/Jerusalem', locale),
            })}
          </span>
        </p>
      )}

      <div className="menu-tools">
        <div className="search">
          <Search size={20} aria-hidden="true" />
          <input
            className="input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('menu.search')}
            aria-label={t('menu.search')}
          />
        </div>
        <div className="chips" role="group" aria-label={t('nav.menu')}>
          <button
            type="button"
            className="chip"
            aria-pressed={category === 'all'}
            onClick={() => setCategory('all')}
          >
            {t('menu.all')}
          </button>
          {menu?.categories.map((c) => (
            <button
              key={c.id}
              type="button"
              className="chip"
              aria-pressed={category === c.id}
              onClick={() => setCategory(c.id)}
            >
              {L(c)}
            </button>
          ))}
          <button type="button" className="chip" aria-pressed={onlyFav} onClick={() => setOnlyFav((v) => !v)}>
            <Heart size={16} aria-hidden="true" /> {t('menu.favourites')}
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={onlyAvailable}
            onClick={() => setOnlyAvailable((v) => !v)}
          >
            {t('menu.availableOnly')}
          </button>
        </div>
      </div>

      {!menu && (
        <div className="products" aria-busy="true" aria-label={t('common.loading')} style={{ marginTop: 16 }}>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="skeleton" style={{ aspectRatio: '4 / 5' }} />
          ))}
        </div>
      )}

      {menu && filtering && filtered.length === 0 && (
        <div className="empty">
          <UtensilsCrossed size={40} aria-hidden="true" />
          <h2 className="h2">{t('menu.empty')}</h2>
          <p className="muted">{t('menu.emptyHint')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setQuery('');
              setCategory('all');
              setOnlyFav(false);
              setOnlyAvailable(false);
            }}
          >
            {t('menu.clearFilters')}
          </button>
        </div>
      )}

      {menu && filtering && filtered.length > 0 && (
        <div className="products" style={{ marginTop: 16 }}>
          {filtered.map(card)}
        </div>
      )}

      {menu && !filtering && (
        <>
          <section aria-labelledby="featured">
            <div className="section-title">
              <h2 id="featured" className="h2">
                {t('menu.featured')}
              </h2>
            </div>
            <div className="products">{menu.products.filter((p) => p.isFeatured).map(card)}</div>
          </section>
          {menu.categories.map((c) => {
            const items = menu.products.filter((p) => p.categoryId === c.id);
            if (items.length === 0) return null;
            return (
              <section key={c.id} aria-labelledby={`cat-${c.id}`}>
                <div className="section-title">
                  <h2 id={`cat-${c.id}`} className="h2">
                    {L(c)}
                  </h2>
                  <span className="muted small num">{items.length}</span>
                </div>
                <div className="products">{items.map(card)}</div>
              </section>
            );
          })}
        </>
      )}

      {menu && (
        <ProductSheet
          menu={menu}
          product={open}
          onClose={() => setOpen(null)}
          onSubmit={(line) => {
            addLine(line);
            setOpen(null);
            toast(t('menu.added'));
          }}
        />
      )}

      {cartCount > 0 && (
        <div className="cartbar">
          <Link href="/cart" className="btn primary">
            <span className="row">
              <ShoppingBag size={20} aria-hidden="true" /> {t('menu.viewCart')} ·{' '}
              <span className="num">{t('menu.items', { n: cartCount })}</span>
            </span>
            <span className="num">{money(cartTotal)}</span>
          </Link>
        </div>
      )}
    </div>
  );
}
