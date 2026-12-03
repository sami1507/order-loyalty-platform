// Draws the menu pictures. Every image in public/menu is an original vector
// illustration produced by this file — no stock photos, no third-party artwork.
//   npm run art
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve(import.meta.dirname, '../public/menu');
mkdirSync(out, { recursive: true });

const W = 480;
const H = 360;

/** Shared frame: a warm backdrop, a soft light, and a shadow for the subject to sit on. */
const frame = (bg, body, { glow = '#fff', shadow = true } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">` +
  `<rect width="${W}" height="${H}" fill="${bg}"/>` +
  `<circle cx="372" cy="70" r="190" fill="${glow}" opacity=".28"/>` +
  `<circle cx="60" cy="330" r="120" fill="#000" opacity=".05"/>` +
  (shadow ? `<ellipse cx="240" cy="306" rx="170" ry="16" fill="#000" opacity=".14"/>` : '') +
  body +
  `</svg>\n`;

const dots = (points, r, fill, opacity = 1) =>
  points
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"/>`)
    .join('');
const steam = (x, y) =>
  [0, 26, 52]
    .map(
      (dx, i) =>
        `<path d="M${x + dx} ${y} q-12 -16 0 -32 q12 -16 0 -32" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity="${0.75 - i * 0.12}"/>`,
    )
    .join('');
const leaf = (x, y, rot, fill = '#4E9A3B') =>
  `<path transform="translate(${x} ${y}) rotate(${rot})" d="M0 0 q14 -20 34 -8 q-10 22 -34 8z" fill="${fill}"/>` +
  `<path transform="translate(${x} ${y}) rotate(${rot})" d="M2 0 q16 -6 28 -8" stroke="#2F6B25" stroke-width="2" fill="none"/>`;

// ------------------------------------------------------------------- food ---

function fries(x, y, scale = 1) {
  const sticks = [-34, -22, -10, 2, 14, 26, 36]
    .map(
      (dx, i) =>
        `<rect x="${dx}" y="${-78 - (i % 3) * 14}" width="12" height="92" rx="4" fill="${i % 2 ? '#F4C24A' : '#EBAE2F'}" transform="rotate(${(i - 3) * 5})"/>`,
    )
    .join('');
  return (
    `<g transform="translate(${x} ${y}) scale(${scale})">${sticks}` +
    `<path d="M-48 -34 h96 l-12 86 q-2 10 -12 10 h-48 q-10 0 -12 -10z" fill="#C8402B"/>` +
    `<path d="M-48 -34 h96 l-3 22 h-90z" fill="#E2573F"/>` +
    `<path d="M-14 6 h28 v26 h-28z" fill="#F7E7C6" opacity=".9"/></g>`
  );
}

function burger({ patty = '#5B2E1C', cheese = true, slaw = false, crumb = false }) {
  const seeds = dots(
    [
      [196, 150],
      [226, 136],
      [262, 134],
      [292, 150],
      [214, 166],
      [270, 164],
      [244, 152],
    ],
    4,
    '#F8E6BC',
  );
  return (
    `<rect x="140" y="262" width="200" height="38" rx="18" fill="#D08B34"/>` +
    `<rect x="140" y="262" width="200" height="14" rx="7" fill="#E3A44C"/>` +
    `<rect x="130" y="230" width="220" height="38" rx="17" fill="${patty}"/>` +
    (crumb
      ? dots(
          [
            [160, 244],
            [190, 252],
            [222, 242],
            [256, 254],
            [288, 244],
            [318, 252],
          ],
          5,
          '#E8B45A',
          0.8,
        )
      : `<rect x="140" y="238" width="200" height="6" rx="3" fill="#000" opacity=".18"/>`) +
    (cheese
      ? `<path d="M126 230 h228 l-22 20 -26 -12 -30 26 -34 -26 -38 16 -32 -14 -24 12z" fill="#F7B733"/>`
      : '') +
    (slaw
      ? `<path d="M132 232 q20 -18 40 -4 q22 -18 44 -2 q22 -16 44 0 q22 -16 44 0 q20 -10 44 6 v8 h-216z" fill="#F4EFD9"/>` +
        dots(
          [
            [170, 228],
            [230, 226],
            [296, 228],
          ],
          4,
          '#E88B3A',
        )
      : '') +
    `<rect x="142" y="208" width="196" height="16" rx="8" fill="#D9432F"/>` +
    `<path d="M124 212 q14 -20 29 0 q14 -20 29 0 q14 -20 29 0 q14 -20 29 0 q14 -20 29 0 q14 -20 29 0 q14 -20 29 0 q14 -20 29 0 v8 h-232z" fill="#7DB843"/>` +
    `<path d="M136 204 q0 -96 104 -96 q104 0 104 96 q0 8 -8 8 h-192 q-8 0 -8 -8z" fill="#DE9A40"/>` +
    `<path d="M168 150 q32 -30 80 -30" stroke="#F3C57C" stroke-width="10" fill="none" stroke-linecap="round" opacity=".8"/>` +
    seeds
  );
}

/** A plate seen from above; `content` is drawn inside it. */
const plate = (content, r = 128) =>
  `<circle cx="240" cy="184" r="${r + 8}" fill="#000" opacity=".12"/>` +
  `<circle cx="240" cy="180" r="${r}" fill="#FBF7EE"/>` +
  `<circle cx="240" cy="180" r="${r - 18}" fill="none" stroke="#E6DDCB" stroke-width="3"/>` +
  content;

const rice = (cx, cy) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="62" ry="50" fill="#F6E7B8"/>` +
  dots(
    [
      [cx - 30, cy - 10],
      [cx - 8, cy - 26],
      [cx + 20, cy - 14],
      [cx + 30, cy + 12],
      [cx - 16, cy + 18],
      [cx + 4, cy + 4],
      [cx - 36, cy + 14],
    ],
    4,
    '#FFF6D8',
  ) +
  dots(
    [
      [cx + 14, cy + 24],
      [cx - 26, cy - 22],
    ],
    3,
    '#C9A24A',
  );
const salad = (cx, cy) =>
  dots(
    [
      [cx, cy],
      [cx + 22, cy - 10],
      [cx + 12, cy + 18],
      [cx - 16, cy + 14],
    ],
    13,
    '#6FB23C',
  ) +
  dots(
    [
      [cx + 4, cy - 18],
      [cx + 28, cy + 10],
      [cx - 10, cy - 4],
    ],
    9,
    '#E04A32',
  ) +
  dots(
    [
      [cx + 16, cy + 2],
      [cx - 2, cy + 22],
    ],
    7,
    '#F2F0E4',
  );

function shawarmaPlate() {
  const strips = [
    [214, 196, -20],
    [246, 186, 14],
    [232, 222, 40],
    [268, 214, -32],
    [286, 190, 60],
    [250, 238, 0],
    [208, 232, 70],
  ]
    .map(
      ([x, y, r], i) =>
        `<rect x="${x - 26}" y="${y - 8}" width="52" height="16" rx="8" fill="${i % 2 ? '#B9652A' : '#9A4E1E'}" transform="rotate(${r} ${x} ${y})"/>`,
    )
    .join('');
  return plate(
    rice(190, 138) +
      salad(300, 126) +
      strips +
      `<circle cx="162" cy="228" r="24" fill="#F7F1DF"/><circle cx="162" cy="228" r="17" fill="#EFE2B8"/>`,
  );
}

function kebabPlate() {
  const skewer = (y) =>
    `<rect x="126" y="${y - 2}" width="232" height="4" rx="2" fill="#B8A078"/>` +
    [166, 212, 258, 304]
      .map(
        (x) =>
          `<rect x="${x - 20}" y="${y - 13}" width="40" height="26" rx="13" fill="#7A3B1C"/><rect x="${x - 12}" y="${y - 13}" width="5" height="26" fill="#3B1A0C" opacity=".55"/><rect x="${x + 6}" y="${y - 13}" width="5" height="26" fill="#3B1A0C" opacity=".55"/>`,
      )
      .join('');
  return plate(
    rice(240, 118) +
      skewer(196) +
      skewer(232) +
      dots(
        [
          [150, 150],
          [168, 132],
        ],
        11,
        '#F1EBDD',
      ) +
      dots(
        [
          [330, 140],
          [316, 122],
          [336, 164],
        ],
        10,
        '#6FB23C',
      ) +
      `<circle cx="318" cy="150" r="10" fill="#E04A32"/>`,
  );
}

function wrap({ falafel = false }) {
  const fill = falafel
    ? dots(
        [
          [214, 110],
          [250, 100],
          [284, 116],
        ],
        20,
        '#8A5A22',
      ) +
      dots(
        [
          [214, 110],
          [250, 100],
          [284, 116],
        ],
        12,
        '#A9772F',
      ) +
      dots(
        [
          [232, 128],
          [268, 132],
        ],
        10,
        '#6FB23C',
      )
    : dots(
        [
          [216, 112],
          [246, 102],
          [278, 112],
          [262, 128],
        ],
        15,
        '#A9591F',
      ) +
      dots(
        [
          [232, 126],
          [286, 128],
        ],
        10,
        '#F4C24A',
      ) +
      dots(
        [
          [204, 128],
          [250, 122],
        ],
        8,
        '#C6D65A',
      );
  return (
    `<g transform="rotate(-14 240 200)">` +
    `<ellipse cx="248" cy="118" rx="60" ry="26" fill="#E9CD95"/>${fill}` +
    `<path d="M188 118 q60 34 120 0 l-20 170 q-40 22 -80 0z" fill="#EAD2A0"/>` +
    `<path d="M196 118 q52 28 104 0" fill="none" stroke="#C9A768" stroke-width="3"/>` +
    dots(
      [
        [224, 166],
        [262, 186],
        [240, 214],
      ],
      5,
      '#C9A768',
      0.6,
    ) +
    `<path d="M196 196 q52 24 104 0 l-12 94 q-40 22 -80 0z" fill="#FBF7EE"/>` +
    `<path d="M199 222 q49 22 98 0 l-3 22 q-46 22 -92 0z" fill="#D9532F"/>` +
    `</g>`
  );
}

function halloumi() {
  const slab = (x) =>
    `<rect x="${x}" y="176" width="56" height="34" rx="6" fill="#FBF3DC"/><path d="M${x + 10} 180 l12 26 M${x + 26} 180 l12 26 M${x + 42} 180 l10 24" stroke="#B9772E" stroke-width="5" stroke-linecap="round"/>`;
  return (
    `<path d="M112 250 q0 -24 26 -24 h204 q26 0 26 24 q0 30 -30 30 h-196 q-30 0 -30 -30z" fill="#D9A04E"/>` +
    `<rect x="124" y="208" width="232" height="18" rx="9" fill="#D9432F"/>` +
    dots(
      [
        [150, 208],
        [206, 208],
        [262, 208],
        [318, 208],
      ],
      13,
      '#8CC152',
    ) +
    slab(128) +
    slab(190) +
    slab(252) +
    slab(306) +
    `<path d="M112 172 q0 -52 128 -52 q128 0 128 52 q0 10 -12 10 h-232 q-12 0 -12 -10z" fill="#E2AC5A"/>` +
    `<path d="M150 150 q40 -20 96 -20" stroke="#F3CE8B" stroke-width="9" fill="none" stroke-linecap="round"/>` +
    leaf(330, 196, -30) +
    leaf(140, 200, 200)
  );
}

function club() {
  const tri = (dx, dy) =>
    `<g transform="translate(${dx} ${dy})">` +
    `<path d="M0 0 l150 0 l-75 -120z" fill="#F1D9A7"/><path d="M0 0 l150 0 l-75 -120z" fill="none" stroke="#C99B55" stroke-width="6" stroke-linejoin="round"/>` +
    `<path d="M22 -26 h106" stroke="#7DB843" stroke-width="10" stroke-linecap="round"/>` +
    `<path d="M34 -44 h82" stroke="#D9432F" stroke-width="9" stroke-linecap="round"/>` +
    `<path d="M44 -62 h62" stroke="#F3E3BF" stroke-width="10" stroke-linecap="round"/>` +
    `<path d="M54 -80 h42" stroke="#C98A3A" stroke-width="8" stroke-linecap="round"/>` +
    `<rect x="73" y="-150" width="4" height="60" fill="#B8A078"/><circle cx="75" cy="-152" r="8" fill="#D9432F"/></g>`;
  return tri(98, 296) + tri(232, 296) + fries(400, 268, 0.62);
}

function hummus() {
  return plate(
    `<circle cx="240" cy="180" r="98" fill="#E9D3A0"/>` +
      `<path d="M240 180 m-70 0 a70 70 0 1 1 70 70" fill="none" stroke="#D8BD82" stroke-width="16" stroke-linecap="round"/>` +
      `<path d="M240 180 m-36 0 a36 36 0 1 1 36 36" fill="none" stroke="#D8BD82" stroke-width="12" stroke-linecap="round"/>` +
      `<ellipse cx="246" cy="184" rx="30" ry="24" fill="#C9A227" opacity=".85"/>` +
      dots(
        [
          [236, 178],
          [252, 190],
          [258, 174],
        ],
        7,
        '#E8D08A',
      ) +
      dots(
        [
          [188, 132],
          [300, 142],
          [206, 236],
          [288, 230],
          [172, 190],
        ],
        4,
        '#B5392A',
      ) +
      leaf(262, 150, -20) +
      leaf(204, 210, 150),
    118,
  );
}

function arabicSalad() {
  const pieces = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (let i = 0; i < 46; i++) {
    const a = rnd() * Math.PI * 2;
    const d = Math.sqrt(rnd()) * 86;
    const colour = ['#7DB843', '#E04A32', '#A8D46A', '#F2F0E4', '#4E9A3B'][i % 5];
    pieces.push(
      `<rect x="${(240 + Math.cos(a) * d - 9).toFixed(1)}" y="${(180 + Math.sin(a) * d - 9).toFixed(1)}" width="18" height="18" rx="5" fill="${colour}" transform="rotate(${(rnd() * 90).toFixed(0)} ${(240 + Math.cos(a) * d).toFixed(1)} ${(180 + Math.sin(a) * d).toFixed(1)})"/>`,
    );
  }
  return plate(
    `<circle cx="240" cy="180" r="100" fill="#EDE6D2"/>` +
      pieces.join('') +
      `<path d="M300 116 a26 26 0 1 1 -1 0z" fill="#F7E36B"/><path d="M300 124 a18 18 0 1 1 -1 0z" fill="#FBF0A0"/>`,
    118,
  );
}

function mozzarella() {
  const stick = (x, y, r) =>
    `<g transform="rotate(${r} ${x} ${y})"><rect x="${x - 62}" y="${y - 15}" width="124" height="30" rx="15" fill="#D99A3C"/>` +
    dots(
      [
        [x - 40, y - 4],
        [x - 12, y + 5],
        [x + 18, y - 5],
        [x + 44, y + 4],
      ],
      3,
      '#F4CE83',
    ) +
    `</g>`;
  return (
    plate(
      stick(214, 150, -12) +
        stick(232, 186, 6) +
        stick(214, 222, -4) +
        `<g transform="rotate(10 250 120)"><rect x="196" y="106" width="108" height="30" rx="15" fill="#D99A3C"/><rect x="290" y="108" width="34" height="26" rx="10" fill="#FBF3DC"/></g>`,
    ) +
    `<circle cx="336" cy="232" r="34" fill="#FBF7EE"/><circle cx="336" cy="232" r="25" fill="#C9342A"/><circle cx="328" cy="226" r="6" fill="#E26A55"/>`
  );
}

function knafeh() {
  const crumbs = [
    [214, 150],
    [250, 140],
    [272, 168],
    [230, 178],
    [256, 200],
    [218, 208],
    [244, 166],
    [270, 196],
    [204, 182],
  ];
  return plate(
    `<circle cx="240" cy="180" r="92" fill="#E0822A"/><circle cx="240" cy="180" r="92" fill="none" stroke="#C96A1C" stroke-width="6"/>` +
      `<path d="M168 150 q72 -34 144 0 M160 180 h160 M168 210 q72 34 144 0" stroke="#F0A24A" stroke-width="5" fill="none" opacity=".8"/>` +
      dots(crumbs, 7, '#7DB843') +
      dots(
        crumbs.map(([x, y]) => [x + 9, y + 6]),
        4,
        '#A8D46A',
      ) +
      `<path d="M300 104 q24 30 4 54" stroke="#F4C24A" stroke-width="6" fill="none" stroke-linecap="round" opacity=".9"/>`,
    118,
  );
}

function cheesecake() {
  return (
    `<ellipse cx="240" cy="290" rx="150" ry="20" fill="#FBF7EE"/>` +
    `<path d="M120 276 l230 0 l0 -92 l-230 46z" fill="#F7E9BF"/>` +
    `<path d="M120 276 h230 v-22 h-230z" fill="#B97A3A"/>` +
    `<path d="M120 230 l230 -46 v20 q-16 20 -30 2 q-16 24 -34 6 q-14 26 -34 8 q-18 24 -38 12 q-16 20 -34 14 q-14 14 -30 6z" fill="#B3243B"/>` +
    `<path d="M120 230 l230 -46 l-60 -30 l-180 60z" fill="#C92F48"/>` +
    dots(
      [
        [190, 206],
        [240, 190],
        [292, 172],
      ],
      10,
      '#7A1630',
    ) +
    dots(
      [
        [193, 203],
        [243, 187],
        [295, 169],
      ],
      3,
      '#E88A9A',
    ) +
    leaf(256, 176, -40)
  );
}

function brownie() {
  const block = (x, y, r) =>
    `<g transform="rotate(${r} ${x} ${y})"><rect x="${x - 76}" y="${y - 38}" width="152" height="76" rx="8" fill="#4A2413"/><rect x="${x - 76}" y="${y - 38}" width="152" height="20" rx="8" fill="#6B3720"/><path d="M${x - 50} ${y - 28} q30 -8 60 0" stroke="#8A4C2E" stroke-width="4" fill="none" stroke-linecap="round"/>` +
    dots(
      [
        [x - 40, y + 8],
        [x + 6, y + 16],
        [x + 44, y + 2],
      ],
      6,
      '#2E140A',
    ) +
    `</g>`;
  return (
    `<ellipse cx="240" cy="292" rx="150" ry="18" fill="#FBF7EE"/>` +
    block(232, 248, -3) +
    block(252, 176, 8) +
    dots(
      [
        [150, 286],
        [334, 290],
        [306, 276],
      ],
      5,
      '#4A2413',
    )
  );
}

function cookie() {
  const one = (x, y, r) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#D9A25A"/><circle cx="${x - r * 0.18}" cy="${y - r * 0.2}" r="${r * 0.82}" fill="#E5B56F"/>` +
    dots(
      [
        [x - r * 0.4, y - r * 0.3],
        [x + r * 0.3, y - r * 0.45],
        [x + r * 0.45, y + r * 0.2],
        [x - r * 0.1, y + r * 0.45],
        [x - r * 0.55, y + r * 0.25],
        [x + r * 0.05, y - r * 0.02],
      ],
      r * 0.13,
      '#4A2413',
    );
  return (
    `<ellipse cx="240" cy="296" rx="160" ry="16" fill="#000" opacity=".1"/>` +
    one(180, 196, 88) +
    one(318, 222, 70) +
    dots(
      [
        [262, 290],
        [120, 292],
        [394, 288],
      ],
      5,
      '#B98443',
    )
  );
}

// ----------------------------------------------------------------- drinks ---

function hotCup({ coffee, foam, art = false, dust = false, small = false }) {
  const s = small ? 0.72 : 1;
  return (
    `<g transform="translate(${240 - 240 * s} ${300 - 300 * s}) scale(${s})">` +
    `<ellipse cx="240" cy="290" rx="150" ry="24" fill="#F3ECDD"/><ellipse cx="240" cy="286" rx="96" ry="13" fill="#E2D8C3"/>` +
    `<path d="M338 190 q54 -4 50 34 q-4 34 -62 34" fill="none" stroke="#FBF7EE" stroke-width="18" stroke-linecap="round"/>` +
    `<path d="M136 166 h208 q0 122 -104 122 q-104 0 -104 -122z" fill="#FBF7EE"/>` +
    `<path d="M136 166 h40 q0 104 64 122 q-104 0 -104 -122z" fill="#EDE5D3"/>` +
    `<ellipse cx="240" cy="166" rx="104" ry="26" fill="#FBF7EE"/>` +
    `<ellipse cx="240" cy="168" rx="92" ry="20" fill="${coffee}"/>` +
    (foam
      ? `<ellipse cx="240" cy="168" rx="80" ry="15" fill="${foam}"/>`
      : `<ellipse cx="216" cy="163" rx="34" ry="6" fill="#fff" opacity=".18"/>`) +
    (art
      ? `<path d="M240 180 q-34 -12 -20 -22 q12 -6 20 6 q8 -12 20 -6 q14 10 -20 22z" fill="#FBF3E2"/>`
      : '') +
    (dust
      ? dots(
          [
            [206, 164],
            [226, 172],
            [250, 162],
            [270, 172],
            [240, 168],
            [286, 164],
          ],
          4,
          '#7A4A2A',
          0.75,
        )
      : '') +
    steam(214, 132) +
    `</g>`
  );
}

function finjan() {
  const cup = (x) =>
    `<path d="M${x - 44} 196 h88 q-4 84 -44 84 q-40 0 -44 -84z" fill="#FBF7EE"/>` +
    `<path d="M${x - 41} 226 h82 l-3 18 h-76z" fill="#C8402B"/>` +
    dots(
      [
        [x - 22, 235],
        [x, 235],
        [x + 22, 235],
      ],
      4,
      '#F4C24A',
    ) +
    `<ellipse cx="${x}" cy="196" rx="44" ry="11" fill="#FBF7EE"/><ellipse cx="${x}" cy="197" rx="36" ry="8" fill="#3B2314"/>`;
  return (
    `<ellipse cx="240" cy="292" rx="170" ry="18" fill="#E7C98B"/>` +
    cup(176) +
    cup(300) +
    steam(150, 166) +
    steam(274, 166) +
    `<ellipse cx="238" cy="290" rx="9" ry="5" fill="#8FB34A" transform="rotate(-20 238 290)"/><ellipse cx="256" cy="296" rx="9" ry="5" fill="#7DA23E" transform="rotate(24 256 296)"/><ellipse cx="222" cy="298" rx="8" ry="4.5" fill="#9BC158"/>`
  );
}

/** A tall glass. `layers` are [colour, from, to] bands measured 0 (bottom) … 1 (top of the liquid). */
function glass({ layers, ice = true, straw = '#D9432F', cream = false, garnish = '', extra = '' }) {
  const top = 86;
  const bottom = 292;
  const xl = (y) => 168 + ((y - top) / (bottom - top)) * 22;
  const xr = (y) => 312 - ((y - top) / (bottom - top)) * 22;
  const liquidTop = 112;
  const band = ([colour, from, to]) => {
    const y1 = bottom - (bottom - liquidTop) * to;
    const y2 = bottom - (bottom - liquidTop) * from;
    return `<path d="M${xl(y1)} ${y1} L${xr(y1)} ${y1} L${xr(y2)} ${y2} L${xl(y2)} ${y2}z" fill="${colour}"/>`;
  };
  const cubes = ice
    ? [
        [214, 138, -12],
        [262, 150, 16],
        [232, 182, 8],
        [270, 204, -10],
      ]
        .map(
          ([x, y, r]) =>
            `<rect x="${x - 19}" y="${y - 19}" width="38" height="38" rx="8" fill="#fff" opacity=".42" transform="rotate(${r} ${x} ${y})"/>`,
        )
        .join('')
    : '';
  return (
    (straw
      ? `<rect x="268" y="34" width="12" height="230" rx="6" fill="${straw}" transform="rotate(10 274 150)"/>`
      : '') +
    layers.map(band).join('') +
    cubes +
    extra +
    `<path d="M${xl(top)} ${top} L${xr(top)} ${top} L${xr(bottom)} ${bottom} q-50 12 -100 0z" fill="#fff" opacity=".16"/>` +
    `<path d="M${xl(top)} ${top} L${xr(top)} ${top} L${xr(bottom)} ${bottom} q-50 12 -100 0z" fill="none" stroke="#fff" stroke-width="5" opacity=".75" stroke-linejoin="round"/>` +
    `<path d="M186 104 l14 170" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".5"/>` +
    (cream
      ? `<path d="M170 104 q-6 -36 30 -34 q4 -30 40 -26 q36 -4 40 26 q36 -2 30 34z" fill="#FFF8EC"/><path d="M196 78 q30 -22 54 6 q20 -14 40 8" stroke="#C98A2C" stroke-width="6" fill="none" stroke-linecap="round"/>`
      : '') +
    garnish
  );
}

const citrus = (x, y, rind, flesh) =>
  `<circle cx="${x}" cy="${y}" r="40" fill="${rind}"/><circle cx="${x}" cy="${y}" r="33" fill="${flesh}"/>` +
  [0, 45, 90, 135]
    .map(
      (a) =>
        `<path d="M${x - 33} ${y} h66" stroke="${rind}" stroke-width="3" opacity=".7" transform="rotate(${a} ${x} ${y})"/>`,
    )
    .join('');

function teaGlass() {
  return (
    `<ellipse cx="240" cy="292" rx="130" ry="18" fill="#F3ECDD"/>` +
    `<path d="M312 170 q46 0 42 34 q-4 30 -50 30" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity=".8"/>` +
    `<path d="M176 150 h128 l-10 132 q-54 12 -108 0z" fill="#C5651E"/>` +
    `<path d="M176 150 h128 l-3 34 h-122z" fill="#D9812F"/>` +
    leaf(206, 182, 20, '#5FA944') +
    leaf(262, 176, 150, '#4E9A3B') +
    leaf(232, 164, -60, '#6FB23C') +
    `<path d="M170 126 h140 l-16 158 q-54 12 -108 0z" fill="#fff" opacity=".16"/>` +
    `<path d="M170 126 h140 l-16 158 q-54 12 -108 0z" fill="none" stroke="#fff" stroke-width="5" opacity=".8" stroke-linejoin="round"/>` +
    steam(214, 110)
  );
}

function bottle() {
  return (
    `<rect x="218" y="40" width="44" height="26" rx="6" fill="#2E7DB8"/>` +
    `<path d="M214 66 h52 v22 q32 18 32 60 v124 q0 18 -18 18 h-80 q-18 0 -18 -18 v-124 q0 -42 32 -60z" fill="#CFEAF7"/>` +
    `<path d="M182 168 h116 v62 h-116z" fill="#2E7DB8"/><path d="M182 182 q58 -22 116 0 v14 q-58 -22 -116 0z" fill="#7FC4EA"/>` +
    `<path d="M200 120 q-6 20 -6 40 M200 240 v40" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".8"/>` +
    dots(
      [
        [262, 140],
        [272, 250],
        [250, 266],
      ],
      5,
      '#fff',
      0.7,
    )
  );
}

function can() {
  return (
    `<ellipse cx="240" cy="74" rx="62" ry="14" fill="#C9CED3"/>` +
    `<path d="M178 74 v196 q0 22 62 22 q62 0 62 -22 v-196 q-62 22 -124 0z" fill="#D9432F"/>` +
    `<path d="M178 150 q62 22 124 0 v56 q-62 22 -124 0z" fill="#FBF3E2"/>` +
    `<path d="M178 166 q62 22 124 0 v10 q-62 22 -124 0z" fill="#F4B63B"/>` +
    `<ellipse cx="240" cy="72" rx="50" ry="10" fill="#E3E7EA"/><ellipse cx="246" cy="72" rx="14" ry="5" fill="#9AA3AA"/>` +
    `<path d="M192 96 v160" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".35"/>` +
    dots(
      [
        [280, 110],
        [270, 240],
        [290, 226],
      ],
      5,
      '#fff',
      0.5,
    )
  );
}

// ------------------------------------------------------------- catalogue ---

const COFFEE = '#4A2A18';
const MENU = {
  'classic-burger': ['#F3D9A4', burger({}) + fries(402, 268, 0.6)],
  'crispy-chicken-burger': [
    '#F5E0B8',
    burger({ patty: '#C98A3A', cheese: false, slaw: true, crumb: true }) + fries(402, 268, 0.6),
  ],
  'chicken-shawarma-plate': ['#EBCB8B', shawarmaPlate(), false],
  'grilled-kebab-plate': ['#E6B980', kebabPlate(), false],
  'shawarma-wrap': ['#F0D7A8', wrap({})],
  'halloumi-sandwich': ['#DDE8C0', halloumi()],
  'falafel-wrap': ['#E3E6B5', wrap({ falafel: true })],
  'club-sandwich': ['#F4DDB0', club()],
  fries: ['#F6D98C', fries(240, 232, 1.5)],
  hummus: ['#E2C891', hummus(), false],
  'arabic-salad': ['#CFE3B0', arabicSalad(), false],
  'mozzarella-sticks': ['#F1CF9A', mozzarella(), false],
  knafeh: ['#F2C08A', knafeh(), false],
  cheesecake: ['#F3C9CF', cheesecake(), false],
  brownie: ['#DDBE9C', brownie(), false],
  'chocolate-cookie': ['#EED6A8', cookie(), false],
  espresso: ['#C9A27C', hotCup({ coffee: '#3A1F10', foam: '#B8763A', small: true }), false],
  americano: ['#D3B08C', hotCup({ coffee: '#2E180C' }), false],
  cappuccino: ['#E6C7A2', hotCup({ coffee: COFFEE, foam: '#F3E3C8', dust: true }), false],
  latte: ['#EBD2B4', hotCup({ coffee: '#B57B4A', foam: '#C99562', art: true }), false],
  'arabic-coffee': ['#DDB877', finjan(), false],
  'iced-latte': [
    '#D9C3A5',
    glass({
      layers: [
        ['#F4E6CF', 0, 0.42],
        ['#D8AF82', 0.42, 0.62],
        ['#8A5630', 0.62, 1],
      ],
    }),
  ],
  'iced-americano': ['#C9B7A0', glass({ layers: [['#3B2013', 0, 1]], straw: '#F4B63B' })],
  'caramel-frappe': [
    '#EBCF9F',
    glass({
      layers: [
        ['#D9B07A', 0, 0.9],
        ['#C99455', 0.9, 1],
      ],
      ice: false,
      cream: true,
      straw: '#7A4A2A',
    }),
  ],
  'cold-brew': [
    '#B9A590',
    glass({
      layers: [
        ['#24120A', 0, 0.3],
        ['#3B2013', 0.3, 1],
      ],
      straw: null,
    }),
  ],
  'orange-juice': [
    '#FBD98A',
    glass({ layers: [['#F28C1B', 0, 1]], straw: '#4E9A3B', garnish: citrus(322, 104, '#F28C1B', '#FBB040') }),
  ],
  'lemon-mint': [
    '#D7EBA8',
    glass({
      layers: [['#C7DD5B', 0, 1]],
      straw: '#F4B63B',
      garnish: citrus(322, 104, '#E8D43A', '#F7EE8A') + leaf(196, 96, -70) + leaf(228, 92, -110, '#6FB23C'),
      extra: leaf(214, 228, 30, '#3E8A2E') + leaf(262, 252, 200, '#4E9A3B'),
    }),
  ],
  'strawberry-banana': [
    '#F7CBD0',
    glass({
      layers: [
        ['#F29AAE', 0, 0.7],
        ['#F7B6C2', 0.7, 1],
      ],
      ice: false,
      straw: '#F4D35E',
      garnish:
        `<path d="M298 76 q32 -18 50 10 q-6 40 -36 46 q-30 -12 -14 -56z" fill="#D9342F"/><path d="M306 78 q14 -18 34 -2 q-18 8 -34 2z" fill="#4E9A3B"/>` +
        dots(
          [
            [314, 98],
            [330, 104],
            [320, 116],
          ],
          2.5,
          '#F8D9A0',
        ),
    }),
  ],
  'pomegranate-juice': [
    '#E9B7BE',
    glass({
      layers: [['#8E1436', 0, 1]],
      straw: '#FBF3E2',
      extra: dots(
        [
          [214, 250],
          [250, 262],
          [272, 240],
          [232, 222],
        ],
        6,
        '#C22A4E',
        0.9,
      ),
      garnish:
        dots(
          [
            [336, 286],
            [354, 296],
            [322, 300],
            [346, 276],
          ],
          7,
          '#B01E42',
        ) +
        dots(
          [
            [334, 284],
            [352, 294],
            [320, 298],
            [344, 274],
          ],
          2.5,
          '#F29AAE',
        ),
    }),
  ],
  'mint-tea': ['#E7D29A', teaGlass(), false],
  'mineral-water': ['#BFE0EE', bottle()],
  'soft-drink': ['#F2C4A8', can()],
};

for (const [slug, [bg, body, shadow]] of Object.entries(MENU)) {
  writeFileSync(resolve(out, `${slug}.svg`), frame(bg, body, { shadow: shadow !== false }));
}
console.log(`drew ${Object.keys(MENU).length} illustrations → public/menu`);
