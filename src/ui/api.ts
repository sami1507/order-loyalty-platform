/** A failed API call, carrying the server's stable error code. `status` 0 means the network itself failed. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readonly details: any = null,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options.signal,
      // The custom header is what the server's cross-site request check looks for.
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json', 'x-olp-client': 'web' },
      body: method === 'GET' ? undefined : JSON.stringify(options.body ?? {}),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'network', 'Network error');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error?.code ?? 'internal',
      data?.error?.message ?? 'Request failed',
      data?.error?.details,
    );
  }
  return data as T;
}
