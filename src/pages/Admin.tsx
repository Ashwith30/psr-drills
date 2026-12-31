import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle, ImagePlus, Lock, LogOut, PackagePlus, X } from 'lucide-react';
import type { InventoryItem } from '@/data/inventory';
import { AuthError, createProduct, fetchLiveInventory } from '@/lib/adminApi';
import { resizeImage } from '@/lib/resizeImage';

const CATEGORIES = [
  'Rotation Motors', 'Crankcase', 'Piston Assembly', 'Valves',
  'Bearings & Seals', 'Fasteners', 'Air System',
];
const WAREHOUSES = [
  'Main Warehouse A', 'Small Parts Sump B', 'Bearing Drawer C', 'Logistics Locker D',
];
const MAX_PHOTOS = 4;
const PASSWORD_KEY = 'psr_admin_password';

const EMPTY_FORM = {
  name: '', sku: '', productCode: '', category: CATEGORIES[0], subCategory: '',
  manufacturer: '', compatibleMachine: '', description: '', longDescription: '',
  material: '', dimensions: '', weight: '', costPrice: '', sellingPrice: '',
  currency: 'USD', currentStock: '', warehouse: WAREHOUSES[0], rack: '', rackPosition: '',
};
type FormState = typeof EMPTY_FORM;

const inputClass =
  'w-full px-4 py-3 border border-brand-bordergray rounded-xl bg-white font-sans text-sm text-brand-charcoal focus:outline-none focus:border-brand-red focus:ring-1 focus:ring-brand-red';

function toItem(form: FormState, images: string[]): InventoryItem {
  const sku = form.sku.trim().toUpperCase();
  const stock = Number(form.currentStock);
  return {
    name: form.name.trim(),
    sku,
    productCode: form.productCode.trim() || sku,
    category: form.category,
    subCategory: form.subCategory.trim() || form.category,
    manufacturer: form.manufacturer.trim(),
    compatibleMachine: form.compatibleMachine.trim(),
    description: form.description.trim(),
    longDescription: form.longDescription.trim() || form.description.trim(),
    material: form.material.trim(),
    dimensions: form.dimensions.trim(),
    weight: form.weight.trim() ? `${form.weight.trim()} kg` : '',
    costPrice: Number(form.costPrice),
    sellingPrice: Number(form.sellingPrice),
    currency: form.currency,
    currentStock: stock,
    warehouse: form.warehouse,
    rack: form.rack.trim(),
    rackPosition: form.rackPosition.trim(),
    // Same thresholds as the stock in / stock out buttons on /inventory.
    status: stock === 0 ? 'Out of Stock' : stock <= 10 ? 'Low Stock' : 'In Stock',
    images,
    barcode: `BAR-${sku}`,
    qrCode: `QR-${sku}`,
    lastUpdatedDate: new Date().toISOString().split('T')[0],
  };
}

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="font-heading text-xs font-bold text-brand-graphite">
        {label}
        {required && <span className="text-brand-red"> *</span>}
      </span>
      {children}
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="border-t border-brand-bordergray pt-6">
      <legend className="pr-4 font-heading text-lg font-bold text-brand-charcoal">{title}</legend>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">{children}</div>
    </fieldset>
  );
}

export default function Admin() {
  const [password, setPassword] = useState(() => sessionStorage.getItem(PASSWORD_KEY) ?? '');
  const [passwordInput, setPasswordInput] = useState('');
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [images, setImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<InventoryItem | null>(null);

  // Keep the staff page out of search results.
  useEffect(() => {
    const tag = document.createElement('meta');
    tag.name = 'robots';
    tag.content = 'noindex';
    document.head.appendChild(tag);
    return () => tag.remove();
  }, []);

  const signIn = (e: FormEvent) => {
    e.preventDefault();
    sessionStorage.setItem(PASSWORD_KEY, passwordInput);
    setPassword(passwordInput);
    setPasswordInput('');
    setError('');
  };

  const signOut = () => {
    sessionStorage.removeItem(PASSWORD_KEY);
    setPassword('');
  };

  const text = (key: keyof FormState) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value })),
    className: inputClass,
  });

  const addPhotos = async (files: File[]) => {
    setError('');
    if (images.length + files.length > MAX_PHOTOS) {
      setError(`You can add up to ${MAX_PHOTOS} photos.`);
      return;
    }
    try {
      const resized = await Promise.all(files.map(resizeImage));
      setImages((prev) => [...prev, ...resized].slice(0, MAX_PHOTOS));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The photo could not be added.');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError('');
    setSaved(null);
    if (images.length === 0) {
      setError('Please add at least one photo.');
      return;
    }

    const item = toItem(form, images);
    const inList = (list: InventoryItem[]) =>
      list.some((other) => other.sku.toUpperCase() === item.sku);

    setSaving(true);
    try {
      if (inList(await fetchLiveInventory())) {
        throw new Error(`SKU ${item.sku} is already in the inventory. Please use a different SKU.`);
      }
      await createProduct(item, password);
      // Only report success once the live inventory really lists the product.
      const listed = await fetchLiveInventory().then(inList, () => false);
      if (!listed) {
        throw new Error(
          `The server accepted ${item.sku}, but it is not showing in the inventory yet. Check the inventory page before adding it again.`
        );
      }
      setSaved(item);
      setForm(EMPTY_FORM);
      setImages([]);
      window.scrollTo(0, 0);
    } catch (err) {
      if (err instanceof AuthError) signOut();
      setError(
        err instanceof TypeError
          ? 'The inventory server could not be reached. Nothing you typed was lost, so please try again.'
          : err instanceof Error ? err.message : 'The product was not saved.'
      );
    } finally {
      setSaving(false);
    }
  };

  const errorBox = error && (
    <p role="alert" className="p-4 rounded-xl border border-brand-red/30 bg-brand-red/5 font-sans text-sm text-brand-crimson">
      {error}
    </p>
  );

  if (!password) {
    return (
      <div className="pt-40 pb-24 px-6 bg-white">
        <form onSubmit={signIn} className="max-w-sm mx-auto p-8 border border-brand-bordergray rounded-2xl space-y-5">
          <Lock className="text-brand-red" size={24} />
          <h1 className="font-display text-2xl font-extrabold text-brand-charcoal">Staff sign in</h1>
          {errorBox}
          <Field label="Password" required>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              className={inputClass}
            />
          </Field>
          <button type="submit" className="w-full py-3 rounded-xl bg-brand-red hover:bg-brand-crimson text-white font-heading text-sm font-bold transition-colors">
            Sign in
          </button>
          <p className="font-sans text-xs text-brand-graphite">Your password is checked when you save a product.</p>
        </form>
      </div>
    );
  }

  return (
    <div className="pt-28 pb-24 bg-white">
      <div className="max-w-4xl mx-auto px-6">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl font-extrabold tracking-tight text-brand-charcoal">Add a product</h1>
            <p className="mt-2 font-sans text-sm text-brand-graphite">
              Saved products appear on the inventory and products pages.
            </p>
          </div>
          <button type="button" onClick={signOut} className="inline-flex items-center gap-2 font-heading text-sm font-bold text-brand-graphite hover:text-brand-red">
            <LogOut size={16} /> Sign out
          </button>
        </div>

        {saved && (
          <div role="status" className="mb-8 p-5 rounded-xl border border-success/30 bg-success/5 flex items-start gap-3 font-sans text-sm text-brand-charcoal">
            <CheckCircle className="text-success shrink-0" size={20} />
            <p>
              <strong>{saved.name}</strong> ({saved.sku}) is in the inventory.{' '}
              <Link to="/inventory" className="font-bold text-brand-red underline">View inventory</Link>
            </p>
          </div>
        )}

        <form onSubmit={submit} className="space-y-10">
          <Section title="Product">
            <Field label="Product name" required><input required {...text('name')} /></Field>
            <Field label="SKU" required>
              <input required pattern="[A-Za-z0-9\-]+" title="Letters, numbers and hyphens only" placeholder="AT-BRG-6212" {...text('sku')} />
            </Field>
            <Field label="Category" required>
              <select {...text('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
            </Field>
            <Field label="Subcategory"><input {...text('subCategory')} /></Field>
            <Field label="Product code"><input placeholder="Same as SKU if left empty" {...text('productCode')} /></Field>
            <Field label="Manufacturer"><input {...text('manufacturer')} /></Field>
            <div className="md:col-span-2">
              <Field label="Short description" required><input required {...text('description')} /></Field>
            </div>
            <div className="md:col-span-2">
              <Field label="Full description"><textarea rows={4} {...text('longDescription')} /></Field>
            </div>
          </Section>

          <Section title="Photos">
            <div className="md:col-span-2 flex flex-wrap gap-4">
              {images.map((src, i) => (
                <div key={src} className="relative w-32 h-32 border border-brand-bordergray rounded-xl overflow-hidden">
                  <img src={src} alt={`Photo ${i + 1}`} className="w-full h-full object-contain" />
                  {i === 0 && (
                    <span className="absolute bottom-0 inset-x-0 py-0.5 bg-brand-charcoal text-white text-center text-xs">Main photo</span>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    onClick={() => setImages((prev) => prev.filter((_, n) => n !== i))}
                    className="absolute top-1 right-1 p-1 rounded-full bg-white border border-brand-bordergray hover:text-brand-red"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              {images.length < MAX_PHOTOS && (
                <label className="w-32 h-32 flex flex-col items-center justify-center gap-2 border border-dashed border-brand-graphite/40 rounded-xl cursor-pointer font-sans text-xs text-brand-graphite hover:border-brand-red hover:text-brand-red focus-within:border-brand-red">
                  <ImagePlus size={22} />
                  Add photos
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      void addPhotos(files);
                    }}
                  />
                </label>
              )}
            </div>
          </Section>

          <Section title="Price and stock">
            <Field label="Selling price" required><input type="number" required min="0" step="0.01" {...text('sellingPrice')} /></Field>
            <Field label="Cost price" required><input type="number" required min="0" step="0.01" {...text('costPrice')} /></Field>
            <Field label="Currency" required>
              <select {...text('currency')}><option>USD</option><option>INR</option></select>
            </Field>
            <Field label="Quantity in stock" required><input type="number" required min="0" step="1" {...text('currentStock')} /></Field>
          </Section>

          <Section title="Storage">
            <Field label="Warehouse" required>
              <select {...text('warehouse')}>{WAREHOUSES.map((w) => <option key={w}>{w}</option>)}</select>
            </Field>
            <Field label="Rack"><input placeholder="R-12" {...text('rack')} /></Field>
            <Field label="Position on rack"><input placeholder="B4" {...text('rackPosition')} /></Field>
          </Section>

          <Section title="Specifications">
            <Field label="Fits these machines"><input placeholder="Separate with commas" {...text('compatibleMachine')} /></Field>
            <Field label="Material"><input {...text('material')} /></Field>
            <Field label="Dimensions"><input placeholder="110mm x 60mm x 22mm" {...text('dimensions')} /></Field>
            <Field label="Weight (kg)"><input type="number" min="0" step="any" {...text('weight')} /></Field>
          </Section>

          {errorBox}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-8 py-4 rounded-xl bg-brand-red hover:bg-brand-crimson disabled:opacity-60 text-white font-heading text-sm font-bold transition-colors"
          >
            <PackagePlus size={18} />
            {saving ? 'Saving…' : 'Add to inventory'}
          </button>
        </form>
      </div>
    </div>
  );
}
