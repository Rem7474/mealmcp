import { Barcode, MagnifyingGlass, X } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, useAction } from '../api';
import { currencySymbol, formatMoney, formatQty, LOCATIONS, today } from '../format';
import { type MessageKey, useI18n } from '../i18n';
import { ALLERGENS, type CatalogHit, type CatalogLookup, type Product, type ProductOverview } from '../types';
import { Badge, Button, Field, Input, Select, Sheet } from '../ui';
import { ProductEditor, useNutritionEnabled } from './Nutrition';
import { CameraScan, canScan, isCode } from './Scan';
import { AISLES, PriceHistoryView, parseQty, UnitPrice, useCurrency } from './shared';

const PACK_UNITS = ['g', 'ml', 'piece'] as const;

/**
 * Unified product editor: identity, aisle, staple flag, thresholds, shelf life, conversions, drained weight,
 * usual place and pack, allergens, aliases, barcodes, nutrition, and price — replacing the scattered inputs
 * across Account, Stock and Budget. It opens on what the product is doing right now (stock, recipes, waste).
 */
export function ProductSheet({
  product: p,
  estimate,
  onClose,
}: {
  product: Product;
  /** A typical pack size to start from, when the product has none and the shopping list guessed one. */
  estimate?: { size: number; unit: string };
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const currency = useCurrency();
  const { run, pending } = useAction();
  const nutritionOn = useNutritionEnabled();
  const { data: overview } = useQuery({ queryKey: ['product', p.id], queryFn: () => api.get<ProductOverview>(`/products/${p.id}`) });

  const [scanning, setScanning] = useState(false);
  const [looking, setLooking] = useState(false);
  const [catalogHit, setCatalogHit] = useState<CatalogHit | null>(null);
  const [lookupEmpty, setLookupEmpty] = useState(false);

  const [name, setName] = useState(p.name);
  const [category, setCategory] = useState(p.category ?? '');
  const [staple, setStaple] = useState(p.isStaple);
  const [isFood, setIsFood] = useState(p.isFood ?? true);
  const [trackStock, setTrackStock] = useState(p.trackStock ?? p.isFood ?? true);
  const [brand, setBrand] = useState(p.brand ?? '');
  const [barcode, setBarcode] = useState(p.barcode ?? '');
  const [defaultLocation, setDefaultLocation] = useState<string>(p.defaultLocation ?? '');
  const [buyLoose, setBuyLoose] = useState(p.buyLoose ?? false);
  // An estimate passed by the shopping list is only a starting value: saving the sheet makes it the real one.
  const known = p.buyPackSize ?? estimate?.size;
  const [buyPackSize, setBuyPackSize] = useState(known != null ? String(known) : '');
  const [buyPackUnit, setBuyPackUnit] = useState<string>(p.buyPackUnit ?? estimate?.unit ?? 'g');
  const [allergens, setAllergens] = useState<string[] | null>(p.allergens ?? null);
  const [minStock, setMinStock] = useState(p.minStock !== null ? String(p.minStock) : '');
  const [openedDays, setOpenedDays] = useState(p.openedShelfLifeDays !== null ? String(p.openedShelfLifeDays) : '');
  const [frozenDays, setFrozenDays] = useState(p.frozenShelfLifeDays !== null ? String(p.frozenShelfLifeDays) : '');
  const [thawedDays, setThawedDays] = useState(p.thawedShelfLifeDays !== null ? String(p.thawedShelfLifeDays) : '');
  const [gramsPerPiece, setGramsPerPiece] = useState(p.gramsPerPiece !== null ? String(p.gramsPerPiece) : '');
  const [gramsPerMl, setGramsPerMl] = useState(p.gramsPerMl !== null ? String(p.gramsPerMl) : '');
  const [netGrams, setNetGrams] = useState(p.drainedRatio ? '100' : '');
  const [drainedGrams, setDrainedGrams] = useState(p.drainedRatio ? String(Math.round(p.drainedRatio * 1000) / 10) : '');
  const [alias, setAlias] = useState('');
  const [priceForm, setPriceForm] = useState({ price: '', quantity: '1', unit: p.priceUnit ?? p.defaultUnit, store: '', date: today() });
  const [formError, setFormError] = useState<string | null>(null);

  const lookupBarcode = async (code: string) => {
    if (!isCode(code)) return;
    setLooking(true);
    setLookupEmpty(false);
    try {
      const res = await api.get<CatalogLookup>(`/catalog/products/${encodeURIComponent(code)}?lang=${lang}&refresh=true`);
      if (res.hit) {
        setCatalogHit(res.hit);
        if (res.hit.brand && !brand.trim()) setBrand(res.hit.brand);
        if (res.hit.packSize && !buyPackSize.trim() && !buyLoose) {
          // The pack as it is sold: six pots of 125 g are one 750 g format.
          setBuyPackSize(String(res.hit.packSize.size * res.hit.packSize.count));
          setBuyPackUnit(res.hit.packSize.unit);
        }
      } else {
        setCatalogHit(null);
        setLookupEmpty(true);
      }
    } catch {
      setCatalogHit(null);
      setLookupEmpty(true);
    } finally {
      setLooking(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const numOrNull = (v: string) => {
      const n = parseQty(v);
      return n === undefined || Number.isNaN(n) ? null : n;
    };
    const intOrNull = (v: string) => {
      const n = numOrNull(v);
      return n === null ? null : Math.round(n);
    };
    const net = numOrNull(netGrams);
    const drained = numOrNull(drainedGrams);
    const drainedPatch =
      net === null && drained === null
        ? null
        : net !== null && drained !== null && net > 0 && drained > 0 && drained <= net
          ? { netGrams: net, drainedGrams: drained }
          : undefined;
    if (drainedPatch === undefined) {
      setFormError(t('products.drainedInvalid'));
      return;
    }
    setFormError(null);

    // Only what was touched is sent: an untouched pack size or allergen list stays as the server learned it.
    const packSize = numOrNull(buyPackSize);
    // Saying a product is bought loose must not record the estimate that was only filling the field.
    const packChanged =
      !(buyLoose && p.buyPackSize == null) &&
      (packSize !== (p.buyPackSize ?? null) || (packSize !== null && buyPackUnit !== (p.buyPackUnit ?? 'g')));
    const allergensChanged = JSON.stringify(allergens) !== JSON.stringify(p.allergens ?? null);
    const trimmedBarcode = barcode.trim();

    await run(() =>
      api.patch(`/products/${p.id}`, {
        ...(name.trim() && name.trim() !== p.name ? { name: name.trim() } : {}),
        category: category || null,
        staple,
        isFood,
        trackStock,
        brand: brand.trim() || null,
        minStock: numOrNull(minStock),
        openedShelfLifeDays: intOrNull(openedDays),
        frozenShelfLifeDays: intOrNull(frozenDays),
        thawedShelfLifeDays: intOrNull(thawedDays),
        gramsPerPiece: numOrNull(gramsPerPiece),
        gramsPerMl: numOrNull(gramsPerMl),
        ...(drainedPatch !== undefined ? { drained: drainedPatch } : {}),
        ...(trimmedBarcode !== (p.barcode ?? '') ? { barcode: trimmedBarcode || null } : {}),
        ...(defaultLocation !== (p.defaultLocation ?? '') ? { defaultLocation: defaultLocation || null } : {}),
        ...(buyLoose !== (p.buyLoose ?? false) ? { buyLoose } : {}),
        ...(packChanged ? { buyPack: packSize === null ? null : { size: packSize, unit: buyPackUnit } } : {}),
        ...(allergensChanged ? { allergens } : {}),
      }),
    );
    onClose();
  };

  const addAlias = async (e: FormEvent) => {
    e.preventDefault();
    if (!alias.trim()) return;
    await run(() => api.post('/products/alias', { name: p.name, alias: alias.trim() }));
    setAlias('');
  };

  const setPrice = async (e: FormEvent) => {
    e.preventDefault();
    const price = parseQty(priceForm.price);
    const quantity = parseQty(priceForm.quantity) ?? 1;
    if (price === undefined || Number.isNaN(price) || price < 0 || Number.isNaN(quantity) || quantity <= 0) return;
    await run(() =>
      api.post('/products/price', {
        name: p.name,
        price,
        quantity,
        unit: priceForm.unit.trim() || p.defaultUnit,
        ...(priceForm.store.trim() ? { store: priceForm.store.trim() } : {}),
        ...(priceForm.date && priceForm.date !== today() ? { date: priceForm.date } : {}),
      }),
    );
    setPriceForm((f) => ({ ...f, price: '', store: '', date: today() }));
  };

  const toggleAllergen = (a: string) =>
    setAllergens((cur) => {
      const list = cur ?? [];
      return list.includes(a) ? list.filter((x) => x !== a) : [...list, a];
    });

  return (
    <Sheet title={p.name} onClose={onClose}>
      <div className="space-y-5">
        {overview && (
          <section aria-label={t('products.overview')} className="space-y-1.5 rounded-2xl bg-surface-high/60 p-3.5 text-sm">
            <p className="font-medium">
              {overview.stock.plenty
                ? t('products.plenty')
                : overview.stock.total > 0
                  ? t('products.inStock', { qty: formatQty(overview.stock.total, overview.stock.unit) })
                  : t('products.noStock')}
            </p>
            <p className="text-muted">
              {t('products.usedIn')}{' '}
              {overview.usedInRecipes.length === 0
                ? t('products.noRecipes')
                : overview.usedInRecipes.map((r, i) => (
                    <span key={r.id}>
                      {i > 0 && ', '}
                      <a href={`#recipes/${r.id}`} onClick={onClose} className="text-accent-soft underline">
                        {r.name}
                      </a>
                    </span>
                  ))}
            </p>
            {overview.waste.times > 0 && (
              <p className="text-warn">
                {t('products.wasted', { n: overview.waste.times, cost: formatMoney(overview.waste.totalCostCents, currency) })}
              </p>
            )}
          </section>
        )}

        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('products.name')}>
              <Input required value={name} onChange={(e) => setName(e.target.value)} className="w-full" />
            </Field>
            <Field
              label={t('products.aisle')}
              hint={
                !category && p.suggestedCategory
                  ? t('products.suggestedAisle', { aisle: t(`aisle.${p.suggestedCategory}` as MessageKey) })
                  : undefined
              }
            >
              <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full">
                <option value="">{t('aisle.none')}</option>
                {AISLES.map((c) => (
                  <option key={c} value={c}>
                    {t(`aisle.${c}` as MessageKey)}
                  </option>
                ))}
                {category && !(AISLES as readonly string[]).includes(category) && <option value={category}>{category}</option>}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('stock.brand')}>
              <Input value={brand} onChange={(e) => setBrand(e.target.value)} className="w-full" />
            </Field>
            <Field label={`${t('products.minStock')} (${p.defaultUnit})`}>
              <Input inputMode="decimal" value={minStock} onChange={(e) => setMinStock(e.target.value)} className="w-full" />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('products.barcode')}>
              <div className="flex gap-1.5">
                <Input
                  inputMode="numeric"
                  value={barcode}
                  onChange={(e) => {
                    setBarcode(e.target.value.replace(/\D/g, ''));
                    setLookupEmpty(false);
                  }}
                  className="min-w-0 flex-1"
                />
                {canScan() && !scanning && (
                  <Button type="button" compact aria-label={t('stock.scan.start')} onClick={() => setScanning(true)}>
                    <Barcode size={16} />
                  </Button>
                )}
                <Button
                  type="button"
                  compact
                  disabled={looking || !isCode(barcode)}
                  aria-label={t('products.barcodeLookup')}
                  title={t('products.barcodeLookup')}
                  onClick={() => void lookupBarcode(barcode)}
                >
                  <MagnifyingGlass size={16} />
                </Button>
              </div>
            </Field>
            <Field label={t('products.defaultLocation')}>
              <Select value={defaultLocation} onChange={(e) => setDefaultLocation(e.target.value)} className="w-full">
                <option value="">{t('products.defaultLocation.auto')}</option>
                {LOCATIONS.map((l) => (
                  <option key={l} value={l}>
                    {t(`location.${l}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {scanning && (
            <CameraScan
              onCode={(code) => {
                setScanning(false);
                setBarcode(code);
                void lookupBarcode(code);
              }}
              onClose={() => setScanning(false)}
            />
          )}

          {lookupEmpty && <p className="text-xs text-muted">{t('products.barcodeNotFound')}</p>}

          {catalogHit && (
            <div className="space-y-2 rounded-xl bg-ink/5 p-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {catalogHit.name}
                    {catalogHit.brands ? ` · ${catalogHit.brands}` : ''}
                  </p>
                  <p className="text-muted">
                    {[
                      catalogHit.packSize ? formatQty(catalogHit.packSize.size, catalogHit.packSize.unit) : null,
                      catalogHit.per100?.kcal !== undefined ? `${Math.round(catalogHit.per100.kcal)} kcal / 100 g` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <Button type="button" variant="ghost" compact aria-label={t('app.close')} onClick={() => setCatalogHit(null)}>
                  <X size={14} />
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {catalogHit.name !== name && (
                  <Button type="button" compact onClick={() => setName(catalogHit.name)}>
                    {t('products.barcodeUseName', { name: catalogHit.name })}
                  </Button>
                )}
                {catalogHit.genericName && catalogHit.genericName !== name && (
                  <Button type="button" compact onClick={() => setName(catalogHit.genericName!)}>
                    {t('products.barcodeUseName', { name: catalogHit.genericName })}
                  </Button>
                )}
                {catalogHit.brand && catalogHit.brand !== brand && (
                  <Button type="button" compact onClick={() => setBrand(catalogHit.brand!)}>
                    {t('products.barcodeUseBrand', { brand: catalogHit.brand })}
                  </Button>
                )}
                {catalogHit.packSize && (
                  <Button
                    type="button"
                    compact
                    onClick={() => {
                      setBuyLoose(false);
                      setBuyPackSize(String(catalogHit.packSize!.size));
                      setBuyPackUnit(catalogHit.packSize!.unit);
                    }}
                  >
                    {t('products.barcodeUsePack', { pack: formatQty(catalogHit.packSize.size, catalogHit.packSize.unit) })}
                  </Button>
                )}
                {nutritionOn && catalogHit.per100 && (
                  <Button
                    type="button"
                    variant="primary"
                    compact
                    disabled={pending}
                    onClick={() => void run(() => api.put(`/products/${p.id}/nutrition`, { code: catalogHit.code, lang }))}
                  >
                    {t('products.barcodeSaveNutrition')}
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field
              label={t('products.buyPack')}
              hint={
                p.buyPackSource === 'manual'
                  ? t('products.buyPackManual')
                  : p.buyPackSize == null && estimate
                    ? t('products.buyPackEstimate')
                    : undefined
              }
            >
              <Input
                inputMode="decimal"
                disabled={buyLoose}
                value={buyPackSize}
                onChange={(e) => setBuyPackSize(e.target.value)}
                className="w-full"
              />
            </Field>
            <Field label={t('products.buyPackUnit')}>
              <Select disabled={buyLoose} value={buyPackUnit} onChange={(e) => setBuyPackUnit(e.target.value)} className="w-full">
                {PACK_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="space-y-1.5">
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0" title={t('stock.stapleTitle')}>
              <input type="checkbox" className="size-4 accent-(--accent)" checked={staple} onChange={(e) => setStaple(e.target.checked)} />
              {t('products.staple')}
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
              <input
                type="checkbox"
                className="size-4 accent-(--accent)"
                checked={buyLoose}
                onChange={(e) => setBuyLoose(e.target.checked)}
              />
              {t('products.buyLoose')}
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0" title={t('products.nonFoodHint')}>
              <input
                type="checkbox"
                className="size-4 accent-(--accent)"
                checked={!isFood}
                onChange={(e) => {
                  const nextIsFood = !e.target.checked;
                  setIsFood(nextIsFood);
                  setTrackStock(nextIsFood);
                }}
              />
              {t('products.nonFood')}
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0" title={t('products.trackStockHint')}>
              <input
                type="checkbox"
                className="size-4 accent-(--accent)"
                checked={trackStock}
                onChange={(e) => setTrackStock(e.target.checked)}
              />
              {t('products.trackStock')}
            </label>
          </div>

          {isFood && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <Field label={t('stock.shelfLifeLabel')}>
                  <Input inputMode="numeric" value={openedDays} onChange={(e) => setOpenedDays(e.target.value)} className="w-full" />
                </Field>
                <Field label={t('stock.frozenLifeLabel')}>
                  <Input inputMode="numeric" value={frozenDays} onChange={(e) => setFrozenDays(e.target.value)} className="w-full" />
                </Field>
                <Field label={t('stock.thawedLifeLabel')}>
                  <Input inputMode="numeric" value={thawedDays} onChange={(e) => setThawedDays(e.target.value)} className="w-full" />
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label={t('stock.gramsPerPiece')}>
                  <Input inputMode="decimal" value={gramsPerPiece} onChange={(e) => setGramsPerPiece(e.target.value)} className="w-full" />
                </Field>
                <Field label={t('products.gramsPerMl')}>
                  <Input inputMode="decimal" value={gramsPerMl} onChange={(e) => setGramsPerMl(e.target.value)} className="w-full" />
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label={t('stock.drainedNet')}>
                  <Input inputMode="decimal" value={netGrams} onChange={(e) => setNetGrams(e.target.value)} className="w-full" />
                </Field>
                <Field label={t('stock.drainedDrained')}>
                  <Input inputMode="decimal" value={drainedGrams} onChange={(e) => setDrainedGrams(e.target.value)} className="w-full" />
                </Field>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('products.allergens')}</legend>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('products.allergens')}>
                  <Button
                    compact
                    variant={allergens === null ? 'active' : 'secondary'}
                    aria-pressed={allergens === null}
                    onClick={() => setAllergens(null)}
                  >
                    {t('products.allergens.auto')}
                  </Button>
                  {ALLERGENS.map((a) => (
                    <Button
                      key={a}
                      compact
                      variant={allergens?.includes(a) ? 'active' : 'secondary'}
                      aria-pressed={allergens?.includes(a) ?? false}
                      onClick={() => toggleAllergen(a)}
                    >
                      {t(`allergen.${a}` as MessageKey)}
                    </Button>
                  ))}
                </div>
                <p className="text-xs text-muted">{allergens === null ? t('products.allergens.hint') : t('products.allergens.explicit')}</p>
              </fieldset>
            </>
          )}

          {formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}

          <Button type="submit" variant="primary" disabled={pending} className="w-full">
            {t('common.save')}
          </Button>
        </form>

        <section className="space-y-2 border-t border-line pt-4">
          <h3 className="text-sm font-medium">{t('products.aliases')}</h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {p.aliases.map((a) => (
              <span key={a} className="inline-flex items-center gap-1 rounded-md bg-ink/5 py-0.5 pr-1 pl-2 text-xs">
                {a}
                <button
                  type="button"
                  aria-label={t('products.removeAlias', { alias: a })}
                  className="grid size-6 cursor-pointer place-items-center rounded text-muted hover:text-ink"
                  onClick={() => run(() => api.del(`/products/alias?alias=${encodeURIComponent(a)}`))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            <form onSubmit={addAlias} className="flex gap-1.5">
              <Input
                placeholder={t('products.addAlias')}
                aria-label={t('products.addAlias')}
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                className="h-8 w-40 px-2 text-xs"
              />
              <Button type="submit" compact disabled={pending || !alias.trim()}>
                {t('common.add')}
              </Button>
            </form>
          </div>
        </section>

        {p.barcodes.length > 0 && (
          <section className="space-y-1.5 border-t border-line pt-4">
            <h3 className="text-sm font-medium">{t('products.barcodes')}</h3>
            <div className="flex flex-wrap gap-1.5">
              {p.barcodes.map((b) => (
                <Badge key={b.code}>
                  {b.code}
                  {b.brand ? ` · ${b.brand}` : ''}
                  {b.packSize && b.unit ? ` (${b.packSize} ${b.unit})` : ''}
                </Badge>
              ))}
            </div>
          </section>
        )}

        {nutritionOn && isFood && (
          <section className="space-y-2 border-t border-line pt-4">
            <h3 className="text-sm font-medium">{t('products.nutrition')}</h3>
            <ProductEditor product={p} />
          </section>
        )}

        <section className="space-y-2 border-t border-line pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{t('products.price')}</h3>
            <UnitPrice price={p.pricePer?.main} className="text-sm text-muted tabular-nums" />
          </div>
          <form onSubmit={setPrice} className="flex flex-wrap items-end gap-2">
            <Field label={`${t('products.price')} (${currencySymbol(currency)})`}>
              <Input
                inputMode="decimal"
                placeholder="0.00"
                value={priceForm.price}
                onChange={(e) => setPriceForm({ ...priceForm, price: e.target.value })}
                className="w-24"
              />
            </Field>
            <Field label={t('common.qty')}>
              <Input
                inputMode="decimal"
                value={priceForm.quantity}
                onChange={(e) => setPriceForm({ ...priceForm, quantity: e.target.value })}
                className="w-20"
              />
            </Field>
            <Field label={t('common.unit')}>
              <Input
                list="unit-names"
                value={priceForm.unit}
                onChange={(e) => setPriceForm({ ...priceForm, unit: e.target.value })}
                className="w-20"
              />
            </Field>
            <Field label={t('products.price.store')}>
              <Input value={priceForm.store} onChange={(e) => setPriceForm({ ...priceForm, store: e.target.value })} className="w-36" />
            </Field>
            <Field label={t('products.price.date')}>
              <Input
                type="date"
                value={priceForm.date}
                onChange={(e) => setPriceForm({ ...priceForm, date: e.target.value })}
                className="w-40"
              />
            </Field>
            <Button type="submit" disabled={pending || !priceForm.price.trim()}>
              {t('products.setPrice')}
            </Button>
          </form>
          <PriceHistoryView productId={p.id} />
        </section>
      </div>
    </Sheet>
  );
}
