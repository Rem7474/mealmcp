import { ArrowsClockwise, Basket, Package, Plus, ShoppingCart, X } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, useAction } from '../api';
import { addDays, currencySymbol, formatDay, formatMoney, formatQty, LOCATIONS, MEALS, today } from '../format';
import { type MessageKey, useI18n, useT } from '../i18n';
import type { BudgetStatus, HouseholdSettings, Location, ShoppingItem, WasteRisk } from '../types';
import { Badge, Button, Card, Empty, Input, Select } from '../ui';
import { deferDelete, usePendingKey } from '../undo';
import { PurchaseFromText } from './PurchaseFromText';
import { AISLES, LocationSelect, ProductDatalist, parseQty, UnitPrice, useCurrency, usePriceOverview } from './shared';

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
  const groupBy: GroupBy = settings?.shoppingGroupBy ?? 'none';
  const { run, pending } = useAction();
  const [form, setForm] = useState({ name: '', quantity: '', unit: '', nonFood: false });
  const [filter, setFilter] = useState<'all' | 'food' | 'nonFood'>('all');
  const [range, setRange] = useState({ from: today(), to: addDays(today(), 6), includeLowStock: true });
  const [editingQty, setEditingQty] = useState<number | null>(null);
  const [typing, setTyping] = useState(false);
  const [complete, setComplete] = useState<{ location: Location | ''; store: string; total: string }>({
    location: '',
    store: '',
    total: '',
  });

  const nonFoodCount = items.filter((i) => i.isFood === false).length;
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
    setForm((f) => ({ ...f, name: '', quantity: '', unit: '' }));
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
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18.5rem]">
      <ProductDatalist />
      {typing && <PurchaseFromText onClose={() => setTyping(false)} />}
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="mr-auto">
            <h2 className="text-xl">{t('shopping.list.title')}</h2>
            <p className="text-sm text-muted">{t('shopping.list.toBuy', { n: open.length })}</p>
          </div>
          <Button onClick={() => setTyping(true)}>
            <ShoppingCart size={16} />
            {t('purchase.button')}
          </Button>
          <Button disabled={pending} onClick={() => run(() => api.post('/shopping/generate', range))}>
            <ArrowsClockwise size={16} />
            {t('shopping.generate.button')}
          </Button>
        </div>

        <div className="space-y-2.5 rounded-2xl bg-surface p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted">{t('shopping.generate.from')}</span>
            <Input
              type="date"
              aria-label={t('shopping.generate.fromAria')}
              value={range.from}
              onChange={(e) => setRange({ ...range, from: e.target.value })}
              className="h-9"
            />
            <span className="text-sm text-muted">{t('shopping.generate.to')}</span>
            <Input
              type="date"
              aria-label={t('shopping.generate.toAria')}
              value={range.to}
              onChange={(e) => setRange({ ...range, to: e.target.value })}
              className="h-9"
            />
            <label className="ml-1 flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={range.includeLowStock}
                onChange={(e) => setRange({ ...range, includeLowStock: e.target.checked })}
              />
              {t('shopping.generate.includeLowStock')}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label={t('shopping.group')}>
            <span className="text-muted">{t('shopping.group')}</span>
            {(['none', 'aisle', 'meal'] as const).map((mode) => (
              <Button
                key={mode}
                variant={groupBy === mode ? 'active' : 'secondary'}
                compact
                aria-pressed={groupBy === mode}
                onClick={() => run(() => api.put('/settings', { shoppingGroupBy: mode }))}
              >
                {t(`shopping.group.${mode}`)}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <form onSubmit={add} className="flex flex-wrap gap-2">
            <Input
              required
              list="product-names"
              placeholder={t('shopping.list.item')}
              aria-label={t('shopping.list.item')}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="h-11 flex-1 basis-40 sm:h-9"
            />
            <Input
              inputMode="decimal"
              placeholder={t('common.qty')}
              aria-label={t('common.quantity')}
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              className="h-11 w-16 sm:h-9 sm:w-20"
            />
            <Input
              list="unit-names"
              placeholder={t('common.unit')}
              aria-label={t('common.unit')}
              value={form.unit}
              onChange={(e) => setForm({ ...form, unit: e.target.value })}
              className="w-16 sm:w-24"
            />
            <Button
              type="button"
              variant={form.nonFood ? 'active' : 'secondary'}
              aria-pressed={form.nonFood}
              title={t('shopping.nonFood.toggleHint')}
              onClick={() => setForm((f) => ({ ...f, nonFood: !f.nonFood }))}
              className="h-11 text-xs sm:h-9"
            >
              {t('shopping.nonFood.toggle')}
            </Button>
            {/* Adding is the everyday action: the form stays open, and on phones its button is just the icon. */}
            <Button type="submit" variant="primary" disabled={pending} aria-label={t('common.add')} className="max-sm:w-11 max-sm:px-0">
              <Plus size={16} />
              <span className="max-sm:hidden">{t('common.add')}</span>
            </Button>
          </form>
          {nonFoodCount > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-sm" role="group" aria-label={t('shopping.filter')}>
              {(['all', 'food', 'nonFood'] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  variant={filter === mode ? 'active' : 'secondary'}
                  compact
                  aria-pressed={filter === mode}
                  onClick={() => setFilter(mode)}
                >
                  {t(`shopping.filter.${mode}`)}
                </Button>
              ))}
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
                      <li key={item.id} className="relative flex items-center gap-x-2 px-2 py-1 hover:bg-ink/5 sm:gap-x-3">
                        <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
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
                            <span className="flex items-center gap-2">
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
                                  className="cursor-pointer text-sm whitespace-nowrap text-muted tabular-nums hover:text-ink hover:underline"
                                >
                                  {formatQty(item.quantity, item.unit)}
                                </button>
                              )}
                              <UnitPrice price={item.pricePer?.main} className="text-xs whitespace-nowrap text-muted tabular-nums" />
                              {!item.checked && prices.get(item.productId)?.high && (
                                <span title={t('price.high.hint')}>
                                  <Badge tone="warn">{t('price.high')}</Badge>
                                </span>
                              )}
                              {item.needed !== null && (
                                <span className="text-xs whitespace-nowrap text-muted" title={t('shopping.surplus.hint')}>
                                  {t('shopping.packs', {
                                    need: formatQty(item.needed, item.unit),
                                    packs: item.packs ?? 1,
                                    surplus: formatQty(item.surplus, item.unit),
                                  })}
                                </span>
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
                        {item.source === 'plan' && groupBy !== 'meal' && (
                          <span className="hidden sm:inline">
                            <Badge tone="accent">{t('shopping.list.fromPlan')}</Badge>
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
                          className="h-8 w-[5.75rem] shrink-0 border-transparent bg-transparent px-1 text-right text-sm text-muted tabular-nums placeholder:text-muted/60 hover:border-control focus:border-accent focus:bg-surface focus:text-ink sm:w-24 sm:px-2"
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
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Basket size={20} className="text-accent" />
              <span>
                {trackedBasketCount > 0
                  ? t('shopping.complete.text', { n: basket.length })
                  : t('shopping.complete.nonFoodOnly', { n: basket.length })}
              </span>
              {trackedBasketCount > 0 && (
                <Select
                  aria-label={t('location.label')}
                  value={complete.location}
                  onChange={(e) => setComplete({ ...complete, location: e.target.value as Location | '' })}
                >
                  <option value="">{t('shopping.complete.eachPlace')}</option>
                  {LOCATIONS.map((value) => (
                    <option key={value} value={value}>
                      {t(`location.${value}`)}
                    </option>
                  ))}
                </Select>
              )}
              <Input
                placeholder={t('shopping.complete.store')}
                aria-label={t('shopping.complete.store')}
                value={complete.store}
                onChange={(e) => setComplete({ ...complete, store: e.target.value })}
                className="w-40"
              />
              <span className="flex-1" />
              <Input
                inputMode="decimal"
                placeholder={t('shopping.complete.total')}
                aria-label={t('shopping.complete.total')}
                value={complete.total}
                onChange={(e) => setComplete({ ...complete, total: e.target.value })}
                className="w-44"
              />
              <Button variant="primary" disabled={pending} onClick={finish}>
                <Package size={16} />
                {t('shopping.complete.button')}
              </Button>
            </div>
          </Card>
        )}
      </div>

      {/* Phones: sticky above the tab bar while scrolling long lists, and resting cleanly below short ones. */}
      <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-10 flex items-center justify-between gap-3 rounded-2xl bg-surface-high px-4 py-3 shadow-lg lg:hidden">
        <div>
          <div className="text-xs font-semibold tracking-wider text-muted uppercase">{t('shopping.rail.toBuy')}</div>
          <div className="font-semibold tracking-tight text-2xl leading-none tabular-nums">≈ {formatMoney(totalCost, currency)}</div>
        </div>
        <div className="text-right text-sm text-muted tabular-nums">
          {items.length > 0 && (
            <div className={basket.length > 0 ? 'text-herb' : ''}>
              {basket.length}/{items.length}
              {inBasket > 0 ? ` · ${formatMoney(inBasket, currency)}` : ''}
            </div>
          )}
          {budget?.budgetCents ? <div>≈ {formatMoney(budget.budgetCents - budget.spentCents - totalCost, currency)}</div> : null}
        </div>
      </div>
      <aside className="space-y-3 max-lg:hidden lg:pt-2">
        {risks.length > 0 && (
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
        )}
        <Card>
          <h3 className="text-xs font-semibold tracking-wider text-muted uppercase">{t('shopping.rail.toBuy')}</h3>
          <div className="font-semibold tracking-tight mt-2 text-4xl tracking-tight tabular-nums">≈ {formatMoney(totalCost, currency)}</div>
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
          {budget?.budgetCents ? (
            <div className="relative mt-3 flex h-1.5 overflow-hidden rounded-full bg-line">
              <div className="bg-accent" style={{ width: `${Math.min(100, (budget.spentCents / budget.budgetCents) * 100)}%` }} />
              <div className="bg-accent-700" style={{ width: `${Math.min(100, ((toBuy + inBasket) / budget.budgetCents) * 100)}%` }} />
            </div>
          ) : null}
        </Card>
      </aside>
    </div>
  );
}
