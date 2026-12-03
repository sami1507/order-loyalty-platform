import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The licensed brand font (Thmanyah Sans).
 *
 * Its licence allows embedding in a web application only as part of a packaged
 * product and forbids making the font files downloadable. So the files are
 * never committed, never placed under public/, and never get a URL of their
 * own: when the owner has put them in fonts/licensed (see docs/FONTS.md) they
 * are embedded, unmodified, as data inside one generated stylesheet.
 * The original file names are kept — nothing is renamed, converted or subset.
 */
const FACES = [
  ['thmanyahsans-Regular.woff2', 400],
  ['thmanyahsans-Medium.woff2', 500],
  ['thmanyahsans-Bold.woff2', 700],
] as const;

export const BRAND_FONT_DIR = resolve(process.cwd(), 'fonts/licensed');

let cached: { dir: string; css: string | null } | undefined;

/** The stylesheet that registers the brand font, or null when its files are not installed. */
export function brandFontCss(dir: string = BRAND_FONT_DIR): string | null {
  if (cached?.dir === dir) return cached.css;
  const faces = FACES.filter(([file]) => existsSync(resolve(dir, file)));
  const css =
    faces.length === 0
      ? null
      : faces
          .map(
            ([file, weight]) =>
              `@font-face{font-family:'Thmanyah Sans';font-style:normal;font-weight:${weight};font-display:swap;` +
              `src:url(data:font/woff2;base64,${readFileSync(resolve(dir, file)).toString('base64')}) format('woff2')}`,
          )
          .join('\n');
  cached = { dir, css };
  return css;
}
