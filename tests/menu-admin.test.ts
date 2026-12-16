import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { handle } from '@/server/api';
import { one, pool, query } from '@/server/db';
import { getMenu } from '@/server/menu';
import {
  archiveProduct,
  menuAdmin,
  saveCategory,
  saveOption,
  saveProduct,
  type AdminProduct,
  type ProductInput,
} from '@/server/menuAdmin';
import { setProductAvailability } from '@/server/manage';
import { trackedOrder } from '@/server/orders';
import {
  cashier,
  closeDb,
  forceOpen,
  kitchen,
  line,
  manager,
  PASSWORD,
  place,
  productId,
  quote,
  resetCatalogueCache,
  resetDb,
} from './helpers';

// These tests rename, re-price, hide and archive the seeded menu, so each one starts from a fresh database.
beforeEach(async () => {
  await resetDb();
  resetCatalogueCache();
  await forceOpen();
});
afterAll(closeDb);

const SHOP = 1;

async function adminProduct(slug: string): Promise<AdminProduct> {
  const menu = await menuAdmin(await manager());
  const product = menu.products.find((p) => p.slug === slug);
  if (!product) throw new Error(`no product ${slug}`);
  return product;
}

/** What the edit form sends: the product as loaded, with some fields changed. */
const form = (p: AdminProduct, changes: Partial<ProductInput> = {}): ProductInput => ({
  id: p.id,
  version: p.version,
  nameAr: p.nameAr,
  nameEn: p.nameEn,
  descAr: p.descAr,
  descEn: p.descEn,
  priceMinor: p.priceMinor,
  categoryId: p.categoryId,
  stationCode: p.stationCode,
  image: p.image,
  isAvailable: p.isAvailable,
  isFeatured: p.isFeatured,
  prepMinutes: p.prepMinutes,
  stockQty: p.stockQty,
  maxPerOrder: p.maxPerOrder,
  groupIds: p.groupIds,
  ...changes,
});

const publicProduct = async (slug: string) => (await getMenu(SHOP)).products.find((p) => p.slug === slug);
const auditActions = async () =>
  (await query<{ action: string }>('select action from audit_log order by id')).map((r) => r.action);

describe('who may edit the menu', () => {
  it('lets the manager read the editor and refuses the cashier and the kitchen', async () => {
    const menu = await menuAdmin(await manager());
    expect(menu.products).toHaveLength(32);
    expect(menu.categories.length).toBeGreaterThan(0);
    expect(menu.stations.map((s) => s.code)).toEqual(expect.arrayContaining(['kitchen', 'bar']));
    expect(menu.images).toContain('/menu/latte.svg');

    await expect(menuAdmin(await cashier())).rejects.toMatchObject({ status: 403, code: 'role_required' });
    await expect(menuAdmin(await kitchen())).rejects.toMatchObject({ status: 403 });
  });

  it('refuses every kind of change from a cashier, and changes nothing', async () => {
    const burger = await adminProduct('classic-burger');
    const staff = await cashier();
    const option = (await menuAdmin(await manager())).groups[0]!.options[0]!;
    const category = (await menuAdmin(await manager())).categories[0]!;

    await expect(saveProduct(staff, form(burger, { priceMinor: 100 }))).rejects.toMatchObject({
      status: 403,
    });
    await expect(archiveProduct(staff, burger.id, burger.version, true)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      saveOption(staff, {
        id: option.id,
        version: option.version,
        nameAr: option.nameAr,
        nameEn: option.nameEn,
        priceDeltaMinor: 5000,
        isAvailable: true,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      saveCategory(staff, {
        id: category.id,
        version: category.version,
        nameAr: 'x',
        nameEn: 'x',
        isVisible: false,
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect((await publicProduct('classic-burger'))?.priceMinor).toBe(4200);
    expect(await auditActions()).toEqual([]);
  });

  it('enforces the same rules over HTTP: signed out 401, cashier 403, manager 200', async () => {
    const call = async (cookie: string, method: 'GET' | 'POST', body?: unknown) => {
      const res = await handle(
        new Request('http://shop.test/api/staff/menu', {
          method,
          headers: { cookie, ...(body ? { 'content-type': 'application/json', 'x-olp-client': 'web' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        }),
      );
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const login = async (email: string) => {
      const res = await handle(
        new Request('http://shop.test/api/staff/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-olp-client': 'web' },
          body: JSON.stringify({ email, password: PASSWORD }),
        }),
      );
      expect(res.status).toBe(200);
      return res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
    };

    expect((await call('', 'GET')).status).toBe(401);
    const cashierCookie = await login('cashier@mawqid.demo');
    expect((await call(cashierCookie, 'GET')).status).toBe(403);

    const managerCookie = await login('manager@mawqid.demo');
    expect((await call(managerCookie, 'GET')).status).toBe(200);
    const group = {
      action: 'group.create',
      nameAr: 'نكهة',
      nameEn: 'Flavour',
      minSelect: 0,
      maxSelect: 1,
      options: [{ nameAr: 'جوز', nameEn: 'Nut', priceDeltaMinor: 150 }],
    };
    expect((await call(cashierCookie, 'POST', group)).status).toBe(403);
    expect((await call(managerCookie, 'POST', { ...group, minSelect: 2 })).status).toBe(400);
    expect((await call(managerCookie, 'POST', group)).status).toBe(200);
    expect((await call(managerCookie, 'POST', group)).status).toBe(409);
    const groups = (await menuAdmin(await manager())).groups.filter((g) => g.nameEn === 'Flavour');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.options[0]?.priceDeltaMinor).toBe(150);
    const burger = await adminProduct('classic-burger');
    const saved = await call(managerCookie, 'POST', {
      action: 'product.save',
      ...form(burger, { priceMinor: 4500, groupIds: [groups[0]!.id] }),
    });
    expect(saved.status).toBe(200);
    expect((await publicProduct('classic-burger'))?.priceMinor).toBe(4500);

    // Malformed input never reaches the database.
    const bad = await call(managerCookie, 'POST', {
      action: 'product.save',
      ...form(await adminProduct('classic-burger'), { priceMinor: -1 }),
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: 'validation' });
    // An edit without the version it was based on is refused.
    const { version: _version, ...noVersion } = form(await adminProduct('classic-burger'));
    expect((await call(managerCookie, 'POST', { action: 'product.save', ...noVersion })).status).toBe(400);
    // Without the client header the request is treated as cross-site.
    const csrf = await handle(
      new Request('http://shop.test/api/staff/menu', {
        method: 'POST',
        headers: { cookie: managerCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'product.archive', id: burger.id, version: 1, archived: true }),
      }),
    );
    expect(csrf.status).toBe(403);
    expect(await publicProduct('classic-burger')).toBeDefined();
  });
});

describe('editing a product', () => {
  it('shows the new name and price to customers and charges the new price', async () => {
    const burger = await adminProduct('classic-burger');
    await saveProduct(
      await manager(),
      form(burger, { nameAr: 'برجر الفحم', nameEn: 'Charcoal Burger', priceMinor: 4700, prepMinutes: 14 }),
    );

    expect(await publicProduct('classic-burger')).toMatchObject({
      nameAr: 'برجر الفحم',
      nameEn: 'Charcoal Burger',
      priceMinor: 4700,
      prepMinutes: 14,
    });
    const q = await quote([await line('classic-burger', 2, ['doneness:Medium'])]);
    expect(q.issues).toEqual([]);
    expect(q.subtotalMinor).toBe(9400);

    const [log] = await query<{ action: string; before: unknown; after: unknown; user_id: number }>(
      'select action, before, after, user_id from audit_log',
    );
    expect(log).toMatchObject({
      action: 'product.update',
      before: { nameAr: 'برجر كلاسيك', nameEn: 'Classic burger', priceMinor: 4200 },
      after: { nameAr: 'برجر الفحم', nameEn: 'Charcoal Burger', priceMinor: 4700, prepMinutes: 14 },
      user_id: (await manager()).userId,
    });
  });

  it('never rewrites an order that was already placed', async () => {
    const placed = await place([await line('classic-burger', 1, ['doneness:Medium'])]);
    const before = await trackedOrder({ role: 'client', orderId: placed.order.id }, placed.order.id);

    const burger = await adminProduct('classic-burger');
    const staff = await manager();
    await saveProduct(staff, form(burger, { nameEn: 'Renamed', nameAr: 'اسم جديد', priceMinor: 9900 }));
    const medium = (await menuAdmin(staff)).groups
      .find((g) => g.code === 'doneness')!
      .options.find((o) => o.nameEn === 'Medium')!;
    await saveOption(staff, { ...medium, nameEn: 'Pink', nameAr: 'وردي', priceDeltaMinor: 500 });
    const again = await adminProduct('classic-burger');
    await archiveProduct(staff, again.id, again.version, true);

    const after = await trackedOrder({ role: 'client', orderId: placed.order.id }, placed.order.id);
    expect(after.items).toEqual(before.items);
    expect(after.totalMinor).toBe(before.totalMinor);
    expect(after.items[0]).toMatchObject({ nameEn: 'Classic burger', unitPriceMinor: 4200 });
    expect(after.items[0]!.options[0]).toMatchObject({ nameEn: 'Medium', priceDeltaMinor: 0 });
  });

  it('refuses a save based on an outdated copy, and keeps the newer one', async () => {
    const staff = await manager();
    const first = await adminProduct('latte');
    const second = await adminProduct('latte'); // a second screen, opened at the same time

    await saveProduct(staff, form(first, { priceMinor: 1800 }));
    await expect(saveProduct(staff, form(second, { priceMinor: 1500 }))).rejects.toMatchObject({
      status: 409,
      code: 'stale_menu',
      details: { version: first.version + 1 },
    });
    expect((await publicProduct('latte'))?.priceMinor).toBe(1800);

    // Sold-out toggles and stock movements count as changes too.
    const third = await adminProduct('latte');
    await setProductAvailability(await cashier(), third.id, false);
    await expect(saveProduct(staff, form(third, { priceMinor: 1700 }))).rejects.toMatchObject({
      code: 'stale_menu',
    });
  });

  it('does not let a stock number typed before an order overwrite the stock after it', async () => {
    const staff = await manager();
    const brownie = await adminProduct('brownie');
    await saveProduct(staff, form(brownie, { stockQty: 5 }));
    const opened = await adminProduct('brownie'); // the manager opens the form: 5 in stock
    await place([await line('brownie', 2)]);

    await expect(saveProduct(staff, form(opened, { priceMinor: 1700 }))).rejects.toMatchObject({
      code: 'stale_menu',
    });
    expect((await adminProduct('brownie')).stockQty).toBe(3);
  });

  it('checks every reference against the shop: category, station, picture and option groups', async () => {
    const staff = await manager();
    const burger = await adminProduct('classic-burger');
    const other = await one<{ id: number }>(
      `insert into shops (slug, name_ar, name_en) values ('other-shop', 'محل آخر', 'Other shop') returning id`,
      [],
    );
    const foreignCategory = await one<{ id: number }>(
      `insert into categories (shop_id, slug, name_ar, name_en) values ($1, 'other', 'أخرى', 'Other') returning id`,
      [other!.id],
    );
    const foreignGroup = await one<{ id: number }>(
      `insert into option_groups (shop_id, code, name_ar, name_en) values ($1, 'other', 'أخرى', 'Other') returning id`,
      [other!.id],
    );
    const foreignProduct = await one<{ id: number }>(
      `insert into products (shop_id, category_id, station_code, slug, name_ar, name_en, price_minor)
       values ($1, $2, 'kitchen', 'theirs', 'لهم', 'Theirs', 1000) returning id`,
      [other!.id, foreignCategory!.id],
    );

    await expect(saveProduct(staff, form(burger, { categoryId: foreignCategory!.id }))).rejects.toMatchObject(
      {
        status: 400,
        code: 'invalid_category',
      },
    );
    await expect(saveProduct(staff, form(burger, { groupIds: [foreignGroup!.id] }))).rejects.toMatchObject({
      code: 'invalid_group',
    });
    await expect(saveProduct(staff, form(burger, { stationCode: 'garage' }))).rejects.toMatchObject({
      code: 'invalid_station',
    });
    await expect(saveProduct(staff, form(burger, { image: '/menu/../secret.svg' }))).rejects.toMatchObject({
      code: 'invalid_image',
    });
    // Another shop's product does not exist as far as this manager is concerned.
    await expect(
      saveProduct(staff, form(burger, { id: foreignProduct!.id, version: 1 })),
    ).rejects.toMatchObject({
      status: 404,
    });
    await expect(archiveProduct(staff, foreignProduct!.id, 1, true)).rejects.toMatchObject({ status: 404 });
    expect(
      (
        await one<{ price_minor: number }>('select price_minor from products where id = $1', [
          foreignProduct!.id,
        ])
      )?.price_minor,
    ).toBe(1000);
    expect(await auditActions()).toEqual([]);
  });

  it('changes which option groups a product offers', async () => {
    const staff = await manager();
    const menu = await menuAdmin(staff);
    const size = menu.groups.find((g) => g.code === 'size')!;
    const brownie = menu.products.find((p) => p.slug === 'brownie')!;
    expect(brownie.groupIds).not.toContain(size.id);

    await saveProduct(staff, form(brownie, { groupIds: [size.id] }));
    expect((await publicProduct('brownie'))?.groupIds).toEqual([size.id]);
    const withLarge = await quote([await line('brownie', 1, ['size:Large'])]);
    expect(withLarge.issues).toEqual([]);
    expect(withLarge.subtotalMinor).toBe(brownie.priceMinor + 600);

    await saveProduct(staff, form(await adminProduct('brownie'), { groupIds: [] }));
    const stale = await quote([await line('brownie', 1, ['size:Large'])]);
    expect(stale.issues.length).toBeGreaterThan(0);
  });
});

describe('adding and archiving', () => {
  it('adds a product that customers can see and order straight away', async () => {
    const staff = await manager();
    const menu = await menuAdmin(staff);
    const desserts = menu.categories.find((c) => c.slug === 'desserts')!;
    const input: ProductInput = {
      nameAr: 'كعكة التمر',
      nameEn: 'Date Cake',
      descAr: 'كعكة تمر دافئة',
      descEn: null,
      priceMinor: 2400,
      categoryId: desserts.id,
      stationCode: 'kitchen',
      image: null,
      isAvailable: true,
      isFeatured: false,
      prepMinutes: 6,
      stockQty: null,
      maxPerOrder: null,
      groupIds: [],
    };
    const { id } = await saveProduct(staff, input);
    const second = await saveProduct(staff, input); // same English name: gets its own address

    const listed = (await getMenu(SHOP)).products.filter((p) => p.nameEn === 'Date Cake');
    expect(listed.map((p) => p.slug).sort()).toEqual(['date-cake', 'date-cake-2']);
    expect(second.id).not.toBe(id);

    const placed = await place([{ productId: id, qty: 2, optionIds: [] }]);
    const order = await trackedOrder({ role: 'client', orderId: placed.order.id }, placed.order.id);
    expect(order.items[0]).toMatchObject({ nameAr: 'كعكة التمر', qty: 2, lineTotalMinor: 4800 });
    expect(await auditActions()).toEqual(['product.create', 'product.create']);
  });

  it('gives a product with no Latin letters in its name a usable address', async () => {
    const staff = await manager();
    const category = (await menuAdmin(staff)).categories[0]!;
    const { id } = await saveProduct(staff, {
      nameAr: 'شاي',
      nameEn: 'شاي',
      descAr: null,
      descEn: null,
      priceMinor: 800,
      categoryId: category.id,
      stationCode: 'bar',
      image: null,
      isAvailable: true,
      isFeatured: false,
      prepMinutes: 3,
      stockQty: null,
      maxPerOrder: null,
      groupIds: [],
    });
    expect((await one<{ slug: string }>('select slug from products where id = $1', [id]))?.slug).toBe('item');
  });

  it('archives a product: gone from the menu and the cart, still in the editor, and restorable', async () => {
    const staff = await manager();
    const fries = await adminProduct('fries');
    await archiveProduct(staff, fries.id, fries.version, true);

    expect(await publicProduct('fries')).toBeUndefined();
    const q = await quote([{ productId: fries.id, qty: 1, optionIds: [] }]);
    expect(q.issues.map((i) => i.code)).toContain('product_unavailable');
    expect((await adminProduct('fries')).archived).toBe(true);

    const archived = await adminProduct('fries');
    await archiveProduct(staff, archived.id, archived.version, false);
    expect(await publicProduct('fries')).toBeDefined();
    expect(await auditActions()).toEqual(['product.archive', 'product.restore']);
  });
});

describe('options and categories', () => {
  it('re-prices an option for new orders only', async () => {
    const staff = await manager();
    const large = (await menuAdmin(staff)).groups
      .find((g) => g.code === 'size')!
      .options.find((o) => o.nameEn === 'Large')!;
    const before = await quote([await line('latte', 1, ['size:Large', 'milk:Whole', 'sugar:Regular'])]);

    await saveOption(staff, { ...large, priceDeltaMinor: 800 });
    const after = await quote([await line('latte', 1, ['size:Large', 'milk:Whole', 'sugar:Regular'])]);
    expect(after.subtotalMinor - before.subtotalMinor).toBe(200);

    await expect(saveOption(staff, { ...large, priceDeltaMinor: 900 })).rejects.toMatchObject({
      code: 'stale_menu',
    });
  });

  it('marks an option unavailable, and the cart then refuses it', async () => {
    const staff = await manager();
    const oat = (await menuAdmin(staff)).groups
      .find((g) => g.code === 'milk')!
      .options.find((o) => o.nameEn === 'Oat')!;
    const lines = [await line('latte', 1, ['size:Small', 'milk:Oat', 'sugar:Regular'])];
    const before = await quote(lines);
    expect(before.issues).toHaveLength(0);
    await saveOption(staff, { ...oat, isAvailable: false });
    await expect(place(lines, { expectedTotalMinor: before.totalMinor })).rejects.toMatchObject({
      code: 'cart_changed',
    });
    const q = await quote([await line('latte', 1, ['size:Small', 'milk:Oat', 'sugar:Regular'])]);
    expect(q.issues.length).toBeGreaterThan(0);
  });

  it('refuses a discount that could take a price below zero', async () => {
    const staff = await manager();
    const small = (await menuAdmin(staff)).groups
      .find((g) => g.code === 'size')!
      .options.find((o) => o.nameEn === 'Small')!;
    await expect(saveOption(staff, { ...small, priceDeltaMinor: -90_000 })).rejects.toMatchObject({
      status: 400,
      code: 'price_below_zero',
    });
    expect(
      (await one<{ d: number }>('select price_delta_minor as d from options where id = $1', [small.id]))?.d,
    ).toBe(0);

    // The same rule from the other side: a product cheaper than its cheapest options.
    await saveOption(staff, { ...small, priceDeltaMinor: -500 });
    const latte = await adminProduct('latte');
    await expect(saveProduct(staff, form(latte, { priceMinor: 300 }))).rejects.toMatchObject({
      code: 'price_below_zero',
    });
  });

  it('hides a category together with its products, and shows it again', async () => {
    const staff = await manager();
    const desserts = (await menuAdmin(staff)).categories.find((c) => c.slug === 'desserts')!;
    await saveCategory(staff, { ...desserts, isVisible: false });

    const hidden = await getMenu(SHOP);
    expect(hidden.categories.find((c) => c.slug === 'desserts')).toBeUndefined();
    expect(hidden.products.find((p) => p.slug === 'brownie')).toBeUndefined();
    const q = await quote([{ productId: await productId('brownie'), qty: 1, optionIds: [] }]);
    expect(q.issues.map((i) => i.code)).toContain('product_unavailable');

    await expect(saveCategory(staff, { ...desserts, isVisible: true })).rejects.toMatchObject({
      code: 'stale_menu',
    });
    const fresh = (await menuAdmin(staff)).categories.find((c) => c.slug === 'desserts')!;
    await saveCategory(staff, { ...fresh, nameEn: 'Sweets', nameAr: 'حلويات اليوم', isVisible: true });
    expect((await getMenu(SHOP)).categories.find((c) => c.slug === 'desserts')).toMatchObject({
      nameEn: 'Sweets',
    });
  });

  it('adds a category at the end of the list', async () => {
    const staff = await manager();
    const { id } = await saveCategory(staff, { nameAr: 'عروض', nameEn: 'Offers & Deals', isVisible: true });
    const categories = (await menuAdmin(staff)).categories;
    expect(categories.at(-1)).toMatchObject({ id, slug: 'offers-deals', products: 0 });
  });
});

describe('the migration', () => {
  it('starts every existing row at version 1 and keeps products unarchived', async () => {
    const rows = await query<{ versions: number[]; archived: number }>(
      `select array_agg(distinct version) as versions, count(*) filter (where archived_at is not null)::int as archived
         from products`,
      [],
      pool,
    );
    expect(rows[0]).toEqual({ versions: [1], archived: 0 });
  });
});
