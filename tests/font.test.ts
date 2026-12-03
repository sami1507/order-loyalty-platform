import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandFontCss } from '@/server/brandFont';

describe('licensed brand font', () => {
  it('registers nothing when the files are not installed', () => {
    expect(brandFontCss(mkdtempSync(join(tmpdir(), 'olp-font-none-')))).toBeNull();
  });

  it('embeds installed files as data under their real name, never as a downloadable address', () => {
    const dir = mkdtempSync(join(tmpdir(), 'olp-font-'));
    const bytes = Buffer.from('not a real font, only bytes to embed');
    writeFileSync(join(dir, 'thmanyahsans-Regular.woff2'), bytes);
    writeFileSync(join(dir, 'thmanyahsans-Bold.woff2'), bytes);
    const css = brandFontCss(dir)!;
    expect(css.match(/@font-face/g)).toHaveLength(2);
    expect(css).toContain("font-family:'Thmanyah Sans'");
    expect(css).toContain('font-weight:400');
    expect(css).toContain('font-weight:700');
    // The bytes go in untouched, and no rule points at a file a visitor could fetch.
    expect(css).toContain(`url(data:font/woff2;base64,${bytes.toString('base64')})`);
    expect(css).not.toMatch(/url\(\s*['"]?(\/|https?:)/);
  });
});
