import { handle } from '@/server/api';

// The API talks to PostgreSQL and holds open event streams: Node runtime, never cached.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handle;
export const POST = handle;
