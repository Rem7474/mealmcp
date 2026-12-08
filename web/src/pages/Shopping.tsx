import {
  ArrowsClockwise,
  Barcode,
  Basket,
  ForkKnife,
  ListBullets,
  Package,
  Plus,
  ShoppingCart,
  Storefront,
  X,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, useAction } from '../api';
import { addDays, currencySymbol, formatDay, formatMoney, formatQty, LOCATIONS, MEALS, today } from '../format';
import { locale, type MessageKey, useI18n, useT } from '../i18n';
import type { BudgetStatus, CatalogLookup, GeneratedShopping, HouseholdSettings, Location, ShoppingItem, WasteRisk } from '../types';
import { Badge, Button, Card, Empty, Field, Input, Select, Sheet, useWide } from '../ui';
import { confirmation, deferDelete, usePendingKey } from '../undo';
import { ProductSheet } from './ProductSheet';
import { PurchaseFromText } from './PurchaseFromText';
import { BarcodeField, canScan, cleanCode, isCode } from './Scan';
import {
  AISLES,
  LocationSelect,
  ProductDatalist,
  parseQty,
  productListFor,
  UnitPrice,
  useCurrency,
  usePriceOverview,
  useProducts,
} from './shared';

type GroupBy = NonNullable<HouseholdSettings['shoppingGroupBy']>;
type Group = { key: string; title: string | null; items: ShoppingItem[] };

const sum = (items: ShoppingItem[]) => items.reduce((total, i) => total + (i.priceCents ?? i.estimatedCents ?? 0), 0);

/** One priced list: tick while shopping, enter what each line cost, then put the basket away in one go. */
export function Shopping() {
  const t = useT();
  const { lang } = useI18n();
  const mealOrder = (m: ShoppingItem['meals'][number]) => `${m.date}-${MEALS.indexOf(m.mealType)}`;
  /** Splits the list into sections: by store aisle, or by the first planned meal that needs each item. */
  const group = (list: ShoppingItem[], by: GroupBy): Group[] => {
    if (by === 'none') return [{ key: 'all', title: null, items: list }];
    const buckets = new Map<string, Group>();
    const put = (key: string, title: string, item: ShoppingItem) =>
      (buckets.get(key) ?? buckets.set(key, { key, title, items: [] }).get(key)!).items.push(item);
    for (const item of list) {
      if (by === 'aisle') {
        const c = item.category;
        put(c ?? '~', c ? (AISLES.includes(c) ? t(`aisle.${c}` as MessageKey) : c) : t('aisle.none'), item);
      } else {
        const m = item.meals[0];
        if (m) put(`a-${mealOrder(m)}-${m.id}`, `${formatDay(m.date)} · ${t(`meal.${m.mealType}`)} · ${m.title}`, item);
        else put('~', item.source === 'plan' ? t('shopping.group.noMeal') : t('shopping.group.other'), item);
      }
    }
    const rank = (g: Group) => (by === 'aisle' ? (AISLES.indexOf(g.key) >= 0 ? AISLES.indexOf(g.key) : g.key === '~' ? 99 : 50) : 0);
    return [...buckets.values()].sort((a, b) => rank(a) - rank(b) || (a.key === '~' ? 1 : b.key === '~' ? -1 : a.key.localeCompare(b.key)));
  };
  const currency = useCurrency();
  const prices = usePriceOverview();
  const { data: all = [] } = useQuery({ queryKey: ['shopping'], queryFn: () => api.get<ShoppingItem[]>('/shopping') });
  // Items deleted a moment ago stay out of sight while the deletion can still be undone.
  const [removed, setRemoved] = useState<number[]>([]);
  const pendingKey = usePendingKey();
  const items = all.filter((i) => !removed.includes(i.id) && pendingKey !== `shopping:${i.id}`);
  const { data: budget } = useQuery({ queryKey: ['budget', 'status'], queryFn: () => api.get<BudgetStatus>('/budget/status') });
  const { data: risks = [] } = useQuery({
    queryKey: ['shopping', 'waste-risks'],
    queryFn: () => api.get<WasteRisk[]>('/shopping/waste-risks'),
  });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<HouseholdSettings>('/settings') });
  const wide = useWide();
  const groupBy: GroupBy = settings?.shoppingGroupBy ?? 'none';
  const { run, pending } = useAction();
  const [form, setForm] = useState({ name: '', quantity: '', unit: '', nonFood: false });
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'food' | 'nonFood'>('all');
  const [editingQty, setEditingQty] = useState<number | null>(null);
  // The product whose estimated pack size is being replaced by the real one, in its sheet.
  const [sizing, setSizing] = useState<ShoppingItem | null>(null);
  const { data: products = [] } = useProducts();
  const sized = products.find((p) => p.id === sizing?.productId);
  const [typing, setTyping] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [complete, setComplete] = useState<{ location: Location | ''; store: string; total: string }>({
    location: '',
    store: '',
    total: '',
  });

  const nonFoodCount = items.filter((i) => i.isFood === false).length;
  const foodCount = items.length - nonFoodCount;
  const showDetails = detailsOpen || form.name.length > 0 || form.quantity.length > 0 || form.unit.length > 0 || form.nonFood;
  const visibleItems =
    filter === 'food' ? items.filter((i) => i.isFood !== false) : filter === 'nonFood' ? items.filter((i) => i.isFood === false) : items;
  const basket = items.filter((i) => i.checked);
  const trackedBasketCount = basket.filter((i) => i.trackStock !== false).length;
  const open = items.filter((i) => !i.checked);
  const unpriced = open.filter((i) => i.priceCents === null && i.estimatedCents === null).length;
  const toBuy = sum(open);
  const inBasket = sum(basket);
  const totalCost = toBuy + inBasket;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    await run(() =>
      api.post('/shopping', {
        name: form.name,
        quantity: parseQty(form.quantity) ?? null,
        unit: form.unit || undefined,
        ...(form.nonFood ? { nonFood: true } : {}),
      }),
    );
    setForm({ name: '', quantity: '', unit: '', nonFood: false });
    setDetailsOpen(false);
  };

  const savePrice = (item: ShoppingItem, value: string) => {
    const price = value.trim() === '' ? null : parseQty(value);
    if (price !== null && (price === undefined || Number.isNaN(price))) return;
    const current = item.priceCents === null ? null : item.priceCents / 100;
    if (price === current) return;
    void run(() => api.patch(`/shopping/${item.id}`, { price }));
  };

  const finish = () =>
    run(() =>
      api.post('/shopping/complete', {
        location: complete.location || undefined,
        store: complete.store.trim() || undefined,
        total: parseQty(complete.total),
      }),
    ).then(() => setComplete({ ...complete, store: '', total: '' }));

  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_18.5rem] lg:gap-6">
        <ProductDatalist />
        {sized && sizing?.packSize && (
          <ProductSheet
            key={sized.id}
            product={sized}
            estimate={{ size: sizing.packSize, unit: sizing.unit }}
            onClose={() => setSizing(null)}
          />
        )}
        <div className="min-w-0 space-y-2 sm:space-y-4">
          <div className="flex flex-wrap items-center gap-1.5 sm:items-end sm:gap-2">
            <div className="mr-auto hidden sm:block">
              <h2 className="text-xl">{t('shopping.list.title')}</h2>
              <p className="text-sm text-muted">{t('shopping.list.toBuy', { n: open.length })}</p>
            </div>
            {wide && (
              <Button compact onClick={() => setScanning(true)}>
                <Barcode size={16} aria-hidden="true" />
                {t('shopping.scan.button')}
              </Button>
            )}
            <Button compact onClick={() => setTyping(true)} className="h-9 flex-1 px-2.5 text-xs sm:flex-none sm:px-3.5 sm:text-sm">
              <ShoppingCart size={15} aria-hidden="true" />
              {t('purchase.button')}
            </Button>
            <Button
              compact
              disabled={pending}
              onClick={() => setGenerating(true)}
              className="h-9 flex-1 px-2.5 text-xs sm:flex-none sm:px-3.5 sm:text-sm"
            >
              <ArrowsClockwise size={15} aria-hidden="true" />
              {t('shopping.generate.button')}
            </Button>
          </div>

          {/* Phones & tablets: compact in-flow summary with clear labels instead of a sticky bar stacked over the tab bar. */}
          {!wide && (items.length > 0 || budget?.budgetCents) && (
            <section aria-label={t('shopping.rail.toBuy')} className="rounded-2xl bg-surface px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[11px] font-semibold tracking-wider text-muted uppercase">{t('shopping.rail.toBuy')}</span>
                  <span className="text-base leading-none font-semibold tracking-tight tabular-nums">
                    ≈ {formatMoney(totalCost, currency)}
                  </span>
                </div>
                {items.length > 0 && (
                  <span className={`text-xs font-semibold tabular-nums ${basket.length > 0 ? 'text-herb' : 'text-muted'}`}>
                    {basket.length}/{items.length}
                    {inBasket > 0 ? ` · ${formatMoney(inBasket, currency)}` : ''}
                  </span>
                )}
              </div>
              {unpriced > 0 && <p className="mt-0.5 text-[11px] leading-tight text-muted">{t('shopping.unpriced', { n: unpriced })}</p>}
              {budget?.budgetCents ? (
                <>
                  <div className="mt-1 flex items-center justify-between text-xs text-muted tabular-nums">
                    <span>{t('shopping.rail.after')}</span>
                    <span className="font-medium text-ink">
                      ≈ {formatMoney(budget.budgetCents - budget.spentCents - totalCost, currency)}
                    </span>
                  </div>
                  <BudgetBar budget={budget} listTotal={totalCost} className="mt-1.5" />
                </>
              ) : null}
            </section>
          )}

          {!wide && risks.length > 0 && <WasteRisksCard risks={risks} />}

          <form
            onSubmit={add}
            onFocus={() => setDetailsOpen(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget) && !form.name && !form.quantity && !form.unit && !form.nonFood) {
                setDetailsOpen(false);
              }
            }}
            className="space-y-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2 sm:space-y-0"
          >
            <div className="flex gap-1.5 sm:contents">
              <Input
                required
                list={productListFor(form.name)}
                placeholder={t('shopping.list.item')}
                aria-label={t('shopping.list.item')}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="h-10 min-w-0 flex-1 sm:basis-40"
              />
              {/* Adding is the everyday action: on phones its button sits right beside the item field. */}
              <Button
                type="submit"
                variant="primary"
                disabled={pending}
                aria-label={t('common.add')}
                className="max-sm:h-10 max-sm:w-10 max-sm:px-0 sm:order-last"
              >
                <Plus size={18} aria-hidden="true" />
                <span className="max-sm:hidden">{t('common.add')}</span>
              </Button>
            </div>
            <div className={showDetails ? 'space-y-1.5 sm:contents' : 'hidden sm:contents'}>
              <div className="flex flex-wrap items-center gap-2 sm:contents">
                <Input
                  inputMode="decimal"
                  placeholder={t('common.qty')}
                  aria-label={t('common.quantity')}
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  className="w-20 px-3 sm:w-20"
                />
                <Input
                  list="unit-names"
                  placeholder={t('common.unit')}
                  aria-label={t('common.unit')}
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-24 px-3 sm:w-24"
                />
                <label
                  title={t('shopping.nonFood.toggleHint')}
                  className={`flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors sm:min-h-10 sm:flex-none ${
                    form.nonFood ? 'bg-accent/20 text-accent-soft' : 'bg-surface-high text-ink hover:bg-line/70'
                  }`}
                >
                  <input type="checkbox" checked={form.nonFood} onChange={(e) => setForm((f) => ({ ...f, nonFood: e.target.checked }))} />
                  <span>{t('shopping.nonFood.toggle')}</span>
                </label>
              </div>
              {form.nonFood && <p className="w-full text-xs text-muted">{t('shopping.nonFood.toggleHint')}</p>}
            </div>
          </form>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="shrink-0 text-xs font-medium text-muted">{t('shopping.group')}</span>
              <div
                role="group"
                aria-label={t('shopping.group')}
                className="inline-flex flex-1 items-center rounded-xl bg-surface p-0.5 sm:flex-none sm:p-1"
              >
                {(
                  [
                    ['none', ListBullets],
                    ['aisle', Storefront],
                    ['meal', ForkKnife],
                  ] as const
                ).map(([mode, Icon]) => {
                  const active = groupBy === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => run(() => api.put('/settings', { shoppingGroupBy: mode }))}
                      className={`inline-flex min-h-9 flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold transition-colors sm:min-h-8 sm:flex-none sm:gap-1.5 sm:px-3 sm:text-sm ${
                        active ? 'bg-accent/20 text-accent-soft' : 'text-muted hover:text-ink'
                      }`}
                    >
                      <Icon size={14} aria-hidden="true" className="shrink-0" />
                      {t(`shopping.group.${mode}`)}
                    </button>
                  );
                })}
              </div>
            </div>
            {nonFoodCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('shopping.filter')}>
                <span className="shrink-0 text-xs font-medium text-muted">{t('shopping.filter')}</span>
                {(
                  [
                    ['all', items.length],
                    ['food', foodCount],
                    ['nonFood', nonFoodCount],
                  ] as const
                ).map(([mode, count]) => {
                  const active = filter === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(mode)}
                      className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors sm:min-h-8 sm:text-sm ${
                        active ? 'bg-accent/20 text-accent-soft' : 'bg-surface text-muted hover:bg-surface-high hover:text-ink'
                      }`}
                    >
                      {t(`shopping.filter.${mode}`)}
                      <span aria-hidden="true" className="tabular-nums opacity-75">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {visibleItems.length === 0 ? (
            <Empty>{t('shopping.list.empty')}</Empty>
          ) : (
            <div className="space-y-5">
              {group(visibleItems, groupBy).map((g) => (
                <section key={g.key}>
                  {g.title && (
                    <h3 className="mb-1.5 flex items-center gap-2 px-2 text-xs font-semibold tracking-wider text-muted uppercase">
                      {g.title}
                      <span className="tabular-nums">{g.items.length}</span>
                    </h3>
                  )}
                  <ul>
                    {/* Ticked lines sink to the bottom of their section, so what is left to find stays on top. */}
                    {[...g.items]
                      .sort((a, b) => Number(a.checked) - Number(b.checked))
                      .map((item) => (
                        <li key={item.id} className="relative flex items-center gap-x-1.5 px-2 py-1.5 hover:bg-ink/5 sm:gap-x-3 sm:py-1">
                          <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                            <input
                              id={`shop-item-${item.id}`}
                              type="checkbox"
                              aria-label={item.name}
                              className="size-[18px] shrink-0 accent-(--accent)"
                              checked={item.checked}
                              onChange={() => run(() => api.patch(`/shopping/${item.id}`, { checked: !item.checked }))}
                            />
                            <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3">
                              <label
                                htmlFor={`shop-item-${item.id}`}
                                className="strike w-fit cursor-pointer wrap-break-word"
                                data-done={item.checked}
                              >
                                {item.name}
                              </label>
                              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                {editingQty === item.id ? (
                                  <Input
                                    autoFocus
                                    inputMode="decimal"
                                    aria-label={t('shopping.editQuantity', { name: item.name })}
                                    defaultValue={item.quantity === null ? '' : String(item.quantity)}
                                    onBlur={(e) => {
                                      setEditingQty(null);
                                      const q = parseQty(e.currentTarget.value);
                                      if (q !== undefined && !Number.isNaN(q) && q > 0 && q !== item.quantity) {
                                        void run(() => api.patch(`/shopping/${item.id}`, { quantity: q }));
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') e.currentTarget.blur();
                                      if (e.key === 'Escape') setEditingQty(null);
                                    }}
                                    className="h-7 w-16 px-1.5 text-right text-xs"
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setEditingQty(item.id)}
                                    className="-mx-1.5 cursor-pointer rounded-lg px-1.5 py-1 text-sm whitespace-nowrap text-muted tabular-nums hover:text-ink hover:underline"
                                  >
                                    {formatQty(item.quantity, item.unit)}
                                  </button>
                                )}
                                <UnitPrice price={item.pricePer?.main} className="text-xs whitespace-nowrap text-muted tabular-nums" />
                                {item.isFood === false && groupBy !== 'aisle' && (
                                  <span className="sm:hidden">
                                    <Badge>{t('shopping.nonFood.badge')}</Badge>
                                  </span>
                                )}
                                {!item.checked && prices.get(item.productId)?.high && (
                                  <span title={t('price.high.hint')}>
                                    <Badge tone="warn">{t('price.high')}</Badge>
                                  </span>
                                )}
                                {item.restockOnly && (
                                  <span className="sm:hidden">
                                    <Badge>{t('shopping.list.restock')}</Badge>
                                  </span>
                                )}
                                {item.needed !== null && (
                                  <span className="text-xs text-muted" title={t('shopping.surplus.hint')}>
                                    {t('shopping.packs', {
                                      need: formatQty(item.needed, item.unit),
                                      packs: item.packs ?? 1,
                                      surplus: formatQty(item.surplus, item.unit),
                                    })}
                                  </span>
                                )}
                                {item.packEstimated && !item.checked && (
                                  <button
                                    type="button"
                                    onClick={() => setSizing(item)}
                                    aria-label={t('shopping.packEstimated.fix', { name: item.name })}
                                    title={t('shopping.packEstimated.fix', { name: item.name })}
                                    className="cursor-pointer"
                                  >
                                    <Badge>{t('shopping.packEstimated')}</Badge>
                                  </button>
                                )}
                                {item.season === 'out' && !item.checked && (
                                  <span
                                    className="sm:hidden"
                                    title={
                                      item.seasonAlternatives.length
                                        ? t('season.instead', { list: item.seasonAlternatives.map((p) => p[lang]).join(', ') })
                                        : undefined
                                    }
                                  >
                                    <Badge tone="warn">{t('season.out')}</Badge>
                                  </span>
                                )}
                              </span>
                            </div>
                          </div>
                          {groupBy === 'meal' && item.meals.length > 1 && (
                            <span className="hidden text-xs text-muted sm:inline">
                              {t('shopping.alsoFor', {
                                meals: item.meals
                                  .slice(1)
                                  .map((m) => m.title)
                                  .join(', '),
                              })}
                            </span>
                          )}
                          {groupBy === 'aisle' && (
                            <Select
                              aria-label={t('products.aisle')}
                              value={item.category ?? ''}
                              onChange={(e) => {
                                // Read now: React puts the controlled value back before the request is built.
                                const category = e.target.value || null;
                                void run(() => api.patch(`/products/${item.productId}`, { category }));
                              }}
                              className="hidden h-8 w-36 px-2 text-xs sm:block"
                            >
                              <option value="">{t('aisle.none')}</option>
                              {AISLES.map((c) => (
                                <option key={c} value={c}>
                                  {t(`aisle.${c}` as MessageKey)}
                                </option>
                              ))}
                              {item.category && !AISLES.includes(item.category) && <option value={item.category}>{item.category}</option>}
                            </Select>
                          )}
                          {item.isFood === false && groupBy !== 'aisle' && (
                            <span className="hidden sm:inline">
                              <Badge>{t('shopping.nonFood.badge')}</Badge>
                            </span>
                          )}
                          {item.source === 'plan' && !item.restockOnly && groupBy !== 'meal' && (
                            <span className="hidden sm:inline">
                              <Badge tone="accent">{t('shopping.list.fromPlan')}</Badge>
                            </span>
                          )}
                          {item.restockOnly && (
                            <span className="hidden sm:inline">
                              <Badge>{t('shopping.list.restock')}</Badge>
                            </span>
                          )}
                          {item.season === 'out' && !item.checked && (
                            <span
                              className="hidden sm:inline"
                              title={
                                item.seasonAlternatives.length
                                  ? t('season.instead', { list: item.seasonAlternatives.map((p) => p[lang]).join(', ') })
                                  : undefined
                              }
                            >
                              <Badge tone="warn">{t('season.out')}</Badge>
                            </span>
                          )}
                          {item.checked && item.trackStock !== false && item.storeIn && (
                            <LocationSelect
                              aria-label={t('shopping.storeIn', { name: item.name })}
                              value={item.storeIn}
                              onChange={(e) => {
                                const location = e.target.value;
                                void run(() => api.patch(`/shopping/${item.id}`, { location }));
                              }}
                              className="hidden h-8 w-32 px-2 text-xs sm:block"
                            />
                          )}
                          <Input
                            key={`${item.priceCents}-${item.estimatedCents}`}
                            defaultValue={item.priceCents !== null ? item.priceCents / 100 : ''}
                            placeholder={
                              item.estimatedCents !== null ? `≈ ${formatMoney(item.estimatedCents, currency)}` : currencySymbol(currency)
                            }
                            inputMode="decimal"
                            aria-label={t('shopping.price', { name: item.name })}
                            onBlur={(e) => savePrice(item, e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                            className="h-10 w-[4.75rem] shrink-0 border-transparent bg-surface/70 px-1.5 text-right text-sm text-muted tabular-nums placeholder:text-muted/60 hover:border-control focus:border-accent focus:bg-surface focus:text-ink sm:h-8 sm:w-24 sm:bg-transparent sm:px-2"
                          />
                          <Button
                            variant="ghost"
                            className="size-11 shrink-0 px-0! sm:size-8"
                            aria-label={t('stock.remove', { name: item.name })}
                            onClick={() => {
                              setRemoved((r) => [...r, item.id]);
                              deferDelete({
                                key: `shopping:${item.id}`,
                                commit: () =>
                                  void run(() => api.del(`/shopping/${item.id}`)).finally(() =>
                                    setRemoved((r) => r.filter((x) => x !== item.id)),
                                  ),
                                undo: () => setRemoved((r) => r.filter((x) => x !== item.id)),
                              });
                            }}
                          >
                            <X size={14} />
                          </Button>
                          <span className="fade-rule absolute inset-x-0 bottom-0 opacity-50" />
                        </li>
                      ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {basket.length > 0 && (
            <Card>
              <div className="grid grid-cols-1 gap-2.5 text-sm sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                <div className="flex items-center gap-2">
                  <Basket size={20} className="shrink-0 text-accent" />
                  <span>
                    {trackedBasketCount > 0
                      ? t('shopping.complete.text', { n: basket.length })
                      : t('shopping.complete.nonFoodOnly', { n: basket.length })}
                  </span>
                </div>
                {trackedBasketCount > 0 && (
                  <Select
                    aria-label={t('location.label')}
                    value={complete.location}
                    onChange={(e) => setComplete({ ...complete, location: e.target.value as Location | '' })}
                    className="w-full sm:w-auto"
                  >
                    <option value="">{t('shopping.complete.eachPlace')}</option>
                    {LOCATIONS.map((value) => (
                      <option key={value} value={value}>
                        {t(`location.${value}`)}
                      </option>
                    ))}
                  </Select>
                )}
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <Input
                    placeholder={t('shopping.complete.store')}
                    aria-label={t('shopping.complete.store')}
                    value={complete.store}
                    onChange={(e) => setComplete({ ...complete, store: e.target.value })}
                    className="w-full sm:w-40"
                  />
                  <span className="hidden flex-1 sm:inline" />
                  <Input
                    inputMode="decimal"
                    placeholder={t('shopping.complete.total')}
                    aria-label={t('shopping.complete.total')}
                    value={complete.total}
                    onChange={(e) => setComplete({ ...complete, total: e.target.value })}
                    className="w-full sm:w-44"
                  />
                </div>
                <Button variant="primary" disabled={pending} onClick={finish} className="w-full sm:w-auto">
                  <Package size={16} />
                  {t('shopping.complete.button')}
                </Button>
              </div>
            </Card>
          )}
        </div>

        {wide && (
          <aside className="space-y-3 lg:pt-2">
            {risks.length > 0 && <WasteRisksCard risks={risks} />}
            <Card>
              <h3 className="text-xs font-semibold tracking-wider text-muted uppercase">{t('shopping.rail.toBuy')}</h3>
              <div className="mt-2 text-4xl font-semibold tracking-tight tabular-nums">≈ {formatMoney(totalCost, currency)}</div>
              {unpriced > 0 && <p className="mt-1 text-xs text-muted">{t('shopping.unpriced', { n: unpriced })}</p>}
              <dl className="mt-4 space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted">{t('shopping.rail.basket')}</dt>
                  <dd className="tabular-nums">
                    {basket.length}/{items.length} · {formatMoney(inBasket, currency)}
                  </dd>
                </div>
                {budget?.budgetCents ? (
                  <div className="flex justify-between">
                    <dt className="text-muted">{t('shopping.rail.after')}</dt>
                    <dd className="tabular-nums">≈ {formatMoney(budget.budgetCents - budget.spentCents - totalCost, currency)}</dd>
                  </div>
                ) : null}
              </dl>
              {budget?.budgetCents ? <BudgetBar budget={budget} listTotal={totalCost} className="mt-3" /> : null}
            </Card>
          </aside>
        )}
        {typing && <PurchaseFromText onClose={() => setTyping(false)} />}
        {scanning && <ShoppingScanSheet items={items} onClose={() => setScanning(false)} />}
        {generating && <GenerateSheet onClose={() => setGenerating(false)} />}
      </div>
      {/* Phones & tablets: rendered outside the animated grid so `position: fixed` anchors to the viewport. */}
      {!wide && (
        <button
          type="button"
          aria-label={t('shopping.scan.title')}
          title={t('shopping.scan.title')}
          onClick={() => setScanning(true)}
          className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 inline-flex h-14 cursor-pointer items-center gap-2 rounded-2xl bg-accent px-4 text-sm font-semibold text-accent-ink shadow-lg transition-transform active:scale-95 sm:bottom-6"
        >
          <Barcode size={20} aria-hidden="true" />
          {t('shopping.scan.button')}
        </button>
      )}
    </>
  );
}

/** Shared waste-risk warning card displayed in-flow on narrow viewports and in the side rail on wide screens. */
function WasteRisksCard({ risks }: { risks: WasteRisk[] }) {
  const t = useT();
  return (
    <Card>
      <h3 className="text-xs font-semibold tracking-wider text-muted uppercase">{t('shopping.waste.title')}</h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {risks.map((r) => (
          <li key={r.stockId}>
            {t('shopping.waste.item', {
              name: r.name,
              qty: formatQty(r.quantity, r.unit),
              expires: formatDay(r.expiresOn),
              use: formatDay(r.nextUseOn),
              meal: r.nextUseMeal,
            })}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Stacked progress bar comparing month-to-date spending and the current shopping list against the monthly budget. */
function BudgetBar({ budget, listTotal, className = '' }: { budget: BudgetStatus; listTotal: number; className?: string }) {
  if (!budget.budgetCents) return null;
  return (
    <div className={`relative flex h-1.5 overflow-hidden rounded-full bg-line ${className}`}>
      <div className="bg-accent" style={{ width: `${Math.min(100, (budget.spentCents / budget.budgetCents) * 100)}%` }} />
      <div className="bg-accent-700" style={{ width: `${Math.min(100, (listTotal / budget.budgetCents) * 100)}%` }} />
    </div>
  );
}

/** Modal sheet for generating the shopping list from the meal plan over a date range. */
function GenerateSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [range, setRange] = useState({ from: today(), to: addDays(today(), 6), includeLowStock: true });
  const [shoppingDate, setShoppingDate] = useState('');
  // What the list cannot solve: shown before closing.
  const [report, setReport] = useState<GeneratedShopping | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const result = (await run(() => api.post('/shopping/generate', { ...range, ...(shoppingDate ? { shoppingDate } : {}) }))) as
      | Partial<GeneratedShopping>
      | undefined;
    const { items = [], notCoverable = [], expiryWarnings = [] } = result ?? {};
    if (notCoverable.length || expiryWarnings.length) setReport({ items, notCoverable, expiryWarnings });
    else onClose();
  };

  if (report)
    return (
      <Sheet title={t('shopping.generate.title')} onClose={onClose}>
        <div className="space-y-3 text-sm">
          {report.notCoverable.length > 0 && (
            <section>
              <h3 className="font-semibold">{t('shopping.generate.notCoverable')}</h3>
              <ul className="list-disc pl-5">
                {report.notCoverable.map((s) => (
                  <li key={`${s.mealId}-${s.productId}-${s.unit}`}>
                    {t('shopping.generate.shortItem', {
                      day: formatDay(s.date),
                      meal: s.meal,
                      name: s.ingredient,
                      qty: formatQty(s.missing, s.unit),
                    })}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {report.expiryWarnings.length > 0 && (
            <section>
              <h3 className="font-semibold">{t('shopping.generate.expiry')}</h3>
              <ul className="list-disc pl-5">
                {report.expiryWarnings.map((w) => (
                  <li key={`${w.stockId}-${w.date}-${w.ingredient}`}>
                    {t('shopping.generate.expiryItem', { name: w.ingredient, expires: formatDay(w.expiresOn), use: formatDay(w.date) })}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Button variant="primary" onClick={onClose} className="h-12 w-full text-base">
            {t('shopping.generate.done')}
          </Button>
        </div>
      </Sheet>
    );

  return (
    <Sheet title={t('shopping.generate.title')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted">{t('shopping.generate.help')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('shopping.generate.fromAria')}>
            <Input
              type="date"
              aria-label={t('shopping.generate.fromAria')}
              value={range.from}
              onChange={(e) => setRange({ ...range, from: e.target.value })}
              className="w-full"
            />
          </Field>
          <Field label={t('shopping.generate.toAria')}>
            <Input
              type="date"
              aria-label={t('shopping.generate.toAria')}
              value={range.to}
              onChange={(e) => setRange({ ...range, to: e.target.value })}
              className="w-full"
            />
          </Field>
        </div>
        <Field label={t('shopping.generate.shoppingDate')}>
          <Input
            type="date"
            aria-label={t('shopping.generate.shoppingDate')}
            value={shoppingDate}
            onChange={(e) => setShoppingDate(e.target.value)}
            className="w-full"
          />
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-high px-3.5 text-sm font-medium">
          {t('shopping.generate.includeLowStock')}
          <input
            type="checkbox"
            className="size-5"
            checked={range.includeLowStock}
            onChange={(e) => setRange({ ...range, includeLowStock: e.target.checked })}
          />
        </label>
        <Button type="submit" variant="primary" disabled={pending} className="h-12 w-full text-base">
          <ArrowsClockwise size={16} />
          {t('shopping.generate.button')}
        </Button>
      </form>
    </Sheet>
  );
}

/**
 * Scan-while-shopping sheet: reads a barcode via camera or keyboard, matches it against the current
 * shopping list to tick it off with its shelf price, or adds an extra item straight into the basket.
 */
function ShoppingScanSheet({ items, onClose }: { items: ShoppingItem[]; onClose: () => void }) {
  const t = useT();
  const currency = useCurrency();
  const { run, pending } = useAction();
  const [code, setCode] = useState('');
  const [camera, setCamera] = useState(() => canScan());
  const [looking, setLooking] = useState(false);
  const [scan, setScan] = useState<{
    code: string;
    note: 'known' | 'found' | 'unknown' | 'offline';
    knownProductId: number | null;
    brand?: string;
    names: string[];
    match: ShoppingItem | null;
  } | null>(null);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('');
  const [price, setPrice] = useState('');

  /** Finds an existing shopping line matching the looked-up product, preferring unchecked lines first. */
  const findMatch = (found: CatalogLookup, candidateNames: string[]): ShoppingItem | null => {
    const ordered = [...items].sort((a, b) => Number(a.checked) - Number(b.checked));
    if (found.known) {
      const byId = ordered.find((i) => i.productId === found.known!.productId);
      if (byId) return byId;
    }
    const lower = new Set(candidateNames.map((n) => n.trim().toLowerCase()));
    return ordered.find((i) => lower.has(i.name.trim().toLowerCase())) ?? null;
  };

  const lookup = async (raw: string) => {
    const next = cleanCode(raw);
    setCode(next);
    if (!isCode(next) || scan?.code === next) return;
    setCamera(false);
    setLooking(true);
    try {
      const found = await api.get<CatalogLookup>(`/catalog/products/${next}?lang=${locale().slice(0, 2)}`);
      const size = found.known ? { size: found.known.packSize, unit: found.known.unit } : found.hit?.packSize;
      const names = [
        ...new Set(
          [found.known?.productName, ...found.suggestions.map((p) => p.name), found.hit?.name, found.hit?.genericName].filter(
            (n): n is string => !!n,
          ),
        ),
      ];
      const match = findMatch(found, names);
      setName(match?.name ?? names[0] ?? '');
      if (match) {
        setQuantity(match.quantity !== null ? String(match.quantity) : size?.size ? String(size.size) : '');
        setUnit(match.unit || size?.unit || '');
        setPrice(match.priceCents !== null ? String(match.priceCents / 100) : '');
      } else {
        setQuantity(size?.size ? String(size.size) : '1');
        setUnit(size?.unit ?? '');
        setPrice('');
      }
      setScan({
        code: next,
        note: found.known ? 'known' : found.hit ? 'found' : 'unknown',
        knownProductId: found.known?.productId ?? null,
        brand: found.hit?.brand ?? undefined,
        names: match || found.known ? [] : names,
        match,
      });
    } catch {
      setName('');
      setQuantity('1');
      setUnit('');
      setPrice('');
      setScan({ code: next, note: 'offline', knownProductId: null, names: [], match: null });
    } finally {
      setLooking(false);
    }
  };

  const resetForNext = () => {
    setCode('');
    setScan(null);
    setName('');
    setQuantity('');
    setUnit('');
    setPrice('');
    setCamera(canScan());
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    const parsedPrice = price.trim() === '' ? null : parseQty(price);
    const validPrice = parsedPrice !== null && parsedPrice !== undefined && !Number.isNaN(parsedPrice) && parsedPrice >= 0;
    const parsedQty = parseQty(quantity);
    const validQty = parsedQty !== undefined && !Number.isNaN(parsedQty) && parsedQty > 0;

    if (scan?.match) {
      const m = scan.match;
      await run(async () => {
        await api.patch(`/shopping/${m.id}`, {
          checked: true,
          ...(validPrice ? { price: parsedPrice } : {}),
          ...(validQty && parsedQty !== m.quantity ? { quantity: parsedQty } : {}),
        });
        if (isCode(code) && !scan.knownProductId) {
          await api.patch(`/products/${m.productId}`, { barcode: code }).catch(() => {});
        }
      });
      confirmation(t('shopping.scan.checkedToast', { name: m.name }));
      resetForNext();
      return;
    }

    if (!name.trim()) return;
    await run(async () => {
      const created = await api.post<ShoppingItem>('/shopping', {
        name: name.trim(),
        quantity: validQty ? parsedQty : null,
        unit: unit.trim() || undefined,
      });
      if (created?.id) {
        await api.patch(`/shopping/${created.id}`, {
          checked: true,
          ...(validPrice ? { price: parsedPrice } : {}),
        });
      }
      if (created?.productId && isCode(code) && !scan?.knownProductId) {
        await api.patch(`/products/${created.productId}`, { barcode: code }).catch(() => {});
      }
    });
    confirmation(t('shopping.scan.addedToast', { name: name.trim() }));
    resetForNext();
  };

  return (
    <Sheet title={t('shopping.scan.title')} onClose={onClose}>
      <div className="space-y-3">
        <BarcodeField
          code={code}
          camera={camera}
          autoFocus={!camera}
          onCodeChange={setCode}
          onLookup={(c) => void lookup(c)}
          onToggleCamera={setCamera}
        />

        {looking && <p className="text-sm text-muted">{t('stock.scan.looking')}</p>}

        {scan && !looking && (
          <form onSubmit={confirm} className="space-y-3">
            <div role="status" className="rounded-xl bg-surface-high px-3.5 py-2.5 text-sm">
              {scan.match ? (
                <p className="font-medium text-herb">
                  {scan.match.checked
                    ? t('shopping.scan.alreadyInBasket', { name: scan.match.name })
                    : t('shopping.scan.matched', { name: scan.match.name })}
                </p>
              ) : (
                <p className="text-muted">
                  {scan.note === 'known' && t('stock.scan.known', { name })}
                  {scan.note === 'found' && t('stock.scan.found', { name })}
                  {scan.note === 'unknown' && t('stock.scan.unknown')}
                  {scan.note === 'offline' && t('stock.scan.offline')}
                  {scan.brand ? ` ${t('stock.scan.brand', { brand: scan.brand })}` : ''}
                </p>
              )}
              {scan.names.length > 1 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">{t('stock.scan.nameAs')}</span>
                  {scan.names.map((n) => (
                    <Button key={n} compact variant={name === n ? 'active' : 'secondary'} onClick={() => setName(n)}>
                      {n}
                    </Button>
                  ))}
                </div>
              )}
            </div>

            {!scan.match && (
              <Field label={t('common.product')}>
                <Input required list={productListFor(name)} value={name} onChange={(e) => setName(e.target.value)} className="w-full" />
              </Field>
            )}

            <div className="grid grid-cols-3 gap-2">
              <Field label={t('common.quantity')}>
                <Input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full" />
              </Field>
              <Field label={t('common.unit')}>
                <Input
                  list="unit-names"
                  disabled={!!scan.match}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full"
                />
              </Field>
              <Field label={`${t('products.price')} (${currencySymbol(currency)})`}>
                <Input
                  autoFocus={!!scan.match}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="w-full"
                />
              </Field>
            </div>

            <Button type="submit" variant="primary" disabled={pending || (!scan.match && !name.trim())} className="h-12 w-full text-base">
              {scan.match ? t('shopping.scan.checkOff') : t('shopping.scan.addToBasket')}
            </Button>
          </form>
        )}
      </div>
    </Sheet>
  );
}
