import {
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  Check,
  CheckCircle,
  ChefHat,
  Plus,
  ShoppingCart,
  Users,
  Wallet,
  WarningCircle,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, useAction } from '../api';
import { addDays, formatDate, formatDay, formatMoney, fromIso, MEALS, monthStart, today, weekStart } from '../format';
import { locale, useT } from '../i18n';
import type { BudgetStatus, HouseholdSettings, MealType, PlanCost, PlannedMeal, PlanSlot, RecipeSummary, Suggestions } from '../types';
import { ActionPopover, Button, Card, Empty, Fab, Field, Input, Select, Sheet, Tabs } from '../ui';
import { confirmation, deferDelete, usePendingKey } from '../undo';
import { useCurrency } from './shared';
import { WeekPlanner } from './WeekPlanner';

type Composer = { date: string; mealType: MealType } | null;
type MealInsight = PlanCost['meals'][number];

export function Planning() {
  const t = useT();
  const [start, setStart] = useState(() => weekStart(today()));
  const end = addDays(start, 6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const { data: allMeals = [] } = useQuery({
    queryKey: ['plan', start],
    queryFn: () => api.get<PlannedMeal[]>(`/plan?from=${start}&to=${end}`),
  });
  // Meals removed a moment ago stay out of sight while the deletion can still be undone.
  const [removed, setRemoved] = useState<number[]>([]);
  const pendingKey = usePendingKey();
  const meals = allMeals.filter((m) => !removed.includes(m.id) && pendingKey !== `meal:${m.id}`);
  const currency = useCurrency();
  const { data: recipes } = useQuery({ queryKey: ['recipes', '', ''], queryFn: () => api.get<RecipeSummary[]>('/recipes?search=&tag=') });
  const { data: slots = [] } = useQuery({
    queryKey: ['plan', start, 'slots'],
    queryFn: () => api.get<PlanSlot[]>(`/plan/slots?from=${start}&to=${end}`),
  });
  const { data: cost } = useQuery({
    queryKey: ['plan', start, 'cost'],
    queryFn: () => api.get<PlanCost>(`/budget/plan-cost?from=${start}&to=${end}`),
  });
  const insights = new Map((cost?.meals ?? []).map((m) => [m.id, m]));
  const { run, pending } = useAction();
  const [generated, setGenerated] = useState(false);
  const [view, setView] = useState<'week' | 'nutrition' | 'history'>('week');
  // The add-a-meal form opens from the toolbar, or from the "+" of an empty cell with that cell preselected.
  const [composer, setComposer] = useState<Composer>(null);
  const [planningWeek, setPlanningWeek] = useState(false);

  const toggleComposer = () => setComposer(composer ? null : { date: days.includes(today()) ? today() : start, mealType: 'dinner' });

  const removeMeal = (id: number) => {
    setRemoved((r) => (r.includes(id) ? r : [...r, id]));
    deferDelete({
      key: `meal:${id}`,
      commit: () =>
        void run(() => api.del(`/plan/${id}`))
          .catch(() => {})
          .finally(() => setRemoved((r) => r.filter((x) => x !== id))),
      undo: () => setRemoved((r) => r.filter((x) => x !== id)),
    });
  };

  const generate = async () => {
    await run(() => api.post('/shopping/generate', { from: start, to: end }));
    setGenerated(true);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button className="w-11 px-0! sm:w-9" aria-label={t('plan.prevWeek')} onClick={() => setStart(addDays(start, -7))}>
          <CaretLeft size={16} />
        </Button>
        <Button className="w-11 px-0! sm:w-9" aria-label={t('plan.nextWeek')} onClick={() => setStart(addDays(start, 7))}>
          <CaretRight size={16} />
        </Button>
        {start !== weekStart(today()) && (
          <Button variant="ghost" onClick={() => setStart(weekStart(today()))}>
            {t('plan.thisWeek')}
          </Button>
        )}
        <h2 className="ml-1 min-w-0 flex-1 truncate text-2xl lg:flex-none lg:text-3xl">
          {formatDate(start)} – {formatDate(end)}
        </h2>
        <span className="hidden flex-1 lg:block" />
        {/* Phones: the navigation sits on the first line, the week's cost and the main action on the second. */}
        <span className="order-1 h-0 basis-full lg:hidden" />
        {cost && cost.totalCents > 0 && (
          <div className="order-1 min-w-0 flex-1 lg:order-none lg:mr-2 lg:flex-none lg:text-right">
            <div className="text-xs tracking-wider text-muted uppercase">{t('plan.weekEstimate')}</div>
            <div className="text-base tabular-nums">
              {formatMoney(cost.totalCents, currency)}
              {cost.incompleteMeals > 0 && (
                <span className="hidden text-xs text-muted sm:inline"> · {t('plan.cost.incomplete', { n: cost.incompleteMeals })}</span>
              )}
            </div>
          </div>
        )}
        {generated && <span className="order-1 text-sm text-accent lg:order-none">{t('plan.listUpdated')}</span>}
        <Button onClick={() => setPlanningWeek(true)}>
          <ArrowsClockwise size={16} />
          {t('week.title')}
        </Button>
        <Button className="max-sm:hidden" onClick={toggleComposer}>
          <Plus size={16} />
          {t('plan.add.title')}
        </Button>
        <Button className="order-1 lg:order-none" disabled={pending} onClick={generate}>
          <ShoppingCart size={16} />
          {t('plan.generate')}
        </Button>
      </div>

      {planningWeek && <WeekPlanner start={start} onClose={() => setPlanningWeek(false)} />}

      {composer && <AddMeal key={`${composer.date}-${composer.mealType}`} preset={composer} onClose={() => setComposer(null)} />}

      <Tabs
        label={t('plan.tabs')}
        value={view}
        onChange={setView}
        items={[
          { id: 'week', label: t('plan.tab.week') },
          { id: 'nutrition', label: t('plan.tab.nutrition') },
          { id: 'history', label: t('plan.tab.history') },
        ]}
      />

      {view === 'week' && (
        <>
          <div className="max-lg:hidden">
            <UseItUp />
          </div>

          {/* Phones: a strip of the seven days stays under the header; a tap jumps to that day. A dot marks days with meals. */}
          <nav aria-label={t('plan.thisWeek')} className="sticky top-14 z-[5] -mx-4 flex gap-1.5 bg-bg px-4 py-2 lg:hidden">
            {days.map((day) => {
              const isToday = day === today();
              const planned = meals.some((m) => m.date === day);
              return (
                <button
                  type="button"
                  key={day}
                  onClick={() => document.getElementById(`day-${day}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className={`flex flex-1 cursor-pointer flex-col items-center rounded-lg py-1.5 ${isToday ? 'bg-accent text-accent-ink' : 'bg-surface text-muted'}`}
                >
                  <span className="text-[10px] tracking-wider uppercase">
                    {fromIso(day).toLocaleDateString(locale(), { weekday: 'narrow' })}
                  </span>
                  <span className="font-semibold tracking-tight text-lg leading-tight tabular-nums">{fromIso(day).getDate()}</span>
                  <span className={`mt-0.5 size-1 rounded-full ${planned ? (isToday ? 'bg-accent-ink' : 'bg-accent') : ''}`} />
                </button>
              );
            })}
          </nav>

          <WeekMatrix
            days={days}
            meals={meals}
            slots={slots}
            insights={insights}
            onAdd={(date, mealType) => setComposer({ date, mealType })}
            onRemove={removeMeal}
          />
          <div className="grid gap-3 sm:grid-cols-2 lg:hidden">
            {days.map((day) => {
              const dayMeals = meals.filter((m) => m.date === day);
              const daySlots = slots.filter((slot) => slot.date === day);
              const isToday = day === today();
              return (
                <section
                  key={day}
                  id={`day-${day}`}
                  className={`scroll-mt-32 rounded-2xl p-3.5 ${
                    isToday ? 'bg-accent-deep p-4 ring-2 ring-accent sm:col-span-2' : `bg-surface ${day < today() ? 'opacity-60' : ''}`
                  }`}
                >
                  {dayMeals.length === 0 && daySlots.length === 0 ? (
                    // An empty day takes one line: six of them should not push the week's meals off the screen.
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <h2 className="first-letter:uppercase">{formatDay(day)}</h2>
                      <p className="text-muted">{t('plan.nothing')}</p>
                    </div>
                  ) : (
                    <>
                      <h2 className={`mb-2 first-letter:uppercase ${isToday ? 'text-2xl text-accent-soft' : 'text-base'}`}>
                        {formatDay(day)}
                      </h2>
                      <ul className="space-y-3">
                        {dayMeals.map((meal) => (
                          <li key={meal.id}>
                            <div className="mb-0.5 text-xs tracking-wider text-muted uppercase">{t(`meal.${meal.mealType}`)}</div>
                            <MealCard meal={meal} insight={insights.get(meal.id)} large={isToday} onRemove={removeMeal} />
                          </li>
                        ))}
                        {daySlots.map((slot) => (
                          <li key={slot.mealType}>
                            <button
                              type="button"
                              onClick={() => setComposer({ date: day, mealType: slot.mealType })}
                              className="min-h-11 w-full cursor-pointer rounded-xl border-2 border-dashed border-control px-3 py-1.5 text-left text-sm font-medium text-muted hover:border-accent hover:text-accent"
                            >
                              {t('plan.slot', { meal: t(`meal.${slot.mealType}`) })}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </section>
              );
            })}
          </div>

          <div className="lg:hidden">
            <UseItUp />
          </div>

          {recipes?.length === 0 && meals.length === 0 && (
            <Card title={t('firstSteps.title')}>
              <p className="text-sm text-muted">{t('firstSteps.text')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a
                  href="#recipes"
                  className="inline-flex h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink sm:h-10"
                >
                  {t('firstSteps.recipe')}
                </a>
                <a
                  href="#account/connect"
                  className="inline-flex h-11 items-center rounded-xl bg-surface-high px-4 text-sm font-semibold text-ink hover:bg-line sm:h-10"
                >
                  {t('firstSteps.connect')}
                </a>
              </div>
            </Card>
          )}
          <BudgetStrip />
        </>
      )}
      {view === 'nutrition' && <PlanNutrition from={start} to={end} />}
      {view === 'history' && <PlanHistory />}

      <Fab label={t('plan.add.title')} onClick={toggleComposer} />
    </>
  );
}

/** Where the month stands against its budget, so the week's plan is read in context. */
function BudgetStrip() {
  const t = useT();
  const currency = useCurrency();
  const { data } = useQuery({ queryKey: ['budget', 'status'], queryFn: () => api.get<BudgetStatus>('/budget/status') });
  if (!data?.budgetCents) return null;
  const pct = Math.min(100, (data.spentCents / data.budgetCents) * 100);
  const projectedPct = Math.min(100, (data.projectedCents / data.budgetCents) * 100);
  const over = data.projectedCents > data.budgetCents;

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 rounded-lg bg-surface px-3.5 py-3 text-sm">
      <div className="flex items-center gap-1.5">
        <Wallet size={16} className="text-accent" />
        {t('plan.budget', { month: new Date(monthStart(today())).toLocaleDateString(locale(), { month: 'long' }) })}
      </div>
      <div className="relative h-1.5 rounded-full bg-line">
        <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${pct}%` }} />
        {projectedPct > pct && (
          <div
            className="absolute inset-y-0 rounded-r-full"
            style={{
              left: `${pct}%`,
              width: `${projectedPct - pct}%`,
              background: `repeating-linear-gradient(135deg, color-mix(in srgb, var(--${over ? 'warn' : 'accent'}) 45%, transparent) 0 3px, transparent 3px 7px)`,
            }}
          />
        )}
      </div>
      <div className="tabular-nums">
        {formatMoney(data.spentCents, currency)} <span className="text-muted">/ {formatMoney(data.budgetCents, currency)} · </span>
        <span className={over ? 'text-warn' : 'text-muted'}>
          {t('plan.budget.projected', { amount: formatMoney(data.projectedCents, currency) })}
        </span>
      </div>
    </div>
  );
}

/** Desktop week view: meals as rows, days as columns, today highlighted with the accent line. */
function WeekMatrix({
  days,
  meals,
  slots,
  insights,
  onAdd,
  onRemove,
}: {
  days: string[];
  meals: PlannedMeal[];
  slots: PlanSlot[];
  insights: Map<number, MealInsight>;
  onAdd: (date: string, mealType: MealType) => void;
  onRemove: (id: number) => void;
}) {
  const t = useT();
  const [showAllMeals, setShowAllMeals] = useState(false);
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<HouseholdSettings>('/settings') });
  // Rows follow the household settings (the meals it plans each week), plus any meal already planned.
  // Without settings, lunch and dinner are shown.
  const expected = MEALS.filter((m) => (settings?.plannedMeals?.[m]?.length ?? 0) > 0);
  const defaultRows = MEALS.filter(
    (m) => (expected.length > 0 ? expected.includes(m) : ['lunch', 'dinner'].includes(m)) || meals.some((x) => x.mealType === m),
  );
  const rows = showAllMeals ? MEALS : defaultRows;
  const hidden = MEALS.filter((m) => !defaultRows.includes(m));
  const columns = 'grid grid-cols-[5.5rem_repeat(7,minmax(0,1fr))] gap-1.5';

  return (
    <div className="hidden space-y-1.5 lg:block">
      <div className={columns}>
        <div />
        {days.map((day) => {
          const isToday = day === today();
          return (
            <div key={day} className={`relative rounded-t-lg px-2.5 pt-2 pb-1.5 ${isToday ? 'bg-accent/10' : ''}`}>
              {isToday && <span className="absolute inset-x-2.5 top-0 h-0.5 rounded-full bg-accent" />}
              <div className={`text-xs first-letter:uppercase ${isToday ? 'text-accent-soft' : 'text-muted'}`}>
                {fromIso(day).toLocaleDateString(locale(), { weekday: 'short' })}
              </div>
              <div className="font-semibold tracking-tight text-[28px] leading-tight tabular-nums">{fromIso(day).getDate()}</div>
            </div>
          );
        })}
      </div>
      {rows.map((mealType) => (
        <div key={mealType} className={columns}>
          <div className="pt-3 text-xs text-muted">{t(`meal.${mealType}`)}</div>
          {days.map((day) => {
            const here = meals.filter((m) => m.date === day && m.mealType === mealType);
            const expected = slots.some((x) => x.date === day && x.mealType === mealType);
            return (
              <div key={day} className={`flex min-h-24 flex-col gap-1.5 rounded-lg p-1 ${day === today() ? 'bg-accent/10' : ''}`}>
                {here.map((meal) => (
                  <div key={meal.id} className={`flex-1 rounded-xl bg-surface px-3 py-2.5 ${meal.cooked ? 'opacity-70' : ''}`}>
                    <MealCard meal={meal} insight={insights.get(meal.id)} onRemove={onRemove} />
                  </div>
                ))}
                {here.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onAdd(day, mealType)}
                    aria-label={t('plan.slot', { meal: t(`meal.${mealType}`) })}
                    title={t('plan.slot', { meal: t(`meal.${mealType}`) })}
                    className={`grid flex-1 cursor-pointer place-items-center rounded-xl border-2 border-dashed text-muted hover:border-accent hover:text-accent ${expected ? 'border-muted' : 'border-control'}`}
                  >
                    <Plus size={16} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ))}
      {hidden.length > 0 && (
        <div className={columns}>
          <div />
          <div className="col-span-7 px-1 py-1">
            <button
              type="button"
              aria-expanded={showAllMeals}
              onClick={() => setShowAllMeals((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted hover:bg-surface-high hover:text-ink"
            >
              <CaretRight size={12} className={`transition-transform ${showAllMeals ? 'rotate-90' : ''}`} />
              {hidden.map((m) => t(`meal.${m}`)).join(', ')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One planned meal: name (a link to the recipe), servings, estimated cost, stock status and the two actions. */
function MealCard({
  meal,
  insight,
  large = false,
  onRemove,
}: {
  meal: PlannedMeal;
  insight?: MealInsight;
  large?: boolean;
  onRemove: (id: number) => void;
}) {
  const t = useT();
  const currency = useCurrency();
  const { run, pending } = useAction();
  const [editing, setEditing] = useState(false);
  const missing = insight ? insight.missing.length : 0;
  const missingEquipment = insight?.missingEquipment ?? [];

  const actions = (
    <div className="ml-auto flex shrink-0 items-center gap-0.5 text-muted">
      {!meal.cooked && (
        <button
          type="button"
          className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg hover:bg-ink/10 hover:text-accent-soft disabled:opacity-45 sm:size-8"
          disabled={pending}
          title={t('plan.cookTitle')}
          aria-label={t('plan.cookTitle')}
          onClick={() => run(() => api.post(`/plan/${meal.id}/cook`)).then(() => confirmation(t('plan.cookedToast')))}
        >
          <ChefHat size={18} />
        </button>
      )}
      {/* Removing sits behind a native popover menu so it cannot be hit by the thumb that is reaching for "cook". */}
      <ActionPopover
        label={t('common.more')}
        actions={[
          ...(!meal.cooked ? [{ key: 'edit', label: t('common.edit'), run: () => setEditing(true) }] : []),
          {
            key: 'remove',
            label: t('plan.remove'),
            aria: t('plan.remove'),
            danger: true,
            divider: true,
            run: () => onRemove(meal.id),
          },
        ]}
      />
    </div>
  );

  // A free-text meal ("Leftovers", "Restaurant") has no recipe, cost or stock status, but its title wraps like any other.
  return (
    <div className="flex h-full flex-col gap-1 text-sm">
      <div
        className={`font-semibold tracking-tight leading-tight text-pretty ${large ? 'text-xl' : 'text-[15px]'} ${meal.cooked ? 'text-muted line-through' : ''}`}
      >
        {meal.recipeId ? (
          <a
            href={meal.cooked ? `#recipes/${meal.recipeId}` : `#recipes/${meal.recipeId}/cook?servings=${meal.servings}&mealId=${meal.id}`}
            className="hover:text-accent hover:underline"
          >
            {meal.recipeName}
          </a>
        ) : (
          meal.title
        )}
      </div>
      {meal.cooked ? (
        <div className="flex items-center gap-1 text-xs text-muted">
          <CheckCircle size={13} />
          {t('plan.cooked')}
        </div>
      ) : (
        <>
          {insight && insight.canCook === false && missing > 0 && (
            <div className="flex items-center gap-1 text-xs text-warn" title={insight.missing.join(', ')}>
              <WarningCircle size={13} />
              {t('plan.missing', { n: missing })}
            </div>
          )}
          {insight?.expiring?.length ? (
            <div className="flex items-center gap-1 text-xs text-warn">
              <WarningCircle size={13} />
              {t('plan.expiring', { names: insight.expiring.join(', ') })}
            </div>
          ) : null}
          {insight?.canCook === true && missingEquipment.length === 0 && (
            <div className="flex items-center gap-1 text-xs text-herb">
              <Check size={13} />
              {t('plan.inStock')}
            </div>
          )}
          {missingEquipment.length > 0 && (
            <div className="flex items-center gap-1 text-xs text-warn">
              <WarningCircle size={13} />
              {t('recipes.equipment.missing', { names: missingEquipment.join(', ') })}
            </div>
          )}
        </>
      )}
      {/* A perforated line, like the stub of a ticket. */}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-t border-dashed border-line pt-1.5">
        <div className="flex min-w-0 flex-wrap gap-x-2.5 text-xs text-muted tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Users size={12} />
            {meal.servings}
          </span>
          {insight?.costCents ? <span>{formatMoney(insight.costCents, currency)}</span> : null}
        </div>
        {actions}
      </div>
      {editing && <EditMealSheet meal={meal} onClose={() => setEditing(false)} />}
    </div>
  );
}

function EditMealSheet({ meal, onClose }: { meal: PlannedMeal; onClose: () => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [date, setDate] = useState(meal.date);
  const [mealType, setMealType] = useState<MealType>(meal.mealType);
  const [servings, setServings] = useState(String(meal.servings));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await run(() =>
      api.patch(`/plan/${meal.id}`, {
        date,
        mealType,
        servings: servings ? Number(servings) : undefined,
      }),
    );
    onClose();
  };
  return (
    <Sheet title={meal.recipeName ?? meal.title ?? t('plan.edit.title')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('plan.add.date')}>
          <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className="w-full" />
        </Field>
        <Field label={t('plan.add.meal')}>
          <Select value={mealType} onChange={(e) => setMealType(e.target.value as MealType)} className="w-full">
            {MEALS.map((m) => (
              <option key={m} value={m}>
                {t(`meal.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('plan.add.servingsAria')}>
          <Input
            type="number"
            min={1}
            max={1000}
            required
            value={servings}
            onChange={(e) => setServings(e.target.value)}
            className="w-full"
          />
        </Field>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={pending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

interface PlanNutritionData {
  days: { date: string; perPerson: { kcal: number; protein: number; carbs: number; fat: number } }[];
}

function PlanNutrition({ from, to }: { from: string; to: string }) {
  const t = useT();
  const { data } = useQuery({
    queryKey: ['nutrition', 'plan', from, to],
    queryFn: () => api.get<PlanNutritionData>(`/nutrition/plan?from=${from}&to=${to}`),
    retry: false,
  });
  return (
    <Card title={t('plan.nutrition.title')}>
      {!data?.days?.length ? (
        <Empty>{t('plan.nothing')}</Empty>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {data.days.map((d) => (
            <li key={d.date} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-medium">{formatDay(d.date)}</span>
              <span className="text-muted tabular-nums">
                {t('plan.nutrition.macros', {
                  kcal: Math.round(d.perPerson.kcal),
                  protein: Math.round(d.perPerson.protein),
                  carbs: Math.round(d.perPerson.carbs),
                  fat: Math.round(d.perPerson.fat),
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

interface PlanHistoryData {
  byRecipe: { recipeId: number; name: string; times: number; lastMadeOn: string }[];
}

function PlanHistory() {
  const t = useT();
  const { data } = useQuery({
    queryKey: ['plan', 'history'],
    queryFn: () => api.get<PlanHistoryData>('/plan/history?days=60'),
    retry: false,
  });
  return (
    <Card title={t('plan.history.title')}>
      {!data?.byRecipe?.length ? (
        <Empty>{t('plan.nothing')}</Empty>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {data.byRecipe.map((r) => (
            <li key={r.recipeId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <a href={`#recipes/${r.recipeId}`} className="font-medium hover:text-accent hover:underline">
                {r.name}
              </a>
              <span className="text-muted tabular-nums">{t('plan.history.entry', { n: r.times, date: formatDate(r.lastMadeOn) })}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AddMeal({ preset, onClose }: { preset: { date: string; mealType: MealType }; onClose: () => void }) {
  const t = useT();
  const { data: recipes = [] } = useQuery({
    queryKey: ['recipes', '', ''],
    queryFn: () => api.get<RecipeSummary[]>('/recipes?search=&tag='),
  });
  const { run, pending } = useAction();
  const [form, setForm] = useState({ date: preset.date, mealType: preset.mealType, recipeId: '', title: '', servings: '' });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await run(() =>
      api.post('/plan', {
        date: form.date,
        mealType: form.mealType,
        recipeId: form.recipeId ? Number(form.recipeId) : null,
        title: form.recipeId ? null : form.title,
        servings: form.servings ? Number(form.servings) : undefined,
      }),
    );
    onClose();
  };

  return (
    <Sheet title={t('plan.add.title')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('plan.add.date')}>
            <Input
              type="date"
              required
              aria-label={t('plan.add.date')}
              value={form.date}
              onChange={(e) => set({ date: e.target.value })}
              className="w-full"
            />
          </Field>
          <Field label={t('plan.add.meal')}>
            <Select
              className="w-full"
              aria-label={t('plan.add.meal')}
              value={form.mealType}
              onChange={(e) => set({ mealType: e.target.value as MealType })}
            >
              {MEALS.map((value) => (
                <option key={value} value={value}>
                  {t(`meal.${value}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label={t('plan.add.recipe')}>
          <Select
            aria-label={t('plan.add.recipe')}
            value={form.recipeId}
            onChange={(e) => set({ recipeId: e.target.value })}
            className="w-full"
          >
            <option value="">{t('plan.add.freeText')}</option>
            {recipes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        {!form.recipeId && (
          <Field label={t('plan.add.titleAria')}>
            <Input
              required
              autoFocus
              placeholder={t('plan.add.titlePlaceholder')}
              aria-label={t('plan.add.titleAria')}
              value={form.title}
              onChange={(e) => set({ title: e.target.value })}
              className="w-full"
            />
          </Field>
        )}
        <Field label={t('plan.add.servingsAria')}>
          <Input
            type="number"
            min={1}
            placeholder={t('plan.add.servings')}
            aria-label={t('plan.add.servingsAria')}
            value={form.servings}
            onChange={(e) => set({ servings: e.target.value })}
            className="w-full"
          />
        </Field>
        <Button type="submit" variant="primary" disabled={pending} className="h-12 w-full text-base sm:h-12">
          {t('plan.add.submit')}
        </Button>
      </form>
    </Sheet>
  );
}

/** Recipes that would use up what is about to expire, or specific ingredients the user wants to use. */
function UseItUp() {
  const t = useT();
  const [withinDays, setWithinDays] = useState(5);
  const [productsText, setProductsText] = useState('');
  const [tag, setTag] = useState('');
  const [ignoreDiet, setIgnoreDiet] = useState(false);
  const [limit, setLimit] = useState(3);
  const { data: recipes = [] } = useQuery({
    queryKey: ['recipes', '', ''],
    queryFn: () => api.get<RecipeSummary[]>('/recipes?search=&tag='),
  });
  const tags = [...new Set(recipes.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b));

  const params = new URLSearchParams({ withinDays: String(withinDays), limit: String(limit) });
  for (const p of productsText
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)) {
    params.append('products', p);
  }
  if (tag) params.set('tag', tag);
  if (ignoreDiet) params.set('ignoreDiet', 'true');

  const query = `/recipes/suggest?${params.toString()}`;
  const { data } = useQuery({
    queryKey: ['recipes', 'suggest', query],
    queryFn: () => api.get<Suggestions>(query),
  });
  const hasFilters = productsText.trim() !== '' || tag !== '' || ignoreDiet || withinDays !== 5 || limit !== 3;
  if (!data || (data.expiring.length === 0 && !hasFilters)) return null;

  return (
    <Card
      title={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <ArrowsClockwise size={16} className="text-accent" />
          {t('plan.useUp.title')}
          {data.expiring.length > 0 && (
            <span className="text-sm font-normal text-muted">({data.expiring.map((e) => e.name).join(', ')})</span>
          )}
        </span>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Input
          placeholder={t('plan.useUp.products')}
          aria-label={t('plan.useUp.products')}
          value={productsText}
          onChange={(e) => setProductsText(e.target.value)}
          className="h-9 min-w-44 flex-1"
        />
        <Select
          aria-label={t('plan.useUp.days', { n: withinDays })}
          value={withinDays}
          onChange={(e) => setWithinDays(Number(e.target.value))}
          className="h-9 text-xs"
        >
          {[3, 5, 7, 14].map((d) => (
            <option key={d} value={d}>
              {t('plan.useUp.days', { n: d })}
            </option>
          ))}
        </Select>
        {tags.length > 0 && (
          <Select aria-label={t('plan.useUp.tag')} value={tag} onChange={(e) => setTag(e.target.value)} className="h-9 text-xs">
            <option value="">{t('plan.useUp.tag')}</option>
            {tags.map((tg) => (
              <option key={tg} value={tg}>
                {tg}
              </option>
            ))}
          </Select>
        )}
        <Select aria-label="Limit" value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="h-9 text-xs">
          {[3, 6, 12].map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </Select>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            checked={ignoreDiet}
            onChange={(e) => setIgnoreDiet(e.target.checked)}
            className="size-4 accent-(--accent)"
          />
          {t('plan.useUp.ignoreDiet')}
        </label>
      </div>
      {data.suggestions.length === 0 ? (
        <p className="text-sm text-muted">{t('plan.useUp.none')}</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {data.suggestions.map((s) => (
            <li key={s.recipeId}>
              <a href={`#recipes/${s.recipeId}`} className="font-medium hover:text-accent hover:underline">
                {s.name}
              </a>
              <span className="text-muted">
                {' '}
                · {t('plan.useUp.uses', { names: s.usesExpiring.map((u) => u.name).join(', ') })} ·{' '}
                {s.canCook ? t('plan.useUp.ready') : t('plan.useUp.missing', { names: s.missing.map((m) => m.name).join(', ') })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
