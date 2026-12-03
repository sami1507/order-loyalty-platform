import { brandFontCss } from '@/server/brandFont';

// Read from disk when the server runs, so a build never contains the licensed files.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(): Response {
  const css = brandFontCss();
  if (!css) {
    return new Response('/* brand font is not installed; the bundled fallback is in use */\n', {
      status: 404,
      headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return new Response(css, {
    headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=86400' },
  });
}
