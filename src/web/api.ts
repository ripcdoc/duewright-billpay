import type { AppState } from '../server/store.ts';
import { isPracticing } from './nav.ts';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T = AppState>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method, cache: 'no-store',
      headers: { 'x-duewright': '1', ...(isPracticing() && { 'x-duewright-practice': '1' }), ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("Can't reach your server. Check your connection, then try again. Trying again is safe.", 0);
  }
  if ([502, 503, 504].includes(res.status)) throw new ApiError("Can't reach your server. Trying again is safe.", 0);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.message ?? 'Something went wrong. Please try again.', res.status);
  return data as T;
}
