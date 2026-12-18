/** Types shared by the server and the browser. Money is always integer minor units. */

export type Locale = 'ar' | 'en';
export type OrderStatus =
  'pending' | 'accepted' | 'preparing' | 'ready' | 'completed' | 'rejected' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid' | 'refunded';
export type StaffRole = 'owner' | 'manager' | 'cashier' | 'prep';
export const ACTIVE_STATUSES: OrderStatus[] = ['pending', 'accepted', 'preparing', 'ready'];

export interface Named {
  nameAr: string;
  nameEn: string;
}

export interface OpenState {
  isOpen: boolean;
  source: 'schedule' | 'override';
  closesAt: string | null;
  opensAt: string | null;
  /** Open is not the same as taking orders: a busy shop can pause them. */
  acceptingOrders: boolean;
  pausedReason: string | null;
  serverTime: string;
  timeZone: string;
}

export interface ShopInfo {
  env: 'live' | 'sandbox';
  demoMode: boolean;
  shop: Named & {
    kind: string;
    currency: string;
    timeZone: string;
    taglineAr: string | null;
    taglineEn: string | null;
    isDemo: boolean;
  };
  branch: Named & {
    id: number;
    addressAr: string;
    addressEn: string;
    latitude: number;
    longitude: number;
    phone: string | null;
    isDemoLocation: boolean;
    cancelPolicyAr: string | null;
    cancelPolicyEn: string | null;
    basePrepMin: number;
    basePrepMax: number;
  };
  loyalty: { earnPerUnit: number; blockPoints: number; blockValueMinor: number };
  open: OpenState;
}

export interface MenuOption extends Named {
  id: number;
  priceDeltaMinor: number;
  isAvailable: boolean;
  isDefault: boolean;
}
export interface MenuGroup extends Named {
  id: number;
  code: string;
  minSelect: number;
  maxSelect: number;
  options: MenuOption[];
}
export interface MenuProduct extends Named {
  id: number;
  slug: string;
  categoryId: number;
  descAr: string | null;
  descEn: string | null;
  priceMinor: number;
  image: string | null;
  isAvailable: boolean;
  isFeatured: boolean;
  prepMinutes: number;
  ingredientsAr: string | null;
  ingredientsEn: string | null;
  allergensAr: string | null;
  allergensEn: string | null;
  maxPerOrder: number | null;
  /** null = not limited; a number is what is left right now. */
  stockQty: number | null;
  groupIds: number[];
}
export interface Menu {
  categories: (Named & { id: number; slug: string })[];
  products: MenuProduct[];
  groups: MenuGroup[];
  generatedAt: string;
}

export interface CartLineInput {
  productId: number;
  qty: number;
  optionIds: number[];
  note?: string;
}

export type CartIssueCode =
  | 'product_missing'
  | 'product_unavailable'
  | 'out_of_stock'
  | 'over_limit'
  | 'option_invalid'
  | 'option_unavailable'
  | 'option_required'
  | 'option_limit'
  | 'coupon_invalid'
  | 'coupon_min'
  | 'points_requires_account'
  | 'points_insufficient';

export interface CartIssue {
  code: CartIssueCode;
  /** Index of the cart line the issue belongs to; absent for coupon / points issues. */
  line?: number;
  productId?: number;
  detail?: Record<string, string | number>;
}

export interface PricedOption {
  groupAr: string;
  groupEn: string;
  nameAr: string;
  nameEn: string;
  priceDeltaMinor: number;
}
export interface PricedLine extends Named {
  productId: number;
  qty: number;
  optionIds: number[];
  note: string | null;
  stationCode: string;
  prepMinutes: number;
  basePriceMinor: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  options: PricedOption[];
}
export interface EtaEstimate {
  minMinutes: number;
  maxMinutes: number;
  /** Why the estimate is what it is — shown to staff, summarised for customers. */
  reason: 'baseline' | 'large_order' | 'busy';
  stations: { code: string; workMinutes: number; queueMinutes: number }[];
}
export interface Quote {
  lines: PricedLine[];
  issues: CartIssue[];
  currency: string;
  subtotalMinor: number;
  couponCode: string | null;
  couponDiscountMinor: number;
  redeemedPoints: number;
  pointsDiscountMinor: number;
  feeMinor: number;
  taxMinor: number;
  totalMinor: number;
  eta: EtaEstimate;
}

export interface OrderItemView extends Named {
  id: number;
  /** null when the product was deleted after the order was placed. */
  productId: number | null;
  optionIds: number[];
  qty: number;
  stationCode: string;
  unitPriceMinor: number;
  lineTotalMinor: number;
  options: PricedOption[];
  note: string | null;
  readyAt: string | null;
}
export interface OrderView {
  id: number;
  code: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: 'cash_on_pickup' | 'simulated';
  rating: number | null;
  currency: string;
  subtotalMinor: number;
  couponCode: string | null;
  couponDiscountMinor: number;
  redeemedPoints: number;
  pointsDiscountMinor: number;
  feeMinor: number;
  taxMinor: number;
  totalMinor: number;
  note: string | null;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  etaReason: EtaEstimate['reason'];
  etaFrom: string | null;
  etaTo: string | null;
  placedAt: string;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  closedAt: string | null;
  closedReason: string | null;
  arrivedAt: string | null;
  pointsAwarded: number | null;
  contactName: string;
  items: OrderItemView[];
}
/** What the customer's tracking page gets. The pickup code is theirs to show at the counter. */
export interface TrackedOrder extends OrderView {
  pickupCode: string;
  hasAccount: boolean;
  serverTime: string;
}
/** What staff see: adds contact details, never the tracking secret. */
export interface StaffOrder extends OrderView {
  contactPhone: string;
  isMember: boolean;
}
export interface OrderEventView {
  id: number;
  kind: string;
  actorType: 'customer' | 'staff' | 'system';
  actorName: string | null;
  note: string | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface StaffUser {
  id: number;
  email: string;
  fullName: string;
  isDeveloper: boolean;
  branchId: number | null;
  role: StaffRole | null;
  stationCode: string | null;
  /** Signed in with a temporary password: nothing else works until they choose their own. */
  mustChangePassword: boolean;
}
export interface CustomerAccount {
  id: number;
  name: string;
  phone: string;
  points: number;
  reservedPoints: number;
}
