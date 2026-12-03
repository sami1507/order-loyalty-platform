'use client';

import type { Quote } from '@/shared/types';
import { useI18n } from '../i18n';
import { useApp } from '../store';

type Sums = Pick<
  Quote,
  | 'subtotalMinor'
  | 'couponCode'
  | 'couponDiscountMinor'
  | 'redeemedPoints'
  | 'pointsDiscountMinor'
  | 'feeMinor'
  | 'taxMinor'
  | 'totalMinor'
>;

/** The price breakdown, always as computed by the server. Fee and tax rows appear only when the shop has set them. */
export function Totals({ sums }: { sums: Sums }) {
  const { t } = useI18n();
  const { money } = useApp();
  const row = (label: string, value: string) => (
    <div className="spread">
      <span className="muted">{label}</span>
      <span className="num">{value}</span>
    </div>
  );
  return (
    <div className="totals">
      {row(t('cart.subtotal'), money(sums.subtotalMinor))}
      {sums.couponDiscountMinor > 0 &&
        row(`${t('cart.discount')} ${sums.couponCode ?? ''}`, `−${money(sums.couponDiscountMinor)}`)}
      {sums.pointsDiscountMinor > 0 &&
        row(t('cart.pointsDiscount', { n: sums.redeemedPoints }), `−${money(sums.pointsDiscountMinor)}`)}
      {sums.feeMinor > 0 && row(t('cart.fee'), money(sums.feeMinor))}
      {sums.taxMinor > 0 && row(t('cart.tax'), money(sums.taxMinor))}
      <div className="spread total">
        <span>{t('cart.total')}</span>
        <span className="num">{money(sums.totalMinor)}</span>
      </div>
    </div>
  );
}
