import type { SessionUser } from './types';

const SESSION_KEY = 'gigbid.session';

export interface Session {
  token: string;
  user: SessionUser;
}

export const sessionStore = {
  get: (): Session | null => JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null'),
  set: (session: Session) => localStorage.setItem(SESSION_KEY, JSON.stringify(session)),
  clear: () => localStorage.removeItem(SESSION_KEY),
};

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

/** fetch wrapper: bearer token, JSON in and out, and the API's { error: { code, message, details } } shape. */
export async function api<T>(path: string, options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const session = sessionStore.get();
  const response = await fetch(`/api${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const details = body?.error?.details?.map((d: { path: string; message: string }) => `${d.path}: ${d.message}`).join('; ');
    throw new ApiError(response.status, body?.error?.code ?? 'ERROR', details || body?.error?.message || response.statusText);
  }
  return body as T;
}
