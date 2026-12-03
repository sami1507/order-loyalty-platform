import pg from 'pg';
import { config } from './config';

/** One "something changed" ping. Screens react by re-reading from the database. */
export interface OrderPing {
  b: number; // branch id
  o: number; // order id
  k: string; // what happened
}
type Listener = (ping: OrderPing) => void;

interface Hub {
  listeners: Set<Listener>;
  client: pg.Client | null;
  connecting: boolean;
}
// One LISTEN connection per process, surviving hot reloads in development.
const globalForHub = globalThis as unknown as { __olpHub?: Hub };
const hub: Hub =
  globalForHub.__olpHub ??
  (globalForHub.__olpHub = { listeners: new Set(), client: null, connecting: false });

async function connect(): Promise<void> {
  if (hub.client || hub.connecting) return;
  hub.connecting = true;
  try {
    const client = new pg.Client({ connectionString: config.databaseUrl });
    client.on('notification', (msg) => {
      if (!msg.payload) return;
      try {
        const ping = JSON.parse(msg.payload) as OrderPing;
        for (const listener of hub.listeners) listener(ping);
      } catch {
        /* ignore malformed payloads */
      }
    });
    const drop = () => {
      if (hub.client !== client) return;
      hub.client = null;
      // Subscribers fall back to polling until the connection is back.
      if (hub.listeners.size > 0) setTimeout(() => void connect(), 2000);
    };
    client.on('error', drop);
    client.on('end', drop);
    await client.connect();
    await client.query('listen order_events');
    hub.client = client;
  } catch {
    if (hub.listeners.size > 0) setTimeout(() => void connect(), 2000);
  } finally {
    hub.connecting = false;
  }
}

/** Subscribe to order pings (PostgreSQL NOTIFY, sent when the changing transaction commits). */
export function subscribe(listener: Listener): () => void {
  hub.listeners.add(listener);
  void connect();
  return () => {
    hub.listeners.delete(listener);
  };
}

/**
 * A Server-Sent-Events response that forwards the pings `filter` lets through.
 * Clients treat every message as "refetch now", so a missed ping costs nothing:
 * reconnecting or polling brings them back in sync from the database.
 */
export function sseResponse(
  request: Request,
  filter: (ping: OrderPing) => boolean,
  withOrderId: boolean,
): Response {
  const encoder = new TextEncoder();
  let cleanup = () => undefined as void;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };
      send('retry: 3000\n\n');
      send('event: hello\ndata: {}\n\n');
      const unsubscribe = subscribe((ping) => {
        if (filter(ping))
          send(`data: ${JSON.stringify(withOrderId ? { k: ping.k, o: ping.o } : { k: ping.k })}\n\n`);
      });
      const heartbeat = setInterval(() => send(': keep-alive\n\n'), 20_000);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      request.signal.addEventListener('abort', cleanup);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
