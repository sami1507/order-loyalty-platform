import { one, tx } from './db';
import { hashPassword } from './security';

/**
 * Demo data: an invented brand ("Mawqid"), one branch at a clearly labelled
 * demo address, 32 products, and one account per role. No real people, no
 * nutrition or allergen claims — those fields are for the shop to fill in.
 */

type L = [ar: string, en: string];

const GROUPS: Record<string, { name: L; min: number; max: number; options: [L, number, boolean?][] }> = {
  size: {
    name: ['الحجم', 'Size'],
    min: 1,
    max: 1,
    options: [
      [['صغير', 'Small'], 0, true],
      [['وسط', 'Medium'], 300],
      [['كبير', 'Large'], 600],
    ],
  },
  milk: {
    name: ['نوع الحليب', 'Milk'],
    min: 1,
    max: 1,
    options: [
      [['كامل الدسم', 'Whole'], 0, true],
      [['قليل الدسم', 'Low-fat'], 0],
      [['شوفان', 'Oat'], 400],
      [['لوز', 'Almond'], 400],
    ],
  },
  sugar: {
    name: ['السكر', 'Sugar'],
    min: 1,
    max: 1,
    options: [
      [['بدون سكر', 'No sugar'], 0],
      [['قليل', 'Light'], 0],
      [['عادي', 'Regular'], 0, true],
      [['زيادة', 'Extra'], 0],
    ],
  },
  ice: {
    name: ['الثلج', 'Ice'],
    min: 1,
    max: 1,
    options: [
      [['عادي', 'Regular'], 0, true],
      [['قليل', 'Light'], 0],
      [['بدون ثلج', 'No ice'], 0],
    ],
  },
  coffee_extras: {
    name: ['إضافات', 'Extras'],
    min: 0,
    max: 3,
    options: [
      [['شوت إسبريسو إضافي', 'Extra espresso shot'], 400],
      [['كراميل', 'Caramel'], 300],
      [['فانيلا', 'Vanilla'], 300],
      [['كريمة مخفوقة', 'Whipped cream'], 300],
    ],
  },
  doneness: {
    name: ['درجة الطهي', 'Doneness'],
    min: 1,
    max: 1,
    options: [
      [['متوسط', 'Medium'], 0],
      [['متوسط إلى جيد', 'Medium-well'], 0, true],
      [['جيد جدًا', 'Well done'], 0],
    ],
  },
  burger_extras: {
    name: ['إضافات', 'Add-ons'],
    min: 0,
    max: 4,
    options: [
      [['جبنة إضافية', 'Extra cheese'], 400],
      [['بيض مقلي', 'Fried egg'], 400],
      [['فطر مشوي', 'Grilled mushrooms'], 500],
      [['قطعة لحم إضافية', 'Extra patty'], 1400],
    ],
  },
  remove: {
    name: ['بدون', 'Leave out'],
    min: 0,
    max: 4,
    options: [
      [['بدون بصل', 'No onion'], 0],
      [['بدون مخلل', 'No pickles'], 0],
      [['بدون طماطم', 'No tomato'], 0],
      [['بدون صوص', 'No sauce'], 0],
    ],
  },
  sauce: {
    name: ['الصوص', 'Sauce'],
    min: 0,
    max: 2,
    options: [
      [['ثوم', 'Garlic'], 0],
      [['حار', 'Hot'], 0],
      [['طحينة', 'Tahini'], 0],
      [['باربكيو', 'Barbecue'], 0],
    ],
  },
  portion: {
    name: ['الكمية', 'Portion'],
    min: 1,
    max: 1,
    options: [
      [['عادي', 'Regular'], 0, true],
      [['كبير', 'Large'], 500],
    ],
  },
};

const CATEGORIES: [slug: string, name: L][] = [
  ['meals', ['وجبات', 'Meals']],
  ['sandwiches', ['ساندويشات', 'Sandwiches']],
  ['starters', ['مقبلات', 'Starters']],
  ['desserts', ['حلويات', 'Desserts']],
  ['hot-coffee', ['قهوة ساخنة', 'Hot coffee']],
  ['cold-coffee', ['قهوة باردة', 'Iced coffee']],
  ['juices', ['عصائر', 'Juices']],
  ['drinks', ['مشروبات أخرى', 'Other drinks']],
];

interface P {
  cat: string;
  slug: string;
  name: L;
  desc: L;
  price: number;
  prep: number;
  station: 'kitchen' | 'bar';
  groups?: string[];
  featured?: boolean;
  stock?: number;
  maxPerOrder?: number;
}

export const PRODUCTS: P[] = [
  {
    cat: 'meals',
    slug: 'classic-burger',
    name: ['برجر كلاسيك', 'Classic burger'],
    desc: [
      'لحم بقري مشوي على الفحم مع خس وطماطم ومخلل وصوص البيت، يُقدَّم مع بطاطا.',
      'Char-grilled beef with lettuce, tomato, pickles and house sauce. Served with fries.',
    ],
    price: 4200,
    prep: 12,
    station: 'kitchen',
    groups: ['doneness', 'burger_extras', 'remove'],
    featured: true,
  },
  {
    cat: 'meals',
    slug: 'crispy-chicken-burger',
    name: ['برجر دجاج مقرمش', 'Crispy chicken burger'],
    desc: [
      'صدر دجاج مقرمش مع كول سلو وصوص الثوم، يُقدَّم مع بطاطا.',
      'Crispy chicken breast with coleslaw and garlic sauce. Served with fries.',
    ],
    price: 3900,
    prep: 11,
    station: 'kitchen',
    groups: ['burger_extras', 'remove'],
  },
  {
    cat: 'meals',
    slug: 'chicken-shawarma-plate',
    name: ['صحن شاورما دجاج', 'Chicken shawarma plate'],
    desc: [
      'شاورما دجاج متبّلة مع أرز وسلطة ومخللات.',
      'Marinated chicken shawarma with rice, salad and pickles.',
    ],
    price: 4800,
    prep: 10,
    station: 'kitchen',
    groups: ['sauce', 'remove'],
  },
  {
    cat: 'meals',
    slug: 'grilled-kebab-plate',
    name: ['صحن كباب مشوي', 'Grilled kebab plate'],
    desc: [
      'أسياخ كباب على الفحم مع أرز وبصل مشوي وبقدونس.',
      'Charcoal kebab skewers with rice, grilled onion and parsley.',
    ],
    price: 5600,
    prep: 15,
    station: 'kitchen',
    groups: ['doneness', 'sauce'],
  },

  {
    cat: 'sandwiches',
    slug: 'shawarma-wrap',
    name: ['ساندويش شاورما', 'Shawarma wrap'],
    desc: ['شاورما دجاج في خبز صاج مع مخلل وبطاطا.', 'Chicken shawarma in saj bread with pickles and fries.'],
    price: 2800,
    prep: 7,
    station: 'kitchen',
    groups: ['sauce', 'remove'],
    featured: true,
  },
  {
    cat: 'sandwiches',
    slug: 'halloumi-sandwich',
    name: ['ساندويش حلّومي مشوي', 'Grilled halloumi sandwich'],
    desc: [
      'حلّومي مشوي مع طماطم وخيار ونعناع وزيت زيتون.',
      'Grilled halloumi with tomato, cucumber, mint and olive oil.',
    ],
    price: 2600,
    prep: 7,
    station: 'kitchen',
    groups: ['remove'],
  },
  {
    cat: 'sandwiches',
    slug: 'falafel-wrap',
    name: ['ساندويش فلافل', 'Falafel wrap'],
    desc: ['فلافل طازجة مع سلطة وطحينة في خبز عربي.', 'Fresh falafel with salad and tahini in pita bread.'],
    price: 1800,
    prep: 5,
    station: 'kitchen',
    groups: ['sauce', 'remove'],
  },
  {
    cat: 'sandwiches',
    slug: 'club-sandwich',
    name: ['كلوب ساندويش دجاج', 'Chicken club sandwich'],
    desc: [
      'ثلاث طبقات من الخبز المحمّص مع دجاج مشوي وخس وطماطم.',
      'Triple-decker toast with grilled chicken, lettuce and tomato.',
    ],
    price: 3400,
    prep: 9,
    station: 'kitchen',
    groups: ['remove'],
  },

  {
    cat: 'starters',
    slug: 'fries',
    name: ['بطاطا مقلية', 'French fries'],
    desc: ['بطاطا ذهبية مقرمشة مع ملح البحر.', 'Golden, crisp fries with sea salt.'],
    price: 1400,
    prep: 6,
    station: 'kitchen',
    groups: ['portion', 'sauce'],
  },
  {
    cat: 'starters',
    slug: 'hummus',
    name: ['حمص', 'Hummus'],
    desc: ['حمص بالطحينة وزيت الزيتون مع خبز عربي.', 'Hummus with tahini and olive oil, served with pita.'],
    price: 1600,
    prep: 3,
    station: 'kitchen',
  },
  {
    cat: 'starters',
    slug: 'arabic-salad',
    name: ['سلطة عربية', 'Arabic salad'],
    desc: [
      'خيار وطماطم وبقدونس مع ليمون وزيت زيتون.',
      'Cucumber, tomato and parsley with lemon and olive oil.',
    ],
    price: 1800,
    prep: 4,
    station: 'kitchen',
  },
  {
    cat: 'starters',
    slug: 'mozzarella-sticks',
    name: ['أصابع موزاريلا', 'Mozzarella sticks'],
    desc: ['ست قطع مقرمشة تُقدَّم ساخنة.', 'Six crisp pieces, served hot.'],
    price: 2200,
    prep: 7,
    station: 'kitchen',
    groups: ['sauce'],
  },

  {
    cat: 'desserts',
    slug: 'knafeh',
    name: ['كنافة', 'Knafeh'],
    desc: ['كنافة بالجبنة تُقدَّم ساخنة مع قطر وفستق.', 'Warm cheese knafeh with syrup and pistachio.'],
    price: 2400,
    prep: 6,
    station: 'kitchen',
    featured: true,
  },
  {
    cat: 'desserts',
    slug: 'cheesecake',
    name: ['تشيز كيك', 'Cheesecake'],
    desc: ['قطعة تشيز كيك مع صوص التوت.', 'A slice of cheesecake with berry sauce.'],
    price: 2200,
    prep: 2,
    station: 'bar',
  },
  {
    cat: 'desserts',
    slug: 'brownie',
    name: ['براوني', 'Brownie'],
    desc: ['براوني الشوكولاتة الداكنة.', 'Dark chocolate brownie.'],
    price: 1600,
    prep: 2,
    station: 'bar',
  },
  {
    cat: 'desserts',
    slug: 'chocolate-cookie',
    name: ['كوكيز الشوكولاتة', 'Chocolate chip cookie'],
    desc: ['تُخبز كل صباح بكمية محدودة.', 'Baked every morning in a limited batch.'],
    price: 900,
    prep: 1,
    station: 'bar',
    stock: 12,
    maxPerOrder: 6,
  },

  {
    cat: 'hot-coffee',
    slug: 'espresso',
    name: ['إسبريسو', 'Espresso'],
    desc: ['شوت مزدوج من محصول البيت.', 'A double shot of the house blend.'],
    price: 900,
    prep: 2,
    station: 'bar',
    groups: ['sugar', 'coffee_extras'],
  },
  {
    cat: 'hot-coffee',
    slug: 'americano',
    name: ['أمريكانو', 'Americano'],
    desc: ['إسبريسو مع ماء ساخن.', 'Espresso topped with hot water.'],
    price: 1200,
    prep: 3,
    station: 'bar',
    groups: ['size', 'sugar', 'coffee_extras'],
  },
  {
    cat: 'hot-coffee',
    slug: 'cappuccino',
    name: ['كابتشينو', 'Cappuccino'],
    desc: ['إسبريسو مع حليب مبخّر ورغوة كثيفة.', 'Espresso with steamed milk and thick foam.'],
    price: 1500,
    prep: 4,
    station: 'bar',
    groups: ['size', 'milk', 'sugar', 'coffee_extras'],
    featured: true,
  },
  {
    cat: 'hot-coffee',
    slug: 'latte',
    name: ['لاتيه', 'Latte'],
    desc: ['إسبريسو مع حليب مبخّر ناعم.', 'Espresso with silky steamed milk.'],
    price: 1600,
    prep: 4,
    station: 'bar',
    groups: ['size', 'milk', 'sugar', 'coffee_extras'],
  },
  {
    cat: 'hot-coffee',
    slug: 'arabic-coffee',
    name: ['قهوة عربية', 'Arabic coffee'],
    desc: ['قهوة مغلية مع الهيل.', 'Boiled coffee with cardamom.'],
    price: 1000,
    prep: 4,
    station: 'bar',
    groups: ['sugar'],
  },

  {
    cat: 'cold-coffee',
    slug: 'iced-latte',
    name: ['آيس لاتيه', 'Iced latte'],
    desc: ['إسبريسو مع حليب بارد وثلج.', 'Espresso over cold milk and ice.'],
    price: 1800,
    prep: 4,
    station: 'bar',
    groups: ['size', 'milk', 'sugar', 'ice', 'coffee_extras'],
    featured: true,
  },
  {
    cat: 'cold-coffee',
    slug: 'iced-americano',
    name: ['آيس أمريكانو', 'Iced americano'],
    desc: ['إسبريسو مع ماء بارد وثلج.', 'Espresso over cold water and ice.'],
    price: 1400,
    prep: 3,
    station: 'bar',
    groups: ['size', 'sugar', 'ice'],
  },
  {
    cat: 'cold-coffee',
    slug: 'caramel-frappe',
    name: ['فرابيه كراميل', 'Caramel frappé'],
    desc: ['قهوة مثلّجة مخفوقة مع كراميل وكريمة.', 'Blended iced coffee with caramel and cream.'],
    price: 2200,
    prep: 5,
    station: 'bar',
    groups: ['size', 'milk', 'coffee_extras'],
  },
  {
    cat: 'cold-coffee',
    slug: 'cold-brew',
    name: ['كولد برو', 'Cold brew'],
    desc: ['قهوة منقوعة على البارد 16 ساعة.', 'Coffee steeped cold for 16 hours.'],
    price: 1700,
    prep: 2,
    station: 'bar',
    groups: ['size', 'ice'],
  },

  {
    cat: 'juices',
    slug: 'orange-juice',
    name: ['عصير برتقال طازج', 'Fresh orange juice'],
    desc: ['يُعصر عند الطلب.', 'Squeezed to order.'],
    price: 1600,
    prep: 4,
    station: 'bar',
    groups: ['size', 'ice'],
  },
  {
    cat: 'juices',
    slug: 'lemon-mint',
    name: ['ليمون ونعناع', 'Lemon & mint'],
    desc: ['ليمون طازج مع نعناع أخضر.', 'Fresh lemon blended with green mint.'],
    price: 1500,
    prep: 4,
    station: 'bar',
    groups: ['size', 'sugar', 'ice'],
    featured: true,
  },
  {
    cat: 'juices',
    slug: 'strawberry-banana',
    name: ['سموذي فراولة وموز', 'Strawberry banana smoothie'],
    desc: ['فراولة وموز مخفوقان مع حليب.', 'Strawberry and banana blended with milk.'],
    price: 2000,
    prep: 5,
    station: 'bar',
    groups: ['size'],
  },
  {
    cat: 'juices',
    slug: 'pomegranate-juice',
    name: ['عصير رمان', 'Pomegranate juice'],
    desc: ['رمان طازج يُعصر عند الطلب.', 'Fresh pomegranate, pressed to order.'],
    price: 2200,
    prep: 4,
    station: 'bar',
    groups: ['size', 'ice'],
  },

  {
    cat: 'drinks',
    slug: 'mint-tea',
    name: ['شاي بالنعناع', 'Mint tea'],
    desc: ['شاي أسود مع نعناع طازج.', 'Black tea with fresh mint.'],
    price: 800,
    prep: 3,
    station: 'bar',
    groups: ['sugar'],
  },
  {
    cat: 'drinks',
    slug: 'mineral-water',
    name: ['مياه معدنية', 'Mineral water'],
    desc: ['قنينة نصف لتر.', 'Half-litre bottle.'],
    price: 600,
    prep: 0,
    station: 'bar',
  },
  {
    cat: 'drinks',
    slug: 'soft-drink',
    name: ['مشروب غازي', 'Soft drink'],
    desc: ['عبوة باردة.', 'A chilled can.'],
    price: 800,
    prep: 0,
    station: 'bar',
  },
];

export const DEMO_STAFF: {
  email: string;
  name: string;
  role?: 'owner' | 'manager' | 'cashier' | 'prep';
  station?: string;
  developer?: boolean;
}[] = [
  { email: 'owner@mawqid.demo', name: 'سلمى الخطيب', role: 'owner' },
  { email: 'manager@mawqid.demo', name: 'كريم منصور', role: 'manager' },
  { email: 'cashier@mawqid.demo', name: 'ليان عودة', role: 'cashier' },
  { email: 'kitchen@mawqid.demo', name: 'هادي زعبي', role: 'prep', station: 'kitchen' },
  { email: 'bar@mawqid.demo', name: 'نور حداد', role: 'prep', station: 'bar' },
  { email: 'dev@mawqid.demo', name: 'مطوّر النظام', developer: true },
];

export const DEMO_CUSTOMER = { phone: '+972500000001', name: 'زبون تجريبي', points: 250 };

export async function isSeeded(): Promise<boolean> {
  return ((await one<{ n: number }>('select count(*) as n from shops'))?.n ?? 0) > 0;
}

export async function seed(options: { password: string }) {
  const passwordHash = await hashPassword(options.password);
  return tx(async (db) => {
    const id = async (sql: string, params: unknown[]) =>
      (await db.query<{ id: number }>(`${sql} returning id`, params)).rows[0]!.id;

    const shopId = await id(
      `insert into shops (slug, name_ar, name_en, kind, tagline_ar, tagline_en, is_demo)
       values ('mawqid', 'مَوقِد', 'Mawqid', 'mixed', 'مطبخ على الفحم وقهوة مختصة', 'Charcoal kitchen & specialty coffee', true)`,
      [],
    );
    const branchId = await id(
      `insert into branches (shop_id, slug, name_ar, name_en, address_ar, address_en, latitude, longitude,
                             phone, is_demo_location, cancel_policy_ar, cancel_policy_en)
       values ($1, 'main', 'الفرع الرئيسي', 'Main branch',
               'شارع المثال 12، الناصرة', '12 Example Street, Nazareth', 32.699635, 35.303546,
               '+97240000000', true,
               'يمكنك إلغاء الطلب ما دام بانتظار قبول المحل. بعد القبول يحتاج الإلغاء أو التعديل موافقة الموظف.',
               'You can cancel while the order is waiting for the shop to accept it. After that, cancelling or changing it needs a staff member''s approval.')`,
      [shopId],
    );
    // Sunday–Wednesday 09:00–23:00; Thursday–Saturday until half past midnight.
    for (let weekday = 0; weekday <= 6; weekday++) {
      await db.query(
        'insert into business_hours (branch_id, weekday, opens, closes) values ($1, $2, $3, $4)',
        [branchId, weekday, '09:00', weekday >= 4 ? '00:30' : '23:00'],
      );
    }
    await db.query(
      `insert into stations (branch_id, code, name_ar, name_en, capacity)
       values ($1, 'kitchen', 'المطبخ', 'Kitchen', 3), ($1, 'bar', 'البار', 'Bar', 2)`,
      [branchId],
    );

    const groupIds = new Map<string, number>();
    for (const [code, g] of Object.entries(GROUPS)) {
      const groupId = await id(
        `insert into option_groups (shop_id, code, name_ar, name_en, min_select, max_select)
         values ($1, $2, $3, $4, $5, $6)`,
        [shopId, code, g.name[0], g.name[1], g.min, g.max],
      );
      groupIds.set(code, groupId);
      for (const [i, [name, delta, isDefault]] of g.options.entries()) {
        await db.query(
          `insert into options (group_id, name_ar, name_en, price_delta_minor, is_default, sort)
           values ($1, $2, $3, $4, $5, $6)`,
          [groupId, name[0], name[1], delta, Boolean(isDefault), i],
        );
      }
    }

    const categoryIds = new Map<string, number>();
    for (const [i, [slug, name]] of CATEGORIES.entries()) {
      categoryIds.set(
        slug,
        await id(
          'insert into categories (shop_id, slug, name_ar, name_en, sort) values ($1, $2, $3, $4, $5)',
          [shopId, slug, name[0], name[1], i],
        ),
      );
    }
    for (const [i, p] of PRODUCTS.entries()) {
      const productId = await id(
        `insert into products (shop_id, category_id, station_code, slug, name_ar, name_en, desc_ar, desc_en,
                               price_minor, image, is_featured, prep_minutes, stock_qty, max_per_order, sort)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          shopId,
          categoryIds.get(p.cat),
          p.station,
          p.slug,
          p.name[0],
          p.name[1],
          p.desc[0],
          p.desc[1],
          p.price,
          `/menu/${p.slug}.svg`,
          Boolean(p.featured),
          p.prep,
          p.stock ?? null,
          p.maxPerOrder ?? null,
          i,
        ],
      );
      for (const [sort, code] of (p.groups ?? []).entries()) {
        await db.query('insert into product_option_groups (product_id, group_id, sort) values ($1, $2, $3)', [
          productId,
          groupIds.get(code),
          sort,
        ]);
      }
    }

    for (const s of DEMO_STAFF) {
      const userId = await id(
        'insert into users (email, full_name, password_hash, is_developer) values ($1, $2, $3, $4)',
        [s.email, s.name, passwordHash, Boolean(s.developer)],
      );
      if (s.role) {
        await db.query(
          'insert into staff_memberships (user_id, branch_id, role, station_code) values ($1, $2, $3, $4)',
          [userId, branchId, s.role, s.station ?? null],
        );
      }
    }

    await db.query(
      `insert into coupons (shop_id, code, kind, value, min_subtotal_minor) values ($1, 'WELCOME10', 'percent', 10, 2000)`,
      [shopId],
    );

    const customerId = await id('insert into customers (shop_id, phone, name) values ($1, $2, $3)', [
      shopId,
      DEMO_CUSTOMER.phone,
      DEMO_CUSTOMER.name,
    ]);
    await db.query('insert into loyalty_accounts (customer_id, balance) values ($1, $2)', [
      customerId,
      DEMO_CUSTOMER.points,
    ]);
    await db.query(
      `insert into loyalty_ledger (customer_id, kind, points, note) values ($1, 'adjust', $2, 'Demo opening balance')`,
      [customerId, DEMO_CUSTOMER.points],
    );

    return { shopId, branchId, products: PRODUCTS.length, staff: DEMO_STAFF.length };
  });
}
