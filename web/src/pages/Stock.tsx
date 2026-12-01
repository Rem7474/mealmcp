import { Barcode, CheckSquare, MagnifyingGlass, Minus, Package, Plus, Snowflake, Thermometer } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, useAction } from '../api';
import { addDays, daysUntil, formatDate, formatMoney, formatMonth, formatQty, LOCATIONS, today } from '../format';
import { locale, type MessageKey, useT } from '../i18n';
import type { CatalogLookup, CatalogSearchHit, Location, StockAlerts, StockItem, WasteSummary } from '../types';
import { type ActionItem, ActionPopover, Badge, Button, Card, Empty, Fab, Field, Input, Select, Sheet, Tabs, useWide } from '../ui';
import { confirmation } from '../undo';
import { ProductSheet } from './ProductSheet';
import { CameraScan, canScan, cleanCode, isCode } from './Scan';
import { StarterStockCard } from './Starter';
import { LocationSelect, ProductDatalist, parseQty, UnitPrice, useCurrency, useProducts } from './shared';

const LOCATION_ICON = {
  fridge: <Thermometer size={16} className="text-accent" />,
  freezer: <Snowflake size={16} className="text-accent" />,
  pantry: <Package size={16} className="text-accent" />,
};

export function Stock() {
  const t = useT();
  const { run, pending } = useAction();
  const stock = useQuery({ queryKey: ['stock'], queryFn: () => api.get<StockItem[]>('/stock') });
  const alerts = useQuery({ queryKey: ['alerts'], queryFn: () => api.get<StockAlerts>('/stock/alerts') });
  const items = stock.data ?? [];
  const wide = useWide();
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [consuming, setConsuming] = useState(false);
  const [locationFilter, setLocationFilter] = useState<'all' | Location>('all');

  const toggleSelect = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const bulkMove = async (location: Location) => {
    const ids = [...selected];
    if (ids.length === 0) return;
    await run(() => Promise.all(ids.map((id) => api.patch(`/stock/${id}`, { location }))));
    setSelected(new Set());
    setSelecting(false);
  };

  const bulkDelete = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    await run(() => Promise.all(ids.map((id) => api.del(`/stock/${id}`))));
    setSelected(new Set());
    setSelecting(false);
  };

  return (
    <>
      <ProductDatalist />
      {alerts.data && alerts.data.lowStock.length > 0 && (
        <Card title={t('stock.lowStock')}>
          <ul className="flex flex-wrap gap-2 text-sm">
            {alerts.data.lowStock.map((p) => (
              <li key={p.productId}>
                <Badge tone="warn">
                  {p.name}: {formatQty(p.current, p.unit) || '0'} / {formatQty(p.minStock, p.unit)}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {alerts.data && alerts.data.opened.length > 0 && (
        <Card title={t('stock.opened.title')}>
          <ul className="flex flex-wrap gap-2 text-sm">
            {alerts.data.opened.map((i) => {
              const days = i.expiresOn ? daysUntil(i.expiresOn) : null;
              return (
                <li key={i.id}>
                  <Badge tone={days !== null && days <= 1 ? 'warn' : 'accent'}>
                    {i.name}: {formatQty(i.quantity, i.unit)} {t('stock.opened.left')}
                    {i.expiresOn ? ` · ${formatDate(i.expiresOn)}` : ''}
                  </Badge>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {alerts.data?.toDiscard && alerts.data.toDiscard.length > 0 && (
        <Card title={t('stock.alerts.toDiscard')}>
          <ul className="flex flex-wrap gap-2 text-sm">
            {alerts.data.toDiscard.map((i) => (
              <li key={i.id}>
                <Badge tone="warn">
                  {i.name}: {formatQty(i.quantity, i.unit)}
                  {i.expiresOn ? ` · ${formatDate(i.expiresOn)}` : ''}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {alerts.data?.expiring && alerts.data.expiring.length > 0 && (
        <Card title={t('stock.alerts.expiring')}>
          <ul className="flex flex-wrap gap-2 text-sm">
            {alerts.data.expiring.map((i) => (
              <li key={i.id}>
                <Badge tone="warn">
                  {i.name}: {formatQty(i.quantity, i.unit)}
                  {i.expiresOn ? ` · ${formatDate(i.expiresOn)}` : ''}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {stock.isSuccess && items.length === 0 && <StarterStockCard />}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end">
        {items.length > 0 && (
          <>
            <Button
              variant={selecting ? 'active' : 'secondary'}
              aria-pressed={selecting}
              onClick={() => {
                setSelecting((s) => !s);
                setSelected(new Set());
              }}
            >
              <CheckSquare size={16} />
              {selecting ? t('stock.select.done') : t('stock.select.toggle')}
            </Button>
            <Button onClick={() => setConsuming(true)}>
              <Minus size={16} />
              {t('stock.consume.title')}
            </Button>
          </>
        )}
        <AddForm />
      </div>
      {consuming && <ConsumeSheet onClose={() => setConsuming(false)} />}
      {selecting && selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface-high p-3 text-sm">
          <span className="font-medium">{t('stock.select.count', { n: selected.size })}</span>
          <Select
            aria-label={t('stock.select.moveTo')}
            value=""
            disabled={pending}
            onChange={(e) => {
              if (e.target.value) void bulkMove(e.target.value as Location);
            }}
            className="h-10 sm:h-9"
          >
            <option value="">{t('stock.select.moveTo')}</option>
            {LOCATIONS.map((l) => (
              <option key={l} value={l}>
                {t(`location.${l}`)}
              </option>
            ))}
          </Select>
          <Button variant="danger" compact disabled={pending} onClick={() => void bulkDelete()}>
            {t('stock.select.delete')}
          </Button>
        </div>
      )}
      {items.length > 0 && (
        <div className="lg:hidden">
          <Tabs
            label={t('location.label')}
            value={locationFilter}
            onChange={setLocationFilter}
            items={[
              { id: 'all', label: `${t('shopping.filter.all')} (${items.length})` },
              ...LOCATIONS.map((l) => ({
                id: l,
                label: (
                  <>
                    {LOCATION_ICON[l]}
                    <span>{t(`location.${l}`)}</span>
                    <span className="text-xs text-muted tabular-nums">{items.filter((i) => i.location === l).length}</span>
                  </>
                ),
              })),
            ]}
          />
        </div>
      )}
      <div className="grid items-start gap-x-4 gap-y-6 lg:grid-cols-3">
        {(wide || locationFilter === 'all' ? LOCATIONS : [locationFilter]).map((location) => {
          // Group multiple lots of the same product together; opened lots always surface before sealed ones.
          const here = items.filter((i) => i.location === location);
          const groups = groupStockByProduct(here);
          return (
            <section key={location}>
              <h2 className="mb-2 flex items-center gap-2 px-1 text-xl">
                {LOCATION_ICON[location]}
                {t(`location.${location}`)}
                <span className="font-sans text-sm text-muted tabular-nums">{here.length}</span>
              </h2>
              {here.length === 0 ? (
                // An empty place is one quiet line, not a card of its own. Nothing is said while the stock is still loading.
                <p className="rounded-2xl border-2 border-dashed border-line px-3.5 py-2.5 text-sm text-muted">
                  {stock.data ? t('stock.nothingHere') : ' '}
                </p>
              ) : (
                <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-surface px-3.5">
                  {groups.map((group) =>
                    group.length === 1 ? (
                      <StockRow
                        key={group[0]!.id}
                        item={group[0]!}
                        selecting={selecting}
                        selected={selected.has(group[0]!.id)}
                        onToggle={() => toggleSelect(group[0]!.id)}
                      />
                    ) : (
                      <StockGroup
                        key={`p-${group[0]!.productId}`}
                        items={group}
                        selecting={selecting}
                        selected={selected}
                        onToggle={toggleSelect}
                      />
                    ),
                  )}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      <WasteCard />
    </>
  );
}

function AddForm() {
  const t = useT();
  const { run, pending } = useAction();
  const [form, setForm] = useState({
    name: '',
    quantity: '1',
    unit: '',
    location: 'fridge',
    expiresOn: '',
    dateKind: '',
    note: '',
    approximate: false,
    packSize: '',
    opened: false,
    openedOn: '',
    price: '',
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [open, setOpen] = useState(false);
  const { data: products = [] } = useProducts();
  // The barcode: scanned or typed, looked up once, and what came back (names to choose from, brand, a note).
  const [code, setCode] = useState('');
  const [camera, setCamera] = useState(false);
  const [looking, setLooking] = useState(false);
  const [catalogHits, setCatalogHits] = useState<CatalogSearchHit[] | null>(null);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [scan, setScan] = useState<{
    code: string;
    note: 'known' | 'found' | 'unknown' | 'offline';
    name?: string;
    brand?: string;
    names: string[];
  } | null>(null);

  /** Fills the form from a code: a code seen before gives its product and size, else the catalogue's entry. */
  const lookup = async (raw: string) => {
    const next = cleanCode(raw);
    setCode(next);
    if (!isCode(next) || scan?.code === next) return;
    setLooking(true);
    try {
      const found = await api.get<CatalogLookup>(`/catalog/products/${next}?lang=${locale().slice(0, 2)}`);
      const size = found.known ? { size: found.known.packSize, unit: found.known.unit } : found.hit?.packSize;
      const names = [
        ...new Set([...found.suggestions.map((p) => p.name), found.hit?.name, found.hit?.genericName].filter((n): n is string => !!n)),
      ];
      const name = found.known?.productName ?? names[0];
      setForm((f) => ({
        ...f,
        ...(name ? { name } : {}),
        quantity: '1',
        ...(size?.size && size.unit ? { packSize: String(size.size), unit: size.unit } : {}),
      }));
      setScan({
        code: next,
        note: found.known ? 'known' : found.hit ? 'found' : 'unknown',
        name: found.known?.productName ?? found.hit?.name,
        brand: found.hit?.brand ?? undefined,
        names: found.known ? [] : names,
      });
    } catch {
      // The catalogue is out of reach: the form stays as typed, and the code is still sent with the stock line.
      setScan({ code: next, note: 'offline', names: [] });
    } finally {
      setLooking(false);
    }
  };

  const searchCatalog = async () => {
    const q = form.name.trim();
    if (q.length < 2) return;
    setSearchingCatalog(true);
    try {
      setCatalogHits(await api.get<CatalogSearchHit[]>(`/catalog/search?q=${encodeURIComponent(q)}&lang=${locale().slice(0, 2)}`));
    } catch {
      setCatalogHits([]);
    } finally {
      setSearchingCatalog(false);
    }
  };

  const sizeNow = parseQty(form.packSize);
  const hasPacks = !form.approximate && sizeNow !== undefined && !Number.isNaN(sizeNow);
  const packs = parseQty(form.quantity) ?? 1;
  const step = (by: number) => set({ quantity: String(Math.max(1, Math.round(packs) + by)) });
  // The sizes already known for this product, one per barcode, as shortcuts.
  const formats = (products.find((p) => p.name.toLowerCase() === form.name.trim().toLowerCase())?.barcodes ?? []).filter(
    (b) => b.packSize && b.unit,
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const size = parseQty(form.packSize);
    const price = parseQty(form.price);
    const inPacks = !form.approximate && size !== undefined && !Number.isNaN(size);
    await run(() =>
      api.post('/stock', {
        name: form.name,
        // With a pack size, the quantity field is the number of packs: "3 x 200 ml".
        quantity: form.approximate || inPacks ? undefined : parseQty(form.quantity),
        ...(inPacks ? { packSize: size, packCount: form.opened ? 1 : parseQty(form.quantity) } : {}),
        ...(isCode(code) ? { barcode: code } : {}),
        opened: form.opened || undefined,
        ...(form.opened && form.openedOn ? { openedOn: form.openedOn } : {}),
        ...(price !== undefined && !Number.isNaN(price) && price >= 0 ? { price } : {}),
        approximate: form.approximate,
        unit: form.unit || undefined,
        location: form.location,
        expiresOn: form.expiresOn || null,
        ...(form.expiresOn && form.dateKind ? { dateKind: form.dateKind } : {}),
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
      }),
    );
    set({ name: '', quantity: '1', expiresOn: '', dateKind: '', note: '', packSize: '', opened: false, openedOn: '', price: '' });
    setCode('');
    setScan(null);
    setCamera(false);
    setOpen(false);
  };

  return (
    <>
      <div className="flex justify-end max-sm:hidden">
        <Button variant="primary" onClick={() => setOpen(true)}>
          <Plus size={16} />
          {t('stock.add.title')}
        </Button>
      </div>
      <Fab label={t('stock.add.title')} onClick={() => setOpen(true)} />
      {open && (
        <Sheet title={t('stock.add.title')} onClose={() => setOpen(false)}>
          <form onSubmit={submit} className="space-y-3">
            <div className="min-w-0">
              <span className="mb-1 block text-xs font-medium text-muted">{t('stock.barcode')}</span>
              <div className="flex gap-2">
                <Input
                  inputMode="numeric"
                  autoComplete="off"
                  aria-label={t('stock.barcode')}
                  value={code}
                  onChange={(e) => setCode(cleanCode(e.target.value))}
                  onBlur={(e) => void lookup(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || !isCode(code)) return;
                    e.preventDefault();
                    void lookup(code);
                  }}
                  className="w-full"
                />
                {canScan() && (
                  <Button aria-label={t('stock.scan.start')} title={t('stock.scan.start')} onClick={() => setCamera((c) => !c)}>
                    <Barcode size={18} />
                  </Button>
                )}
              </div>
            </div>
            {camera && (
              <CameraScan
                onCode={(c) => {
                  setCamera(false);
                  void lookup(c);
                }}
                onClose={() => setCamera(false)}
              />
            )}
            {looking && <p className="text-sm text-muted">{t('stock.scan.looking')}</p>}
            {scan && !looking && (
              <div role="status" className="space-y-1.5 text-sm text-muted">
                <p>
                  {scan.note === 'known' && t('stock.scan.known', { name: scan.name ?? '' })}
                  {scan.note === 'found' && t('stock.scan.found', { name: scan.name ?? '' })}
                  {scan.note === 'unknown' && t('stock.scan.unknown')}
                  {scan.note === 'offline' && t('stock.scan.offline')}
                  {scan.brand ? ` ${t('stock.scan.brand', { brand: scan.brand })}` : ''}
                </p>
                {scan.names.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>{t('stock.scan.nameAs')}</span>
                    {scan.names.map((n) => (
                      <Button key={n} compact variant={form.name === n ? 'active' : 'secondary'} onClick={() => set({ name: n })}>
                        {n}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <Field label={t('common.product')}>
              <div className="flex gap-2">
                <Input
                  required
                  autoFocus
                  list="product-names"
                  placeholder={t('common.product')}
                  aria-label={t('common.product')}
                  value={form.name}
                  onChange={(e) => {
                    set({ name: e.target.value });
                    setCatalogHits(null);
                  }}
                  className="w-full"
                />
                <Button
                  aria-label={t('stock.catalog.search')}
                  title={t('stock.catalog.search')}
                  disabled={searchingCatalog || form.name.trim().length < 2}
                  onClick={() => void searchCatalog()}
                >
                  <MagnifyingGlass size={18} />
                </Button>
              </div>
            </Field>
            {catalogHits && (
              <div className="space-y-1.5 rounded-xl bg-surface-high/60 p-2.5 text-sm">
                {catalogHits.length === 0 ? (
                  <p className="text-muted">{t('stock.catalog.noHits')}</p>
                ) : (
                  <ul className="max-h-40 space-y-1 overflow-y-auto">
                    {catalogHits.map((hit) => (
                      <li key={hit.code}>
                        <button
                          type="button"
                          onClick={() => {
                            setCode(hit.code);
                            set({
                              name: hit.known?.productName ?? hit.name,
                              ...(hit.packSize ? { packSize: String(hit.packSize.size), unit: hit.packSize.unit } : {}),
                            });
                            setCatalogHits(null);
                          }}
                          className="w-full cursor-pointer rounded-lg px-2 py-1 text-left hover:bg-ink/8"
                        >
                          <span className="font-medium">{hit.name}</span>
                          {hit.brand && <span className="text-muted"> · {hit.brand}</span>}
                          {hit.packSize && (
                            <span className="text-muted">
                              {' '}
                              ({hit.packSize.size} {hit.packSize.unit})
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <span className="mb-1 block text-xs font-medium text-muted">{t('common.quantity')}</span>
                <div className="flex gap-1.5">
                  {hasPacks && (
                    <Button aria-label={t('stock.packs.less')} onClick={() => step(-1)} disabled={packs <= 1}>
                      <Minus size={14} />
                    </Button>
                  )}
                  <Input
                    required={!form.approximate}
                    disabled={form.approximate}
                    inputMode="decimal"
                    aria-label={t('common.quantity')}
                    value={form.approximate ? '' : form.quantity}
                    onChange={(e) => set({ quantity: e.target.value })}
                    className="w-full min-w-0"
                  />
                  {hasPacks && (
                    <Button aria-label={t('stock.packs.more')} onClick={() => step(1)}>
                      <Plus size={14} />
                    </Button>
                  )}
                </div>
              </div>
              <Field label={t('common.unit')}>
                <Input
                  list="unit-names"
                  aria-label={t('common.unit')}
                  value={form.unit}
                  onChange={(e) => set({ unit: e.target.value })}
                  className="w-full"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('location.label')}>
                <LocationSelect value={form.location} onChange={(e) => set({ location: e.target.value })} className="w-full" />
              </Field>
              <Field label={t('stock.expiry')}>
                <Input
                  type="date"
                  aria-label={t('stock.expiry')}
                  value={form.expiresOn}
                  onChange={(e) => set({ expiresOn: e.target.value })}
                  className="w-full"
                />
              </Field>
            </div>
            {form.expiresOn && <DateKindSelect value={form.dateKind} onChange={(v) => set({ dateKind: v })} />}
            <Field label={t('stock.note')}>
              <Input
                aria-label={t('stock.note')}
                maxLength={200}
                value={form.note}
                onChange={(e) => set({ note: e.target.value })}
                className="w-full"
              />
            </Field>
            <Field label={t('stock.packSize')}>
              <Input
                inputMode="decimal"
                aria-label={t('stock.packSize')}
                value={form.packSize}
                onChange={(e) => set({ packSize: e.target.value })}
                className="w-full"
              />
            </Field>
            {formats.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
                <span>{t('stock.formats')}</span>
                {formats.map((b) => (
                  <Button
                    key={b.code}
                    compact
                    variant={String(b.packSize) === form.packSize && b.unit === form.unit ? 'active' : 'secondary'}
                    onClick={() => {
                      setCode(b.code);
                      setScan(null);
                      set({ packSize: String(b.packSize), unit: b.unit ?? '' });
                    }}
                  >
                    {formatQty(b.packSize, b.unit ?? '')}
                  </Button>
                ))}
              </div>
            )}
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-high px-3.5 text-sm font-medium">
              {t('stock.approximate')}
              <input
                type="checkbox"
                className="size-5"
                checked={form.approximate}
                onChange={(e) => set({ approximate: e.target.checked })}
              />
            </label>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-high px-3.5 text-sm font-medium">
              {t('stock.alreadyOpened')}
              <input type="checkbox" className="size-5" checked={form.opened} onChange={(e) => set({ opened: e.target.checked })} />
            </label>
            {form.opened && (
              <Field label={t('stock.openedOn')}>
                <Input
                  type="date"
                  aria-label={t('stock.openedOn')}
                  value={form.openedOn}
                  onChange={(e) => set({ openedOn: e.target.value })}
                  className="w-full"
                />
              </Field>
            )}
            <Field label={t('stock.price')}>
              <Input
                inputMode="decimal"
                aria-label={t('stock.price')}
                placeholder="0.00"
                value={form.price}
                onChange={(e) => set({ price: e.target.value })}
                className="w-full"
              />
            </Field>
            <Button type="submit" variant="primary" disabled={pending} className="h-12 w-full text-base sm:h-12">
              {t('common.add')}
            </Button>
          </form>
        </Sheet>
      )}
    </>
  );
}

function DateKindSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  return (
    <Field label={t('stock.dateKind')}>
      <Select aria-label={t('stock.dateKind')} value={value} onChange={(e) => onChange(e.target.value)} className="w-full">
        <option value="">{t('stock.dateKind.unknown')}</option>
        <option value="use_by">{t('stock.dateKind.useBy')}</option>
        <option value="best_before">{t('stock.dateKind.bestBefore')}</option>
      </Select>
    </Field>
  );
}

/** Groups lots of the same product inside a location, keeping opened lots first and urgent expiries on top. */
function groupStockByProduct(items: StockItem[]): StockItem[][] {
  const byProduct = new Map<number, StockItem[]>();
  for (const item of items) {
    const bucket = byProduct.get(item.productId);
    if (bucket) bucket.push(item);
    else byProduct.set(item.productId, [item]);
  }
  const sortLots = (a: StockItem, b: StockItem) =>
    Number(b.opened) - Number(a.opened) || (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999') || a.id - b.id;
  const groups = [...byProduct.values()].map((lots) => lots.sort(sortLots));
  const earliest = (lots: StockItem[]) =>
    lots.reduce((min, i) => ((i.expiresOn ?? '9999').localeCompare(min) < 0 ? (i.expiresOn ?? '9999') : min), '9999');
  return groups.sort(
    (a, b) =>
      earliest(a).localeCompare(earliest(b)) ||
      Number(b.some((i) => i.opened)) - Number(a.some((i) => i.opened)) ||
      a[0]!.name.localeCompare(b[0]!.name),
  );
}

/** Multiple lots of one product in the same location: one shared header, compact sub-rows. */
function StockGroup({
  items,
  selecting,
  selected,
  onToggle,
}: {
  items: StockItem[];
  selecting: boolean;
  selected: Set<number>;
  onToggle: (id: number) => void;
}) {
  const first = items[0]!;
  const product = useProducts().data?.find((p) => p.id === first.productId);
  const [productSheet, setProductSheet] = useState(false);
  const sameUnit = items.every((i) => !i.approximate && i.unit === first.unit);
  const totalQty = sameUnit ? Math.round(items.reduce((sum, i) => sum + i.quantity, 0) * 1000) / 1000 : null;
  const hasOpened = items.some((i) => i.opened);
  const sharedBrand = items.every((i) => i.brand === first.brand) ? first.brand : null;
  const sharedPrice = !items.some((i) => i.paidPer) ? first.pricePer?.main : null;

  return (
    <li className="py-2 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          {product ? (
            <button
              type="button"
              onClick={() => setProductSheet(true)}
              className="cursor-pointer text-left text-base font-medium wrap-break-word hover:text-accent hover:underline"
            >
              {first.name}
            </button>
          ) : (
            <span className="text-base font-medium wrap-break-word">{first.name}</span>
          )}
          {sharedBrand && <span className="ml-1.5 text-xs font-normal text-muted">{sharedBrand}</span>}
          {sharedPrice && <UnitPrice price={sharedPrice} className="ml-2 text-xs text-muted" />}
        </div>
        {totalQty !== null && (
          <span className="shrink-0 text-xs font-medium text-muted tabular-nums">{formatQty(totalQty, first.unit)}</span>
        )}
      </div>
      <ul className="mt-1 divide-y divide-line/60 pl-3">
        {items.map((item) => (
          <StockRow
            key={item.id}
            item={item}
            grouped
            hasOpenedSibling={hasOpened}
            selecting={selecting}
            selected={selected.has(item.id)}
            onToggle={() => onToggle(item.id)}
          />
        ))}
      </ul>
      {productSheet && product && <ProductSheet key={product.id} product={product} onClose={() => setProductSheet(false)} />}
    </li>
  );
}

function StockRow({
  item,
  selecting,
  selected,
  onToggle,
  grouped = false,
  hasOpenedSibling = false,
}: {
  item: StockItem;
  selecting: boolean;
  selected: boolean;
  onToggle: () => void;
  grouped?: boolean;
  hasOpenedSibling?: boolean;
}) {
  const t = useT();
  const { run } = useAction();
  const days = item.expiresOn ? daysUntil(item.expiresOn) : null;
  const [editing, setEditing] = useState(false);
  const [freezing, setFreezing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [productSheet, setProductSheet] = useState(false);
  const product = useProducts().data?.find((p) => p.id === item.productId);

  const saveQuantity = (value: string) => {
    const quantity = parseQty(value);
    if (quantity === undefined || Number.isNaN(quantity) || quantity === item.quantity) return;
    void run(() => api.patch(`/stock/${item.id}`, { quantity }));
  };

  const actions: ActionItem[] = [
    { key: 'edit', label: t('stock.edit'), aria: t('stock.editTitle', { name: item.name }), run: () => setEditing(true) },
  ];
  if (item.opened && (item.packSize === null || item.quantity >= item.packSize - 1e-9))
    actions.push({
      key: 'unopen',
      label: t('stock.unopen'),
      aria: t('stock.unopenAria', { name: item.name }),
      run: () => void run(() => api.post(`/stock/${item.id}/unopen`, {})),
    });
  if (!item.approximate && !item.opened)
    actions.push({
      key: 'open',
      label: t('stock.open'),
      aria: t('stock.openAria', { name: item.name }),
      run: () => setOpening(true),
    });
  if (!item.approximate && !item.frozen)
    actions.push({
      key: 'freeze',
      label: t('stock.freeze'),
      aria: t('stock.freezeAria', { name: item.name }),
      run: () => setFreezing(true),
    });
  if (item.frozen || item.location === 'freezer')
    actions.push({
      key: 'thaw',
      label: t('stock.thaw'),
      aria: t('stock.thawAria', { name: item.name }),
      run: () => void run(() => api.post(`/stock/${item.id}/thaw`, {})),
    });
  actions.push({
    key: 'discard',
    label: t('stock.discard'),
    aria: t('stock.discardAria', { name: item.name }),
    divider: true,
    run: () => setDiscarding(true),
  });
  actions.push({
    key: 'remove',
    label: t('stock.removeShort'),
    aria: t('stock.remove', { name: item.name }),
    danger: true,
    run: () => void run(() => api.del(`/stock/${item.id}`)),
  });

  const hasPackDetail = item.packCount !== null && item.packSize !== null;
  const showSealedPackInline = grouped && !item.opened && hasPackDetail;

  return (
    <li className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-sm ${grouped ? 'py-1.5' : 'py-2'}`}>
      {selecting && (
        <input type="checkbox" aria-label={item.name} checked={selected} onChange={onToggle} className="size-4 accent-(--accent)" />
      )}
      {/* min-w keeps the name readable in a narrow column: the controls wrap to the next line instead of squeezing it. */}
      <div className="flex min-w-32 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
        {!grouped && (
          <div className="order-1 text-base font-medium wrap-break-word">
            {product ? (
              <button
                type="button"
                onClick={() => setProductSheet(true)}
                className="cursor-pointer text-left hover:text-accent hover:underline"
              >
                {item.name}
              </button>
            ) : (
              item.name
            )}
            {item.brand && <span className="ml-1.5 text-xs font-normal text-muted">{item.brand}</span>}
          </div>
        )}
        {item.opened && (
          <span className={`${grouped ? 'order-1' : 'order-3 basis-full'} inline-flex items-center gap-1.5 text-xs text-accent-soft`}>
            <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
            <span>{item.openedOn ? t('stock.openedBadge', { date: formatDate(item.openedOn) }) : t('stock.openedShort')}</span>
            {!item.approximate && item.packSize !== null && item.packSize > 0 && (
              <span className="text-muted tabular-nums">· {t('stock.ofPack', { pack: formatQty(item.packSize, item.unit) })}</span>
            )}
          </span>
        )}
        {showSealedPackInline && (
          <span className="order-1 text-xs text-muted tabular-nums">
            {item.packCount} × {formatQty(item.packSize!, item.unit)}
          </span>
        )}
        {grouped && !item.opened && !showSealedPackInline && hasOpenedSibling && (
          <span className="order-1 text-xs text-muted">{t('stock.sealedShort')}</span>
        )}
        {grouped && item.brand && <span className="order-1 text-xs text-muted">{item.brand}</span>}
        {item.note && <div className="order-3 basis-full text-xs text-muted">{item.note}</div>}
        {item.paidPer ? (
          <span className="order-3 basis-full text-xs text-muted">
            <UnitPrice price={item.paidPer.main} /> {t('price.paid')}
          </span>
        ) : (
          !grouped && item.pricePer && <UnitPrice price={item.pricePer.main} className="order-3 basis-full text-xs text-muted" />
        )}
        {(item.frozenOn || item.thawedOn) && (
          <div className="order-3 basis-full text-xs text-accent">
            {item.frozenOn
              ? t('stock.frozenBadge', { date: formatDate(item.frozenOn) })
              : t('stock.thawedBadge', { date: formatDate(item.thawedOn as string) })}
          </div>
        )}
        {hasPackDetail && !showSealedPackInline && (
          <div className="order-3 basis-full text-xs text-muted">
            {item.packCount} × {formatQty(item.packSize!, item.unit)}
          </div>
        )}
        {item.expiresOn && days !== null && (
          // The date is a chip that gets louder as it nears: calm, then amber, then red.
          <span
            title={t(days < 0 ? 'stock.expired' : item.dateKind === 'best_before' ? 'stock.bestBefore' : 'stock.useBy', {
              date: formatDate(item.expiresOn),
            })}
            className={`order-2 inline-block rounded-md px-1.5 py-0.5 text-xs ${
              item.expiryState === 'discard'
                ? 'bg-danger/15 text-danger'
                : item.expiryState === 'check' || item.expiryState === 'soon'
                  ? 'bg-warn/15 text-warn'
                  : 'bg-ink/5 text-muted'
            }`}
          >
            {item.expiryState === 'discard'
              ? t('stock.toDiscard')
              : item.expiryState === 'check'
                ? t('stock.toCheck')
                : days === 0
                  ? t('stock.today')
                  : t('stock.daysLeft', { n: days })}
          </span>
        )}
      </div>
      {item.approximate ? (
        <Badge tone="accent">{t('stock.approx.badge')}</Badge>
      ) : (
        <>
          <Input
            key={item.quantity}
            defaultValue={item.quantity}
            inputMode="decimal"
            aria-label={t('stock.quantityOf', { name: item.name })}
            onBlur={(e) => saveQuantity(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="h-10 w-16 rounded-b-none border-transparent border-b-control bg-transparent px-1 text-right text-base tabular-nums hover:border-b-muted focus:rounded-lg focus:bg-surface sm:h-9"
          />
          <span className="w-8 text-muted">{item.unit === 'piece' ? '' : item.unit}</span>
        </>
      )}
      {/* One native popover menu on every screen keeps each row to a single line. */}
      <ActionPopover label={t('common.more')} actions={actions} />
      {editing && (
        <EditStock
          item={item}
          onClose={() => setEditing(false)}
          onOpenProduct={
            product
              ? () => {
                  setEditing(false);
                  setProductSheet(true);
                }
              : undefined
          }
        />
      )}
      {productSheet && product && <ProductSheet key={product.id} product={product} onClose={() => setProductSheet(false)} />}
      {freezing && <FreezeLine item={item} onClose={() => setFreezing(false)} />}
      {opening && <OpenPack item={item} onClose={() => setOpening(false)} />}
      {discarding && (
        <DiscardLine item={item} defaultReason={days !== null && days < 0 ? 'expired' : 'spoiled'} onClose={() => setDiscarding(false)} />
      )}
    </li>
  );
}

function OpenPack({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const full = item.packSize ?? item.quantity;
  const [remaining, setRemaining] = useState(String(full));
  const qty = parseQty(remaining);
  const valid = qty !== undefined && !Number.isNaN(qty) && qty > 0 && qty <= full + 1e-9;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    await run(() => api.post(`/stock/${item.id}/open`, qty < full - 1e-9 ? { remaining: qty } : {}));
    onClose();
  };
  return (
    <Sheet title={t('stock.openTitle', { name: item.name })} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('stock.openRemaining', { unit: item.unit })}>
          <Input autoFocus inputMode="decimal" value={remaining} onChange={(e) => setRemaining(e.target.value)} className="w-full" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="submit" variant="primary" disabled={!valid || pending}>
            {t('stock.open')}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function DiscardLine({ item, defaultReason, onClose }: { item: StockItem; defaultReason: 'expired' | 'spoiled'; onClose: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [amount, setAmount] = useState(item.approximate ? '' : String(item.quantity));
  const [reason, setReason] = useState<'expired' | 'spoiled' | 'leftover' | 'other'>(defaultReason);
  const qty = parseQty(amount);
  const valid = item.approximate || (qty !== undefined && !Number.isNaN(qty) && qty > 0 && qty <= item.quantity + 1e-9);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const partial = !item.approximate && qty !== undefined && qty < item.quantity - 1e-9;
    await run(() => api.post(`/stock/${item.id}/discard`, { ...(partial ? { quantity: qty } : {}), reason }));
    onClose();
  };
  return (
    <Sheet title={t('stock.discardTitle', { name: item.name })} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {!item.approximate && (
          <Field label={t('stock.discardQuantity', { unit: item.unit })}>
            <Input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full" />
          </Field>
        )}
        <Field label={t('stock.discardReason')}>
          <Select
            aria-label={t('stock.discardReason')}
            value={reason}
            onChange={(e) => setReason(e.target.value as typeof reason)}
            className="w-full"
          >
            <option value="expired">{t('stock.discardReason.expired')}</option>
            <option value="spoiled">{t('stock.discardReason.spoiled')}</option>
            <option value="leftover">{t('stock.discardReason.leftover')}</option>
            <option value="other">{t('stock.discardReason.other')}</option>
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="submit" variant="primary" disabled={!valid || pending}>
            {t('stock.discard')}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** Freezes a whole line or part of it: prefilled with the full amount, lowering it splits the line. */
export function FreezeLine({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [amount, setAmount] = useState(String(item.quantity));
  const quantity = parseQty(amount);
  const valid = quantity !== undefined && !Number.isNaN(quantity) && quantity > 0 && quantity <= item.quantity + 1e-9;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const partial = quantity < item.quantity - 1e-9;
    await run(() =>
      api.post(`/stock/${item.id}/freeze`, {
        ...(partial ? { quantity } : {}),
        ...(item.thawed ? { refreeze: true } : {}),
      }),
    );
    onClose();
  };
  return (
    <Sheet title={t('stock.freezeTitle', { name: item.name })} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {item.thawed && <p className="rounded-xl bg-warn/15 px-3 py-2 text-sm text-warn">{t('stock.refreezeConfirm')}</p>}
        <p className="text-sm text-muted">{t('stock.freezeHelp', { total: formatQty(item.quantity, item.unit) })}</p>
        <Field label={t('stock.freezeQuantity', { unit: item.unit })}>
          <Input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="submit" variant="primary" disabled={!valid || pending}>
            {t('stock.freeze')}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** Where a stock lot is kept, when it goes off, its note and pack count; product-wide settings live in ProductSheet. */
export function EditStock({ item, onClose, onOpenProduct }: { item: StockItem; onClose: () => void; onOpenProduct?: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [location, setLocation] = useState<string>(item.location);
  const [expiresOn, setExpiresOn] = useState(item.expiresOn ?? '');
  const [openedOn, setOpenedOn] = useState(item.openedOn ?? '');
  const [dateKind, setDateKind] = useState<string>(item.dateKind ?? '');
  const [packs, setPacks] = useState(item.packCount === null ? '' : String(item.packCount));
  const [note, setNote] = useState(item.note ?? '');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const count = parseQty(packs);
    await run(() =>
      api.patch(`/stock/${item.id}`, {
        location,
        // The expiry is only sent when it was edited: otherwise a corrected opening date moves it by itself.
        ...(expiresOn !== (item.expiresOn ?? '') ? { expiresOn: expiresOn || null } : {}),
        ...(item.openedOn && openedOn && openedOn !== item.openedOn ? { openedOn } : {}),
        ...(dateKind !== (item.dateKind ?? '') ? { dateKind: dateKind || null } : {}),
        ...(note.trim() !== (item.note ?? '') ? { note: note.trim() || null } : {}),
        ...(item.packCount !== null && count !== undefined && !Number.isNaN(count) ? { packCount: count } : {}),
      }),
    );
    onClose();
  };

  return (
    <Sheet title={t('stock.editTitle', { name: item.name })} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('location.label')}>
          <LocationSelect value={location} onChange={(e) => setLocation(e.target.value)} className="w-full" />
        </Field>
        <Field label={t('stock.expiry')}>
          <Input
            type="date"
            aria-label={t('stock.expiry')}
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
            className="w-full"
          />
        </Field>
        {expiresOn && <DateKindSelect value={dateKind} onChange={setDateKind} />}
        <Field label={t('stock.note')}>
          <Input aria-label={t('stock.note')} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className="w-full" />
        </Field>
        {item.openedOn && (
          <Field
            label={t('stock.openedOnLabel')}
            hint={item.printedExpiresOn ? t('stock.printedHint', { date: formatDate(item.printedExpiresOn) }) : undefined}
          >
            <Input
              type="date"
              aria-label={t('stock.openedOnLabel')}
              max={new Date().toISOString().slice(0, 10)}
              value={openedOn}
              onChange={(e) => setOpenedOn(e.target.value)}
              className="w-full"
            />
          </Field>
        )}
        {item.packCount !== null && (
          <Field label={t('stock.packs')}>
            <Input
              inputMode="numeric"
              aria-label={t('stock.packs')}
              value={packs}
              onChange={(e) => setPacks(e.target.value)}
              className="w-full"
            />
          </Field>
        )}
        <Button type="submit" variant="primary" disabled={pending} className="h-12 w-full text-base sm:h-12">
          {t('common.save')}
        </Button>
      </form>
      {onOpenProduct && (
        <div className="mt-4 border-t border-line pt-4">
          <Button variant="ghost" className="w-full justify-between" onClick={onOpenProduct}>
            <span>{t('stock.productSheet', { name: item.name })}</span>
            <span aria-hidden="true">→</span>
          </Button>
        </div>
      )}
    </Sheet>
  );
}

/** Deducts a quantity of a product from stock in FEFO order (opened packs and soonest expiry first). */
function ConsumeSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('');
  const { data: products = [] } = useProducts();
  const known = products.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  const qty = parseQty(quantity);
  const valid = name.trim().length > 0 && qty !== undefined && !Number.isNaN(qty) && qty > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const res = (await run(() =>
      api.post<{ shortfall?: number; unit?: string }>('/stock/consume', {
        name: name.trim(),
        quantity: qty,
        unit: unit.trim() || known?.defaultUnit || 'piece',
      }),
    )) as { shortfall?: number; unit?: string };
    confirmation(
      res?.shortfall && res.shortfall > 0
        ? t('stock.consume.shortfall', { n: res.shortfall, unit: res.unit ?? '' })
        : t('stock.consume.done'),
    );
    onClose();
  };

  return (
    <Sheet title={t('stock.consume.title')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted">{t('stock.consume.help')}</p>
        <Field label={t('common.product')}>
          <Input required autoFocus list="product-names" value={name} onChange={(e) => setName(e.target.value)} className="w-full" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('common.quantity')}>
            <Input required inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full" />
          </Field>
          <Field label={t('common.unit')}>
            <Input
              list="unit-names"
              placeholder={known?.defaultUnit ?? ''}
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full"
            />
          </Field>
        </div>
        <Button type="submit" variant="primary" disabled={!valid || pending} className="h-12 w-full text-base sm:h-12">
          {t('stock.consume.submit')}
        </Button>
      </form>
    </Sheet>
  );
}

/** What was thrown away lately, with its estimated value: the cost of not using things in time. */
function WasteCard() {
  const t = useT();
  const currency = useCurrency();
  const now = today();
  const presets = {
    '30': { from: addDays(now, -30), to: now },
    '90': { from: addDays(now, -90), to: now },
    year: { from: `${now.slice(0, 4)}-01-01`, to: now },
  };
  const [preset, setPreset] = useState<keyof typeof presets>('30');
  const { from, to } = presets[preset];
  const { data } = useQuery({
    queryKey: ['waste', from, to],
    queryFn: () => api.get<WasteSummary>(preset === '30' ? '/waste' : `/waste?from=${from}&to=${to}`),
  });
  if (!data) return null;
  return (
    <Card
      title={t('waste.title')}
      actions={
        <div className="flex flex-wrap gap-1">
          {(Object.keys(presets) as (keyof typeof presets)[]).map((key) => (
            <Button key={key} variant={key === preset ? 'active' : 'secondary'} compact onClick={() => setPreset(key)}>
              {t(`waste.range.${key}` as MessageKey)}
            </Button>
          ))}
        </div>
      }
    >
      <p className="mb-2 text-sm text-muted">{t('waste.help')}</p>
      {data.itemsThrownAway === 0 ? (
        <Empty>{t('waste.empty')}</Empty>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-medium">
            {t('waste.total', { n: data.itemsThrownAway, cost: formatMoney(data.totalCostCents, currency) })}
          </p>
          <ul className="flex flex-wrap gap-2 text-sm">
            {data.byProduct.slice(0, 8).map((p) => (
              <li key={p.name + p.unit}>
                <Badge tone="warn">
                  {p.name}: {formatQty(p.quantity, p.unit)}
                </Badge>
              </li>
            ))}
          </ul>
          {data.byReason && data.byReason.length > 0 && (
            <div>
              <h3 className="mb-1 text-xs font-semibold tracking-wider text-muted uppercase">{t('waste.byReason')}</h3>
              <ul className="flex flex-wrap gap-2 text-xs">
                {data.byReason.map((r) => (
                  <li key={r.reason}>
                    <Badge>
                      {t(`stock.discardReason.${r.reason}` as MessageKey)} ({r.count} · {formatMoney(r.costCents, currency)})
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {data.byMonth && data.byMonth.length > 1 && (
            <div>
              <h3 className="mb-1 text-xs font-semibold tracking-wider text-muted uppercase">{t('waste.byMonth')}</h3>
              <ul className="space-y-1 text-xs">
                {data.byMonth.map((m) => (
                  <li key={m.month} className="flex justify-between gap-2">
                    <span>{formatMonth(m.month)}</span>
                    <span className="tabular-nums">
                      {m.count} · {formatMoney(m.costCents, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
