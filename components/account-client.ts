'use client';

export async function accountRequest<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    cache: 'no-store', signal: signal ?? AbortSignal.timeout(15_000),
    ...(data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? 'The account service is temporarily unavailable.');
  return result as T;
}
