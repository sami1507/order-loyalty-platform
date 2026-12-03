'use client';

import { Info } from 'lucide-react';
import { useState } from 'react';
import type { CartLineInput, Menu, MenuGroup, MenuProduct } from '@/shared/types';
import { Qty, Sheet } from '../components';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { canOrder, groupsOf } from './menu';

function Options({
  group,
  chosen,
  onChange,
}: {
  group: MenuGroup;
  chosen: number[];
  onChange: (ids: number[]) => void;
}) {
  const { t, L } = useI18n();
  const { money } = useApp();
  const single = group.maxSelect === 1;
  const mine = chosen.filter((id) => group.options.some((o) => o.id === id));
  const others = chosen.filter((id) => !mine.includes(id));
  const full = !single && mine.length >= group.maxSelect;
  return (
    <fieldset className="group">
      <legend>
        {L(group)}
        <span className={`tag ${group.minSelect > 0 ? 'ember' : ''}`}>
          {group.minSelect > 0 ? t('menu.required') : t('common.optional')} ·{' '}
          {single ? t('menu.chooseOne') : t('menu.chooseUpTo', { n: group.maxSelect })}
        </span>
      </legend>
      {group.options.map((o) => {
        const checked = mine.includes(o.id);
        return (
          <label key={o.id} className="opt">
            <input
              type={single ? 'radio' : 'checkbox'}
              name={`g${group.id}`}
              checked={checked}
              disabled={!o.isAvailable || (!checked && full)}
              onChange={() => {
                if (single) onChange([...others, o.id]);
                else
                  onChange(
                    checked ? [...others, ...mine.filter((id) => id !== o.id)] : [...others, ...mine, o.id],
                  );
              }}
            />
            <span className="grow">
              {L(o)}
              {!o.isAvailable && <span className="muted small"> — {t('menu.soldOut')}</span>}
            </span>
            {o.priceDeltaMinor > 0 && <span className="num muted">+{money(o.priceDeltaMinor)}</span>}
          </label>
        );
      })}
    </fieldset>
  );
}

/** Choose options, quantity and a note for one product; used for adding and for editing a cart line. */
export function ProductSheet({
  menu,
  product,
  initial,
  onClose,
  onSubmit,
}: {
  menu: Menu;
  product: MenuProduct | null;
  initial?: CartLineInput;
  onClose: () => void;
  onSubmit: (line: CartLineInput) => void;
}) {
  return (
    <Sheet open={product !== null} onClose={onClose} labelledBy="product-title">
      {product && (
        <Body key={product.id} menu={menu} product={product} initial={initial} onSubmit={onSubmit} />
      )}
    </Sheet>
  );
}

function Body({
  menu,
  product,
  initial,
  onSubmit,
}: {
  menu: Menu;
  product: MenuProduct;
  initial?: CartLineInput;
  onSubmit: (line: CartLineInput) => void;
}) {
  const { t, L, pick } = useI18n();
  const { money } = useApp();
  const groups = groupsOf(menu, product);
  const [chosen, setChosen] = useState<number[]>(
    () =>
      initial?.optionIds ??
      groups.flatMap((g) =>
        g.options
          .filter((o) => o.isDefault && o.isAvailable)
          .slice(0, g.maxSelect)
          .map((o) => o.id),
      ),
  );
  const [qty, setQty] = useState(initial?.qty ?? 1);
  const [note, setNote] = useState(initial?.note ?? '');

  const maxQty = Math.min(50, product.maxPerOrder ?? 50, product.stockQty ?? 50);
  const missing = groups.filter(
    (g) => chosen.filter((id) => g.options.some((o) => o.id === id)).length < g.minSelect,
  );
  const unit =
    product.priceMinor +
    groups
      .flatMap((g) => g.options)
      .filter((o) => chosen.includes(o.id))
      .reduce((s, o) => s + o.priceDeltaMinor, 0);
  const orderable = canOrder(product);
  const ingredients = pick(product.ingredientsAr, product.ingredientsEn);
  const allergens = pick(product.allergensAr, product.allergensEn);

  return (
    <>
      {product.image && <img className="sheet-img" src={product.image} alt="" />}
      <div className="sheet-body">
        <div className="stack" style={{ gap: 6 }}>
          <h1 id="product-title" className="h1" style={{ fontSize: '1.5rem' }}>
            {L(product)}
          </h1>
          <p className="muted">{pick(product.descAr, product.descEn)}</p>
          <div className="row wrap">
            <span className="price num">{money(product.priceMinor)}</span>
            {product.prepMinutes > 0 && (
              <span className="tag">{t('menu.prep', { n: product.prepMinutes })}</span>
            )}
            {product.stockQty !== null && product.stockQty > 0 && (
              <span className="tag warn">{t('menu.left', { n: product.stockQty })}</span>
            )}
            {!orderable && <span className="tag bad">{t('menu.soldOut')}</span>}
          </div>
        </div>

        {groups.map((g) => (
          <Options key={g.id} group={g} chosen={chosen} onChange={setChosen} />
        ))}

        <label className="field">
          <span>
            {t('menu.note')} <span className="muted small">({t('common.optional')})</span>
          </span>
          <textarea
            className="input"
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('menu.notePlaceholder')}
          />
        </label>

        {ingredients || allergens ? (
          <div className="notice">
            <Info size={18} aria-hidden="true" />
            <div>
              {ingredients && (
                <p>
                  <strong>{t('menu.ingredients')}:</strong> {ingredients}
                </p>
              )}
              {allergens && (
                <p>
                  <strong>{t('menu.allergens')}:</strong> {allergens}
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="notice small">
            <Info size={18} aria-hidden="true" />
            <span>{t('menu.allergensUnknown')}</span>
          </p>
        )}
      </div>
      <div className="sheet-foot">
        <Qty value={qty} max={Math.max(1, maxQty)} onChange={setQty} />
        <button
          type="button"
          className="btn primary grow"
          disabled={!orderable || missing.length > 0}
          onClick={() =>
            onSubmit({ productId: product.id, qty, optionIds: chosen, note: note.trim() || undefined })
          }
        >
          <span>{initial ? t('menu.updateCart') : t('menu.addToCart')}</span>
          <span className="num">· {money(unit * qty)}</span>
        </button>
      </div>
    </>
  );
}
