import type { InventoryItem } from '@/data/inventory';

const isLocal =
  window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

const API_BASE = isLocal
  ? 'http://localhost:3000'
  : 'https://psrs-admin-dhanush-git-uis-projects.vercel.app';

/** The backend refused the staff password (or none was sent). */
export class AuthError extends Error {}

/** Live stock list. Throws when the backend can't be reached, so callers never mistake sample data for live data. */
export async function fetchLiveInventory(): Promise<InventoryItem[]> {
  const response = await fetch(`${API_BASE}/api/inventory`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`The inventory server answered with an error (${response.status}).`);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error('The inventory server sent an unexpected answer.');
  return data;
}

/** Creates a product. The password is checked by the backend, never in the browser. */
export async function createProduct(item: InventoryItem, password: string): Promise<void> {
  const response = await fetch(`${API_BASE}/api/products`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${password}`,
    },
    body: JSON.stringify(item),
  });
  if (response.ok) return;
  if (response.status === 401 || response.status === 403) {
    throw new AuthError('That password was not accepted. Please sign in again.');
  }
  const body = await response.json().catch(() => null);
  throw new Error(
    typeof body?.error === 'string' ? body.error : `The product was not saved (error ${response.status}).`
  );
}
