import { createHash, timingSafeEqual } from 'node:crypto';
import type { InventoryItem } from '../src/data/inventory.js';
import { getDb, SetupError } from './db.js';

const MIN_PASSWORD_LENGTH = 12;
const MAX_IMAGES = 4;
const MAX_STOCK = 1_000_000;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function isStaff(request: Request): boolean {
  const expected = process.env.ADMIN_PASSWORD ?? '';
  if (expected.length < MIN_PASSWORD_LENGTH) return false;
  const given = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  const hash = (value: string) => createHash('sha256').update(value).digest();
  // The browser URI-encodes the password because headers only carry plain ASCII.
  return timingSafeEqual(hash(given), hash(encodeURIComponent(expected)));
}

async function requireStaff(request: Request) {
  if ((process.env.ADMIN_PASSWORD ?? '').length < MIN_PASSWORD_LENGTH) {
    throw new SetupError(`ADMIN_PASSWORD must be set to at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (!isStaff(request)) {
    await new Promise((resolve) => setTimeout(resolve, 500)); // slows down guessing
    throw new HttpError(401, 'That password is not correct.');
  }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'The request could not be read.');
  }
  return body as Record<string, unknown>;
}

function text(body: Record<string, unknown>, key: string, max: number, required = false): string {
  const value = body[key] ?? '';
  if (typeof value !== 'string' || value.length > max) throw new HttpError(400, `"${key}" is not valid.`);
  if (required && !value.trim()) throw new HttpError(400, `"${key}" is required.`);
  return value.trim();
}

function amount(body: Record<string, unknown>, key: string): number {
  const value = body[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new HttpError(400, `"${key}" must be a number that is not negative.`);
  }
  return value;
}

/** Photos arrive as JPEG data URLs. Returns their base64 parts. */
function photos(body: Record<string, unknown>): string[] {
  const { images } = body;
  if (!Array.isArray(images) || images.length < 1 || images.length > MAX_IMAGES) {
    throw new HttpError(400, `Please add 1 to ${MAX_IMAGES} photos.`);
  }
  return images.map((image) => {
    // "/9j/" is how the first bytes of every JPEG look in base64.
    const match = typeof image === 'string' && /^data:image\/jpeg;base64,(\/9j\/[A-Za-z0-9+/]+={0,2})$/.exec(image);
    if (!match) throw new HttpError(400, 'One of the photos is not a valid JPEG.');
    return match[1];
  });
}

async function listInventory(request: Request) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT p.sku, p.stock, p.details, to_char(p.updated_at, 'YYYY-MM-DD') AS updated,
            (SELECT count(*)::integer FROM product_images i WHERE i.sku = p.sku) AS photos
     FROM products p ORDER BY p.created_at DESC, p.sku`
  );
  const staff = isStaff(request);
  return json(
    rows.map((row) => {
      const stock = row.stock as number;
      const uploaded = Array.from(
        { length: row.photos as number },
        (_, n) => `/api/images?sku=${encodeURIComponent(row.sku as string)}&n=${n + 1}`
      );
      const item: InventoryItem = {
        ...(row.details as InventoryItem),
        currentStock: stock,
        status: stock === 0 ? 'Out of Stock' : stock <= 10 ? 'Low Stock' : 'In Stock',
        lastUpdatedDate: row.updated as string,
      };
      if (uploaded.length > 0) item.images = uploaded;
      if (!staff) delete item.costPrice; // what PSR pays is not for visitors
      return item;
    })
  );
}

async function createProduct(request: Request) {
  await requireStaff(request);
  const body = await readJson(request);
  const sku = text(body, 'sku', 40, true).toUpperCase();
  if (!/^[A-Z0-9-]+$/.test(sku)) throw new HttpError(400, 'The SKU can only have letters, numbers and hyphens.');
  const stock = amount(body, 'currentStock');
  if (!Number.isInteger(stock) || stock > MAX_STOCK) throw new HttpError(400, 'The quantity must be a whole number.');
  const images = photos(body);
  const description = text(body, 'description', 300, true);
  const category = text(body, 'category', 100, true);
  const details = {
    name: text(body, 'name', 200, true),
    sku,
    productCode: text(body, 'productCode', 40) || sku,
    category,
    subCategory: text(body, 'subCategory', 100) || category,
    manufacturer: text(body, 'manufacturer', 200),
    compatibleMachine: text(body, 'compatibleMachine', 500),
    description,
    longDescription: text(body, 'longDescription', 5000) || description,
    material: text(body, 'material', 200),
    dimensions: text(body, 'dimensions', 200),
    weight: text(body, 'weight', 50),
    costPrice: amount(body, 'costPrice'),
    sellingPrice: amount(body, 'sellingPrice'),
    currency: text(body, 'currency', 3, true),
    warehouse: text(body, 'warehouse', 100, true),
    rack: text(body, 'rack', 50),
    rackPosition: text(body, 'rackPosition', 50),
    images: [],
    barcode: `BAR-${sku}`,
    qrCode: `QR-${sku}`,
  };

  const db = await getDb();
  // One statement, so a product is never saved without its photos.
  const { rows } = await db.query(
    `WITH added AS (
       INSERT INTO products (sku, stock, details) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT DO NOTHING RETURNING sku
     )
     INSERT INTO product_images (sku, position, jpeg)
     SELECT added.sku, photo.n, decode(photo.data, 'base64')
     FROM added, unnest($4::text[]) WITH ORDINALITY AS photo (data, n)
     RETURNING sku`,
    [sku, stock, JSON.stringify(details), images]
  );
  if (rows.length === 0) {
    throw new HttpError(409, `SKU ${sku} is already in the inventory. Please use a different SKU.`);
  }
  return json({ sku }, 201);
}

async function adjustStock(request: Request) {
  await requireStaff(request);
  const body = await readJson(request);
  const sku = text(body, 'sku', 40, true);
  const quantity = amount(body, 'quantity');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_STOCK) {
    throw new HttpError(400, 'The quantity must be a whole number of 1 or more.');
  }
  if (body.action !== 'INBOUND' && body.action !== 'OUTBOUND') throw new HttpError(400, '"action" is not valid.');
  const change = body.action === 'INBOUND' ? quantity : -quantity;

  const db = await getDb();
  const { rows } = await db.query(
    `UPDATE products SET stock = stock + $2::integer, updated_at = now()
     WHERE sku = $1 AND stock + $2::integer BETWEEN 0 AND ${MAX_STOCK} RETURNING stock`,
    [sku, change]
  );
  if (rows.length === 0) throw new HttpError(409, 'There is not enough stock for that change.');
  return json({ sku, currentStock: rows[0].stock });
}

async function getImage(url: URL) {
  const n = Number(url.searchParams.get('n'));
  const db = await getDb();
  const { rows } = await db.query('SELECT jpeg FROM product_images WHERE sku = $1 AND position = $2', [
    url.searchParams.get('sku') ?? '',
    Number.isInteger(n) && n > 0 && n <= MAX_IMAGES ? n : 0,
  ]);
  if (rows.length === 0) throw new HttpError(404, 'Photo not found.');
  return new Response(new Uint8Array(rows[0].jpeg as Uint8Array), {
    headers: {
      'Content-Type': 'image/jpeg',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}

export async function handleApi(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // On Vercel the rewrite passes the path as ?path=; in development it is still in the URL.
  const path = url.searchParams.get('path') ?? url.pathname.replace(/^\/api\/?/, '');
  try {
    switch (`${request.method} ${path}`) {
      case 'GET inventory': return await listInventory(request);
      case 'GET images': return await getImage(url);
      case 'POST session': await requireStaff(request); return json({ ok: true });
      case 'POST products': return await createProduct(request);
      case 'POST products/adjust-stock': return await adjustStock(request);
      default: throw new HttpError(404, 'Not found.');
    }
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: err instanceof SetupError ? err.message : 'Something went wrong on the server.' }, 500);
  }
}
