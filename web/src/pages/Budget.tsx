import { PencilSimple, Plus, X } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, useAction } from '../api';
import {
  addDays,
  CURRENCIES,
  currencyLabel,
  formatDate,
  formatMoney,
  formatMonth,
  formatQty,
  LOCATIONS,
  monthStart,
  today,
} from '../format';
import { type MessageKey, useT } from '../i18n';
import type { BudgetStatus, Expense, ExpenseSummary, Location, SpendingSummary, User } from '../types';
import { Button, Card, ConfirmDialog, Empty, Fab, Field, Input, Select, Sheet } from '../ui';
import { meKey } from './AuthPage';
import { PricesCard } from './PricesCard';
import { AISLES, ProductDatalist, parseQty, productListFor } from './shared';

export function Budget({ user }: { user: User }) {
  return (
    // Phones read it top to bottom (month, where it went, then the records); wide screens keep two columns.
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
      <div className="contents lg:block lg:space-y-4">
        <div className="order-1">
          <MonthCard currency={user.currency} />
        </div>
        <div className="order-3">
          <AddExpense />
        </div>
        <div className="order-4">
          <ExpensesCard currency={user.currency} />
        </div>
      </div>
      <div className="contents lg:block lg:space-y-4">
        <div className="order-2">
          <SummaryCard currency={user.currency} />
        </div>
        <div className="order-5">
          <PricesCard currency={user.currency} />
        </div>
      </div>
    </div>
  );
}

/** Horizontal bars, one per row, sized relative to the largest. */
function Bars({ rows, currency }: { rows: { label: string; cents: number }[]; currency: string }) {
  const max = Math.max(1, ...rows.map((r) => r.cents));
  return (
    <ul className="space-y-1.5 text-sm">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex justify-between gap-2">
            <span className="truncate">{r.label}</span>
            <span className="shrink-0 tabular-nums">{formatMoney(r.cents, currency)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-line" aria-hidden>
            <div className="h-1.5 rounded-full bg-accent" style={{ width: `${Math.max(2, (r.cents / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'danger' }) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className={`text-2xl tracking-tight tabular-nums ${tone === 'danger' ? 'text-danger' : ''}`}>{value}</div>
    </div>
  );
}

function MonthCard({ currency }: { currency: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { run, pending } = useAction();
  const { data: status } = useQuery({ queryKey: ['budget', 'status'], queryFn: () => api.get<BudgetStatus>('/budget/status') });
  const [editing, setEditing] = useState(false);
  if (!status) return null;

  const over = status.budgetCents !== null && status.spentCents > status.budgetCents;
  const pct = status.budgetCents ? Math.min(100, (status.spentCents / status.budgetCents) * 100) : 0;

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const monthly = parseQty(String(data.get('monthly') ?? ''));
    const code = String(data.get('currency') ?? '')
      .trim()
      .toUpperCase();
    void run(() =>
      api.put('/budget', {
        monthly: monthly === undefined || Number.isNaN(monthly) ? null : monthly,
        currency: /^[A-Z]{3}$/.test(code) ? code : undefined,
      }),
    ).then(() => {
      setEditing(false);
      return queryClient.invalidateQueries({ queryKey: meKey });
    });
  };

  return (
    <Card
      title={t('budget.month.title', { month: formatMonth(status.month) })}
      actions={
        <Button compact onClick={() => setEditing(true)}>
          {t('budget.edit')}
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t('budget.spent')} value={formatMoney(status.spentCents, currency)} />
        {status.budgetCents !== null && (
          <Stat
            label={over ? t('budget.overBy') : t('budget.remaining')}
            value={formatMoney(Math.abs(status.remainingCents ?? 0), currency)}
            tone={over ? 'danger' : undefined}
          />
        )}
        <Stat
          label={t('budget.projected')}
          value={formatMoney(status.projectedCents, currency)}
          tone={status.budgetCents !== null && status.projectedCents > status.budgetCents ? 'danger' : undefined}
        />
      </div>
      {status.budgetCents !== null ? (
        <div className="mt-3">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct)}
            aria-label={t('budget.progress', {
              spent: formatMoney(status.spentCents, currency),
              budget: formatMoney(status.budgetCents, currency),
            })}
            className="h-2 rounded-full bg-line"
          >
            <div className={`h-2 rounded-full ${over ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-muted">
            {t('budget.progress', { spent: formatMoney(status.spentCents, currency), budget: formatMoney(status.budgetCents, currency) })}
          </p>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted">{t('budget.noBudget')}</p>
      )}
      {editing && (
        <Sheet title={t('budget.edit')} onClose={() => setEditing(false)}>
          <form onSubmit={save} className="space-y-3">
            <Field label={t('budget.set.label')}>
              <Input
                key={`${status.budgetCents}-${currency}`}
                name="monthly"
                autoFocus
                inputMode="decimal"
                defaultValue={status.budgetCents !== null ? status.budgetCents / 100 : ''}
                placeholder={t('budget.set.label')}
                aria-label={t('budget.set.label')}
                className="w-full"
              />
            </Field>
            <Field label={t('budget.set.currency')}>
              <Select key={currency} name="currency" defaultValue={currency} aria-label={t('budget.set.currency')} className="w-full">
                {(CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES]).map((c) => (
                  <option key={c} value={c}>
                    {currencyLabel(c)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              {status.budgetCents !== null && (
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    void run(() => api.put('/budget', { monthly: null })).then(() => {
                      setEditing(false);
                      return queryClient.invalidateQueries({ queryKey: meKey });
                    })
                  }
                >
                  {t('budget.set.clear')}
                </Button>
              )}
              <Button type="submit" variant="primary" disabled={pending}>
                {t('budget.set.save')}
              </Button>
            </div>
          </form>
        </Sheet>
      )}
    </Card>
  );
}

function SummaryCard({ currency }: { currency: string }) {
  const t = useT();
  const now = today();
  const presets = {
    month: { from: monthStart(now), to: now },
    last30: { from: addDays(now, -29), to: now },
    year: { from: `${now.slice(0, 4)}-01-01`, to: now },
  };
  const [preset, setPreset] = useState<keyof typeof presets>('month');
  const { from, to } = presets[preset];
  const { data } = useQuery({
    queryKey: ['budget', 'summary', from, to],
    queryFn: () => api.get<SpendingSummary>(`/budget/summary?from=${from}&to=${to}`),
  });

  return (
    <Card
      title={t('budget.summary.title')}
      actions={
        <div className="flex flex-wrap gap-1">
          {(Object.keys(presets) as (keyof typeof presets)[]).map((key) => (
            <Button key={key} variant={key === preset ? 'active' : 'secondary'} compact onClick={() => setPreset(key)}>
              {t(`budget.range.${key}`)}
            </Button>
          ))}
        </div>
      }
    >
      {!data ? null : data.expenseCount === 0 ? (
        <Empty>{t('budget.noData')}</Empty>
      ) : (
        <div className="space-y-4">
          <p className="font-semibold">
            {t('budget.summary.total', { total: formatMoney(data.totalCents, currency), n: data.expenseCount })}
          </p>
          {/* One column: this card sits in half the page, too narrow for three side by side. */}
          <div className="space-y-5">
            {data.nonFoodCents > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-muted">{t('budget.foodSplit')}</h3>
                <Bars
                  currency={currency}
                  rows={[
                    ...(data.foodCents > 0 ? [{ label: t('budget.food'), cents: data.foodCents }] : []),
                    { label: t('budget.nonFood'), cents: data.nonFoodCents },
                  ]}
                />
              </section>
            )}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-muted">{t('budget.byCategory')}</h3>
              <Bars
                currency={currency}
                rows={[
                  ...data.byCategory.map((c) => ({
                    label:
                      c.category === null
                        ? t('budget.uncategorised')
                        : AISLES.includes(c.category)
                          ? t(`aisle.${c.category}` as MessageKey)
                          : c.category,
                    cents: c.totalCents,
                  })),
                  ...(data.notItemisedCents > 0 ? [{ label: t('budget.notItemised'), cents: data.notItemisedCents }] : []),
                ]}
              />
            </section>
            <section>
              <h3 className="mb-2 text-sm font-semibold text-muted">{t('budget.byStore')}</h3>
              <Bars currency={currency} rows={data.byStore.map((s) => ({ label: s.store ?? t('budget.noStore'), cents: s.totalCents }))} />
            </section>
            {data.byMonth.length > 1 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-muted">{t('budget.byMonth')}</h3>
                <Bars currency={currency} rows={data.byMonth.map((m) => ({ label: formatMonth(m.month), cents: m.totalCents }))} />
              </section>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

interface ExpenseDraftLine {
  name: string;
  quantity: string;
  unit: string;
  price: string;
}

function ExpenseFormSheet({ expense, onClose }: { expense?: Expense; onClose: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const editing = !!expense;
  const [form, setForm] = useState({
    date: expense?.date ?? today(),
    store: expense?.store ?? '',
    total: expense ? String(expense.totalCents / 100) : '',
    note: expense?.note ?? '',
    addToStock: false,
    location: 'pantry' as Location,
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [lines, setLines] = useState<ExpenseDraftLine[]>(
    expense
      ? expense.items.map((item) => ({
          name: item.name,
          quantity: item.quantity !== null ? String(item.quantity) : '',
          unit: item.unit ?? '',
          price: String(item.priceCents / 100),
        }))
      : [],
  );
  const setLine = (i: number, patch: Partial<ExpenseDraftLine>) =>
    setLines((all) => all.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const parsedItems = lines
    .filter((l) => l.name.trim() && parseQty(l.price) !== undefined && !Number.isNaN(parseQty(l.price)!))
    .map((l) => {
      const q = parseQty(l.quantity);
      return {
        name: l.name.trim(),
        price: parseQty(l.price)!,
        ...(q !== undefined && !Number.isNaN(q) && q > 0 ? { quantity: q } : {}),
        ...(l.unit.trim() ? { unit: l.unit.trim() } : {}),
      };
    });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const total = parseQty(form.total);
    if (editing && expense) {
      await run(() =>
        api.patch(`/expenses/${expense.id}`, {
          date: form.date,
          store: form.store.trim() || null,
          note: form.note.trim() || null,
          ...(total !== undefined && !Number.isNaN(total) ? { total } : {}),
          items: parsedItems,
        }),
      );
    } else {
      await run(() =>
        api.post('/expenses', {
          date: form.date,
          store: form.store.trim() || undefined,
          ...(total !== undefined && !Number.isNaN(total) ? { total } : {}),
          note: form.note.trim() || undefined,
          ...(parsedItems.length > 0 ? { items: parsedItems } : {}),
          ...(form.addToStock ? { addToStock: true, location: form.location } : {}),
        }),
      );
    }
    onClose();
  };

  return (
    <Sheet title={editing ? t('budget.expenses.editTitle') : t('budget.add.title')} onClose={onClose}>
      <ProductDatalist />
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('budget.add.total')}>
          <Input
            required={parsedItems.length === 0}
            autoFocus
            inputMode="decimal"
            aria-label={t('budget.add.total')}
            value={form.total}
            onChange={(e) => set({ total: e.target.value })}
            className="w-full text-xl"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('budget.add.date')}>
            <Input
              type="date"
              required
              aria-label={t('budget.add.date')}
              value={form.date}
              onChange={(e) => set({ date: e.target.value })}
              className="w-full"
            />
          </Field>
          <Field label={t('budget.add.store')}>
            <Input
              aria-label={t('budget.add.store')}
              value={form.store}
              onChange={(e) => set({ store: e.target.value })}
              className="w-full"
            />
          </Field>
        </div>
        <Field label={t('budget.add.note')}>
          <Input aria-label={t('budget.add.note')} value={form.note} onChange={(e) => set({ note: e.target.value })} className="w-full" />
        </Field>
        <fieldset className="space-y-2 border-t border-line pt-3">
          <legend className="text-sm font-medium">{t('budget.add.items')}</legend>
          {lines.map((line, i) => (
            <div key={i} className="grid grid-cols-[1fr_4.5rem_4.5rem_5rem_auto] gap-1.5 max-sm:grid-cols-2">
              <Input
                list={productListFor(line.name)}
                placeholder={t('common.product')}
                aria-label={t('common.product')}
                value={line.name}
                onChange={(e) => setLine(i, { name: e.target.value })}
                className="max-sm:col-span-2"
              />
              <Input
                inputMode="decimal"
                placeholder={t('common.qty')}
                aria-label={t('common.quantity')}
                value={line.quantity}
                onChange={(e) => setLine(i, { quantity: e.target.value })}
              />
              <Input
                list="unit-names"
                placeholder={t('common.unit')}
                aria-label={t('common.unit')}
                value={line.unit}
                onChange={(e) => setLine(i, { unit: e.target.value })}
              />
              <Input
                inputMode="decimal"
                placeholder="0.00"
                aria-label={t('products.price')}
                value={line.price}
                onChange={(e) => setLine(i, { price: e.target.value })}
              />
              <Button
                variant="ghost"
                className="px-2"
                aria-label={t('common.remove')}
                onClick={() => setLines((all) => all.filter((_, idx) => idx !== i))}
              >
                <X size={14} />
              </Button>
            </div>
          ))}
          <Button compact onClick={() => setLines((all) => [...all, { name: '', quantity: '', unit: '', price: '' }])}>
            <Plus size={14} />
            {t('budget.add.addItem')}
          </Button>
        </fieldset>
        {!editing && lines.length > 0 && (
          <div className="space-y-2">
            <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
              <input
                type="checkbox"
                checked={form.addToStock}
                onChange={(e) => set({ addToStock: e.target.checked })}
                className="size-4 accent-(--accent)"
              />
              {t('budget.add.addToStock')}
            </label>
            {form.addToStock && (
              <Field label={t('location.label')}>
                <Select value={form.location} onChange={(e) => set({ location: e.target.value as Location })} className="w-full">
                  {LOCATIONS.map((l) => (
                    <option key={l} value={l}>
                      {t(`location.${l}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
        <Button type="submit" variant="primary" disabled={pending} className="h-12 w-full text-base sm:h-12">
          {editing ? t('common.save') : t('budget.add.submit')}
        </Button>
      </form>
    </Sheet>
  );
}

function AddExpense() {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="primary" className="max-sm:hidden" onClick={() => setOpen(true)}>
        <Plus size={16} />
        {t('budget.add.title')}
      </Button>
      <Fab label={t('budget.add.title')} onClick={() => setOpen(true)} />
      {open && <ExpenseFormSheet onClose={() => setOpen(false)} />}
    </>
  );
}

function ExpensesCard({ currency }: { currency: string }) {
  const t = useT();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const query = params.toString() ? `/expenses?${params.toString()}` : '/expenses';
  const { data = [] } = useQuery({ queryKey: ['budget', 'expenses', from, to], queryFn: () => api.get<ExpenseSummary[]>(query) });
  const [all, setAll] = useState(false);
  const shown = all ? data.slice(0, 50) : data.slice(0, 5);

  return (
    <Card title={t('budget.expenses.title')}>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Input
          type="date"
          aria-label={t('budget.expenses.filterFrom')}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="h-9 w-36"
        />
        <span className="text-muted">–</span>
        <Input
          type="date"
          aria-label={t('budget.expenses.filterTo')}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="h-9 w-36"
        />
        {(from || to) && (
          <Button
            variant="ghost"
            compact
            onClick={() => {
              setFrom('');
              setTo('');
            }}
          >
            {t('budget.expenses.clearFilter')}
          </Button>
        )}
      </div>
      {data.length === 0 ? (
        <Empty>{t('budget.expenses.empty')}</Empty>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {shown.map((expense) => (
            <ExpenseRow key={expense.id} expense={expense} currency={currency} />
          ))}
        </ul>
      )}
      {data.length > 5 && (
        <Button variant="ghost" className="mt-2 w-full" onClick={() => setAll(!all)}>
          {all ? t('budget.expenses.less') : t('budget.expenses.all', { n: Math.min(data.length, 50) })}
        </Button>
      )}
    </Card>
  );
}

function ExpenseRow({ expense, currency }: { expense: ExpenseSummary; currency: string }) {
  const t = useT();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { data: detail } = useQuery({
    queryKey: ['budget', 'expense', expense.id],
    queryFn: () => api.get<Expense>(`/expenses/${expense.id}`),
    enabled: open || editing,
  });

  return (
    <li className="py-2">
      {editing && detail && <ExpenseFormSheet expense={detail} onClose={() => setEditing(false)} />}
      {confirming && (
        <ConfirmDialog
          title={t('budget.expenses.delete')}
          message={t('budget.expenses.confirmDelete')}
          confirmLabel={t('budget.expenses.delete')}
          pending={pending}
          onConfirm={() => {
            setConfirming(false);
            void run(() => api.del(`/expenses/${expense.id}`));
          }}
          onClose={() => setConfirming(false)}
        />
      )}
      <div className="flex items-center gap-2">
        <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          <div className="font-medium">
            {expense.store ?? t('budget.noStore')} <span className="font-normal text-muted">· {formatDate(expense.date)}</span>
          </div>
          <div className="truncate text-muted">
            {[expense.itemCount > 0 ? t('budget.expenses.lines', { n: expense.itemCount }) : null, expense.note]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </button>
        <span className="font-semibold tabular-nums">{formatMoney(expense.totalCents, currency)}</span>
        <Button variant="ghost" compact aria-label={t('budget.expenses.edit')} onClick={() => setEditing(true)}>
          <PencilSimple size={15} />
        </Button>
        <Button variant="ghost" compact aria-label={t('budget.expenses.delete')} onClick={() => setConfirming(true)}>
          ✕
        </Button>
      </div>
      {open && detail && detail.items.length > 0 && (
        <ul className="mt-2 space-y-0.5 pl-3 text-muted">
          {detail.items.map((item) => (
            <li key={item.id} className="flex justify-between gap-2">
              <span>
                {item.name}
                {item.quantity !== null && item.unit ? ` · ${formatQty(item.quantity, item.unit)}` : ''}
              </span>
              <span className="tabular-nums">{formatMoney(item.priceCents, currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
