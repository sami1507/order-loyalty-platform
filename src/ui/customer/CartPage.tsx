'use client';

import { Clock, Pencil, ShoppingBag, Tag, Trash2, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import type { CartIssue } from '@/shared/types';
import { Qty } from '../components';
import type { Key } from '../dictionary';
import { useI18n } from '../i18n';
import { useApp, type CartLine } from '../store';
import { ProductSheet } from './ProductSheet';
import { Totals } from './Totals';
import { localUnitPrice, useMenu } from './menu';
import { useQuote } from './useQuote';

export default function CartPage() {
  const { t, L } = useI18n();
  const {
    meta,
    money,
    clock,
    cart,
    cartReady,
    updateLine,
    removeLine,
    coupon,
    setCoupon,
    redeem,
    setRedeem,
  } = useApp();
  const { menu } = useMenu();
  const { quote, open, loading, failed, retry } = useQuote();
  const [editing, setEditing] = useState<CartLine | null>(null);
  const [code, setCode] = useState(coupon);

  if (!cartReady) return <div className="skeleton" style={{ height: 240 }} aria-busy="true" />;
  if (cart.length === 0) {
    return (
      <div className="empty card">
        <ShoppingBag size={44} aria-hidden="true" />
        <h1 className="h2">{t('cart.empty')}</h1>
        <p className="muted">{t('cart.emptyHint')}</p>
        <Link href="/" className="btn primary">
          {t('cart.browse')}
        </Link>
      </div>
    );
  }

  const issueText = (issue: CartIssue) =>
    t(`issue.${issue.code}` as Key, {
      available: issue.detail?.available ?? 0,
      max: issue.detail?.max ?? '',
    });
  const lineIssues = (index: number) => quote?.issues.filter((i) => i.line === index) ?? [];
  const couponIssue = quote?.issues.find((i) => i.code === 'coupon_invalid' || i.code === 'coupon_min');
  const pointsIssue = quote?.issues.find(
    (i) => i.code === 'points_insufficient' || i.code === 'points_requires_account',
  );
  const blocking = (quote?.issues.length ?? 0) > 0;
  const state = open ?? meta?.open ?? null;

  // Points can be spent in whole blocks, up to what the wallet holds and the order is worth.
  const account = meta?.account ?? null;
  const loyalty = meta?.loyalty;
  const maxBlocks =
    account && loyalty && quote
      ? Math.min(
          Math.floor(account.points / loyalty.blockPoints),
          Math.floor((quote.subtotalMinor - quote.couponDiscountMinor) / loyalty.blockValueMinor),
        )
      : 0;

  return (
    <div className="narrow stack" style={{ marginInline: 'auto' }}>
      <h1 className="h1">{t('cart.title')}</h1>

      {state && !state.isOpen && (
        <p className="notice warn">
          <Clock size={18} aria-hidden="true" />
          <span>
            {state.opensAt ? t('open.closedHelp', { time: clock(state.opensAt) }) : t('open.closed')}
          </span>
        </p>
      )}
      {state && state.isOpen && !state.acceptingOrders && (
        <p className="notice warn">
          <Clock size={18} aria-hidden="true" />
          <span>
            {t('open.pausedHelp', { reason: state.pausedReason ? ` — ${state.pausedReason}` : '' })}
          </span>
        </p>
      )}

      <section className="card" aria-label={t('cart.title')}>
        {cart.map((line, index) => {
          const product = menu?.products.find((p) => p.id === line.productId);
          const issues = lineIssues(index);
          const unit = menu ? localUnitPrice(menu, line) : null;
          const options = menu
            ? menu.groups
                .flatMap((g) => g.options)
                .filter((o) => line.optionIds.includes(o.id) && !(o.isDefault && o.priceDeltaMinor === 0))
            : [];
          return (
            <div key={line.key} className={`line${issues.length ? ' has-issue' : ''}`}>
              {product?.image ? (
                <img src={product.image} alt="" width={72} height={72} />
              ) : (
                <span className="skeleton" style={{ width: 72, height: 72 }} />
              )}
              <div className="stack" style={{ gap: 6 }}>
                <div className="spread" style={{ alignItems: 'start' }}>
                  <strong>{product ? L(product) : '—'}</strong>
                  {unit !== null && <span className="price num">{money(unit * line.qty)}</span>}
                </div>
                {options.length > 0 && <p className="small muted">{options.map((o) => L(o)).join(' · ')}</p>}
                {line.note && <p className="small muted">“{line.note}”</p>}
                {issues.map((issue, i) => (
                  <p key={i} className="error-text" role="alert">
                    {issueText(issue)}
                  </p>
                ))}
                <div className="row wrap">
                  <Qty
                    value={line.qty}
                    max={product?.maxPerOrder ?? 50}
                    onChange={(qty) => updateLine(line.key, { qty })}
                  />
                  <span className="grow" />
                  {product && (
                    <button type="button" className="btn sm quiet" onClick={() => setEditing(line)}>
                      <Pencil size={16} aria-hidden="true" /> {t('cart.edit')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn sm quiet"
                    onClick={() => removeLine(line.key)}
                    aria-label={`${t('cart.remove')}: ${product ? L(product) : ''}`}
                  >
                    <Trash2 size={16} aria-hidden="true" /> {t('cart.remove')}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </section>

      <section className="card pad stack">
        <form
          className="row"
          style={{ alignItems: 'end' }}
          onSubmit={(e) => {
            e.preventDefault();
            setCoupon(code.trim().toUpperCase());
          }}
        >
          <label className="field grow">
            <span>
              <Tag size={15} aria-hidden="true" /> {t('cart.coupon')}
            </span>
            <input
              className="input num"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={40}
              style={{ textAlign: 'start' }}
            />
          </label>
          {coupon ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setCoupon('');
                setCode('');
              }}
            >
              {t('cart.couponRemove')}
            </button>
          ) : (
            <button type="submit" className="btn" disabled={!code.trim()}>
              {t('cart.apply')}
            </button>
          )}
        </form>
        {couponIssue && (
          <p className="error-text" role="alert">
            {issueText(couponIssue)}
          </p>
        )}

        {account && loyalty ? (
          <label className="field">
            <span>{t('cart.points')}</span>
            <select className="input" value={redeem} onChange={(e) => setRedeem(Number(e.target.value))}>
              <option value={0}>{t('cart.pointsNone')}</option>
              {Array.from(
                { length: Math.max(maxBlocks, redeem / loyalty.blockPoints) },
                (_, i) => (i + 1) * loyalty.blockPoints,
              ).map((points) => (
                <option key={points} value={points}>
                  {points} → −{money((points / loyalty.blockPoints) * loyalty.blockValueMinor)}
                </option>
              ))}
            </select>
            <span className="small muted">
              {t('cart.pointsHave', {
                n: account.points,
                block: loyalty.blockPoints,
                value: money(loyalty.blockValueMinor),
              })}
            </span>
            {pointsIssue && (
              <span className="error-text" role="alert">
                {issueText(pointsIssue)}
              </span>
            )}
          </label>
        ) : (
          <p className="small muted">
            {t('cart.pointsSignIn')} <Link href="/account">{t('nav.account')}</Link>
          </p>
        )}
      </section>

      <section className="card pad stack" aria-busy={loading}>
        {failed && !quote ? (
          <div className="notice bad">
            <TriangleAlert size={18} aria-hidden="true" />
            <div className="grow">{t('common.error')}</div>
            <button type="button" className="btn sm" onClick={retry}>
              {t('common.retry')}
            </button>
          </div>
        ) : quote ? (
          <>
            <Totals sums={quote} />
            <p className="small muted">
              <Clock size={14} aria-hidden="true" /> {t('cart.eta')}:{' '}
              <span className="num">
                {t('cart.etaRange', { min: quote.eta.minMinutes, max: quote.eta.maxMinutes })}
              </span>
              {quote.eta.reason !== 'baseline' && <> — {t(`cart.eta.${quote.eta.reason}` as Key)}</>}
            </p>
            {loading && <p className="small muted">{t('cart.updating')}</p>}
          </>
        ) : (
          <div className="skeleton" style={{ height: 96 }} />
        )}
        {blocking || !quote ? (
          <button type="button" className="btn primary block" disabled>
            {blocking ? t('cart.fixFirst') : t('cart.updating')}
          </button>
        ) : (
          <Link href="/checkout" className="btn primary block">
            {t('cart.checkout')} · <span className="num">{money(quote.totalMinor)}</span>
          </Link>
        )}
      </section>

      {menu && (
        <ProductSheet
          menu={menu}
          product={editing ? (menu.products.find((p) => p.id === editing.productId) ?? null) : null}
          initial={editing ?? undefined}
          onClose={() => setEditing(null)}
          onSubmit={(line) => {
            if (editing) updateLine(editing.key, line);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
