import type { InventoryItem } from '@/data/inventory';

const PASSWORD_KEY = 'psr_admin_password';

/** The server did not accept the staff password. */
export class AuthError extends Error {}

/** True once the server has accepted a password in this tab. The server still checks every change. */
export const isSignedIn = () => sessionStorage.getItem(PASSWORD_KEY) !== null;
export const forgetPassword = () => sessionStorage.removeItem(PASSWORD_KEY);

function authHeader(password = sessionStorage.getItem(PASSWORD_KEY)): Record<string, string> {
  return password ? { Authorization: `Bearer ${encodeURIComponent(password)}` } : {};
}

async function call(path: string, init?: RequestInit) {
  const response = await fetch(`/api/${path}`, init);
  const body = await response.json().catch(() => null);
  if (response.ok && body) return body;
  if (response.status === 401) {
    forgetPassword();
    throw new AuthError('That password is not correct. Please sign in again.');
  }
  if (response.status === 413) throw new Error('The photos are too large. Please remove one and try again.');
  throw new Error(typeof body?.error === 'string' ? body.error : `The server answered with an error (${response.status}).`);
}

const post = (path: string, body: unknown, password?: string) =>
  call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(password) },
    body: JSON.stringify(body),
  });

export async function checkPassword(password: string): Promise<void> {
  await post('session', {}, password);
  sessionStorage.setItem(PASSWORD_KEY, password);
}

export async function fetchLiveInventory(): Promise<InventoryItem[]> {
  const data = await call('inventory', { headers: authHeader() });
  if (!Array.isArray(data)) throw new Error('The server sent an unexpected answer.');
  return data;
}

export async function createProduct(item: InventoryItem): Promise<void> {
  await post('products', item);
}

/** Changes the stock and returns the new quantity. */
export async function adjustStock(sku: string, direction: 'in' | 'out', quantity: number): Promise<number> {
  const result = await post('products/adjust-stock', {
    sku,
    action: direction === 'in' ? 'INBOUND' : 'OUTBOUND',
    quantity,
  });
  return result.currentStock;
}
