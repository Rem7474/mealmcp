import { Heart, Play, Plus } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { api, useAction } from '../api';
import { formatDate, formatMoney, formatQty, MEALS, today } from '../format';
import { locale, type MessageKey, useI18n, useT } from '../i18n';
import type { Availability, MealType, Produce, Recipe, RecipeCost, RecipeStats, RecipeSummary, Seasonal, ShoppingItem } from '../types';
import {
  Accordion,
  ActionPopover,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Disclosure,
  Empty,
  Fab,
  Field,
  Input,
  MetricRow,
  Select,
  Sheet,
  Stars,
  useWide,
} from '../ui';
import { CookingMode } from './CookingMode';
import { RecipeNutrition } from './Nutrition';
import { StarterRecipesCard } from './Starter';
import { ProductDatalist, parseQty, productListFor, useCurrency } from './shared';

const TILE_TONES = [
  'bg-accent/20 text-accent-soft',
  'bg-herb/20 text-herb',
  'bg-warn/20 text-warn',
  'bg-danger/15 text-danger',
  'bg-ink/10 text-ink',
];
/** The same name always gets the same tile colour. */
const tileTone = (name: string) => [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TILE_TONES.length;

/** Tags offered as filters before "More". */
const TOP_TAGS = 6;

type View =
  | { mode: 'list' }
  | { mode: 'detail'; id: number; cook?: boolean; servings?: number; mealId?: number }
  | { mode: 'edit'; recipe?: Recipe };

export function Recipes() {
  const t = useT();
  // `#recipes/12` (or `#recipes/12/cook?servings=4&mealId=9` from planning) opens that recipe directly.
  const viewFromHash = (): View => {
    const match = location.hash.match(/^#recipes\/(\d+)(\/cook)?(?:\?(.+))?/);
    if (!match) return { mode: 'list' };
    const id = Number(match[1]);
    const cook = Boolean(match[2]);
    const params = match[3] ? new URLSearchParams(match[3]) : null;
    const rawServings = Number(params?.get('servings'));
    const servings = Number.isInteger(rawServings) && rawServings > 0 ? rawServings : undefined;
    const rawMealId = Number(params?.get('mealId'));
    const mealId = Number.isInteger(rawMealId) && rawMealId > 0 ? rawMealId : undefined;
    return { mode: 'detail', id, cook, servings, mealId };
  };
  const [view, setView] = useState<View>(viewFromHash);
  useEffect(() => {
    const sync = () => setView(viewFromHash());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const openDetail = (id: number) => {
    setView({ mode: 'detail', id });
    // The list stays in view on wide screens: a recipe chosen from far down the page starts at its top.
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
    if (location.hash !== `#recipes/${id}`) history.pushState(null, '', `#recipes/${id}`);
  };
  const openList = () => {
    setView({ mode: 'list' });
    if (location.hash.startsWith('#recipes/')) history.pushState(null, '', '#recipes');
  };
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [minRating, setMinRating] = useState(0);
  const [sort, setSort] = useState<'name' | 'rating'>('name');
  const { data: found = [], isSuccess: loaded } = useQuery({
    queryKey: ['recipes', search, tag, favoritesOnly, minRating],
    queryFn: () =>
      api.get<RecipeSummary[]>(
        `/recipes?search=${encodeURIComponent(search)}&tag=${encodeURIComponent(tag)}${favoritesOnly ? '&favorite=true' : ''}${minRating > 0 ? `&minRating=${minRating}` : ''}`,
      ),
  });
  // Best rated first: favorites, then stars, then name (the server already sorts by name).
  const recipes =
    sort === 'rating' ? [...found].sort((a, b) => Number(b.favorite) - Number(a.favorite) || (b.rating ?? 0) - (a.rating ?? 0)) : found;
  // Unfiltered list, only to know which tags exist.
  const { data: all = [] } = useQuery({
    queryKey: ['recipes', '', '', false],
    queryFn: () => api.get<RecipeSummary[]>('/recipes?search=&tag='),
  });
  const tags = [...new Set(all.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b));
  // Only the most used tags are offered at first, so the filters do not push the recipes off the screen.
  const [allTags, setAllTags] = useState(false);
  const uses = (value: string) => all.filter((r) => r.tags.includes(value)).length;
  const top = new Set([...tags].sort((a, b) => uses(b) - uses(a)).slice(0, TOP_TAGS));
  const shownTags = allTags ? tags : tags.filter((x) => top.has(x) || x === tag);

  const wide = useWide();
  if (view.mode === 'edit') return <RecipeForm recipe={view.recipe} onDone={(id) => (id ? openDetail(id) : openList())} />;
  const selected = view.mode === 'detail' ? view.id : null;
  // Wide screens never show an empty detail pane: the first recipe of the list is previewed until one is chosen.
  const shown = selected ?? (wide ? (recipes[0]?.id ?? null) : null);

  const list = (
    <div className="min-w-0 space-y-3">
      <div className="flex gap-2">
        <Input
          type="search"
          placeholder={t('recipes.search')}
          aria-label={t('recipes.searchAria')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-11 flex-1"
        />
        <Button
          variant="primary"
          className="h-11 w-11 px-0! max-sm:hidden sm:h-11"
          aria-label={t('recipes.new')}
          title={t('recipes.new')}
          onClick={() => setView({ mode: 'edit' })}
        >
          <Plus size={20} weight="bold" />
        </Button>
      </div>
      {/* One swipeable row of filters on phones (it used to take three lines before the first recipe). */}
      <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
        <Select
          aria-label={t('recipes.sort.name')}
          value={sort}
          onChange={(e) => setSort(e.target.value as 'name' | 'rating')}
          className="h-8 text-xs"
        >
          <option value="name">{t('recipes.sort.name')}</option>
          <option value="rating">{t('recipes.sort.rating')}</option>
        </Select>
        <Select
          aria-label={t('recipes.minRating')}
          value={String(minRating)}
          onChange={(e) => setMinRating(Number(e.target.value))}
          className="h-8 text-xs"
        >
          <option value="0">{t('recipes.minRating.all')}</option>
          <option value="3">3+ ★</option>
          <option value="4">4+ ★</option>
          <option value="5">5 ★</option>
        </Select>
        <Button
          variant={favoritesOnly ? 'active' : 'secondary'}
          compact
          aria-pressed={favoritesOnly}
          onClick={() => setFavoritesOnly(!favoritesOnly)}
        >
          <Heart size={14} weight={favoritesOnly ? 'fill' : 'regular'} />
          {t('recipes.filter.favorites')}
        </Button>
        {tags.length > 0 &&
          ['', ...shownTags].map((value) => (
            <Button
              key={value}
              variant={tag === value ? 'active' : 'secondary'}
              compact
              aria-pressed={tag === value}
              onClick={() => setTag(value)}
            >
              {value || t('recipes.filter.all')}
            </Button>
          ))}
        {tags.length > TOP_TAGS && (
          <Button variant="ghost" compact aria-expanded={allTags} onClick={() => setAllTags(!allTags)}>
            {allTags ? t('recipes.filter.less') : t('recipes.filter.more', { n: tags.length - shownTags.length })}
          </Button>
        )}
      </div>
      {recipes.length === 0 ? (
        search || tag || favoritesOnly || minRating > 0 ? (
          <Empty>{t('recipes.noMatch')}</Empty>
        ) : (
          loaded && <StarterRecipesCard />
        )
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[repeat(2,minmax(0,1fr))] lg:grid-cols-[minmax(0,1fr)]">
          {recipes.map((r) => (
            <li key={r.id} className="min-w-0">
              <button
                type="button"
                onClick={() => openDetail(r.id)}
                className={`flex h-full w-full cursor-pointer items-start gap-3 rounded-2xl bg-surface p-3.5 text-left transition-[background-color,transform] hover:bg-surface-high active:scale-[0.99] ${shown === r.id ? 'ring-2 ring-accent' : ''}`}
              >
                {/* A monogram tile gives every recipe a colour to find it by, until recipes carry photos. */}
                <span
                  aria-hidden="true"
                  className={`font-semibold tracking-tight grid size-14 shrink-0 place-items-center rounded-lg text-3xl ${TILE_TONES[tileTone(r.name)]}`}
                >
                  {r.name.trim().charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-start gap-2">
                    <span className="font-semibold tracking-tight line-clamp-2 min-w-0 flex-1 text-lg leading-snug">{r.name}</span>
                    {r.favorite && (
                      <Heart size={14} weight="fill" className="mt-1.5 shrink-0 text-accent" aria-label={t('recipes.favorite')} />
                    )}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted">
                    {r.prepMinutes || r.cookMinutes ? (
                      <span className="rounded-md bg-accent/15 px-1.5 py-0.5 text-xs text-accent-soft tabular-nums">
                        {t('common.minutes', { n: (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0) })}
                      </span>
                    ) : null}
                    {r.rating ? <Stars value={r.rating} size={12} /> : null}
                    <span>{t('common.servings', { n: r.servings })}</span>
                  </span>
                  {/* Wide screens show the description in the pane next to the list. */}
                  {r.description && <span className="mt-1.5 line-clamp-2 block text-sm lg:hidden">{r.description}</span>}
                  <span className="mt-1.5 flex flex-wrap items-center gap-1">
                    {r.tags.map((x, i) => (
                      <Badge key={x} className={i >= 2 ? 'lg:hidden' : ''}>
                        {x}
                      </Badge>
                    ))}
                    {r.tags.length > 2 && <Badge className="max-lg:hidden">+{r.tags.length - 2}</Badge>}
                    {r.dietConflicts.length > 0 && (
                      <Badge tone="danger">
                        {t('recipes.dietConflict', { items: r.dietConflicts.map((c) => c.ingredient).join(', ') })}
                      </Badge>
                    )}
                    {/* Only a recipe already cooked says so; "never made" is the default and stays quiet. */}
                    {r.lastMadeOn && (
                      <span className="text-xs text-muted">
                        {t('recipes.lastMade', { date: formatDate(r.lastMadeOn) })}
                        {r.timesMade > 1 ? ` · ${t('recipes.timesMade', { n: r.timesMade })}` : ''}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* Seasonal produce is a side note: it comes after the recipes, not before them. */}
      <SeasonCard />
      {/* Phones: the main action floats within thumb reach, like on the planning. */}
      {selected === null && <Fab label={t('recipes.new')} onClick={() => setView({ mode: 'edit' })} />}
    </div>
  );

  // Wide screens keep the list next to the open recipe; narrow ones show one at a time.
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[22rem_minmax(0,1fr)]">
      {/* Wide screens: the list scrolls on its own and stays in view while reading a long recipe. */}
      <div
        className={`${selected === null ? '' : 'hidden lg:block'} lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto lg:p-0.5`}
      >
        {list}
      </div>
      <div className={selected === null ? 'hidden lg:block' : ''}>
        {shown === null ? (
          <Empty>{t('recipes.pick')}</Empty>
        ) : (
          <RecipeDetail
            key={shown}
            id={shown}
            initialCook={view.mode === 'detail' ? view.cook : undefined}
            initialServings={view.mode === 'detail' ? view.servings : undefined}
            initialMealId={view.mode === 'detail' ? view.mealId : undefined}
            onBack={openList}
            onEdit={(recipe) => setView({ mode: 'edit', recipe })}
          />
        )}
      </div>
    </div>
  );
}

/** Fruit, vegetables and herbs in season where the household lives (see the country setting), for any month. */
function SeasonCard() {
  const t = useT();
  const { lang } = useI18n();
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const { data } = useQuery({ queryKey: ['seasons', month], queryFn: () => api.get<Seasonal>(`/seasons?month=${month}`) });
  const name = (p: Produce) => p[lang];
  const monthName = (m: number) => new Intl.DateTimeFormat(locale(), { month: 'long' }).format(new Date(2024, m - 1, 1));
  return (
    <Accordion summary={t('season.title')}>
      <div className="mt-3 space-y-3 text-sm">
        <label className="flex flex-wrap items-center gap-2 text-muted">
          {t('season.help', { month: monthName(month) })}
          <Select aria-label={t('season.title')} value={month} onChange={(e) => setMonth(Number(e.target.value))} className="h-8 text-xs">
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={i + 1}>
                {monthName(i + 1)}
              </option>
            ))}
          </Select>
        </label>
        {data &&
          (['fruit', 'vegetable', 'herb'] as const).map((kind) => {
            const list = data.inSeason.filter((p) => p.kind === kind);
            return list.length === 0 ? null : (
              <div key={kind}>
                <div className="mb-1 text-xs font-medium text-muted">{t(`season.${kind}` as MessageKey)}</div>
                <div className="flex flex-wrap gap-1">
                  {list.map((p) => (
                    <Badge key={p.id} tone="accent">
                      {name(p)}
                    </Badge>
                  ))}
                </div>
              </div>
            );
          })}
        {data && data.lastMonth.length > 0 && (
          <p className="text-muted">{t('season.ending', { list: data.lastMonth.map(name).join(', ') })}</p>
        )}
        {data && data.startingNextMonth.length > 0 && (
          <p className="text-muted">{t('season.next', { list: data.startingNextMonth.map(name).join(', ') })}</p>
        )}
      </div>
    </Accordion>
  );
}

function RecipeDetail({
  id,
  initialCook,
  initialServings,
  initialMealId,
  onBack,
  onEdit,
}: {
  id: number;
  initialCook?: boolean;
  initialServings?: number;
  initialMealId?: number;
  onBack: () => void;
  onEdit: (recipe: Recipe) => void;
}) {
  const [planning, setPlanning] = useState(false);
  const [cooking, setCooking] = useState(Boolean(initialCook));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [planned, setPlanned] = useState<string | null>(null);
  const [scaledServings, setScaledServings] = useState<number | null>(initialServings ?? null);
  const t = useT();
  useEffect(() => {
    setScaledServings(initialServings ?? null);
    setCooking(Boolean(initialCook));
  }, [id, initialCook, initialServings]);
  const { data: recipe } = useQuery({ queryKey: ['recipe', id], queryFn: () => api.get<Recipe>(`/recipes/${id}`) });
  const activeServings = scaledServings ?? recipe?.servings ?? 4;
  const { data: availability } = useQuery({
    queryKey: ['recipe', id, 'availability', activeServings],
    queryFn: () => api.get<Availability>(`/recipes/${id}/availability?servings=${activeServings}`),
    enabled: Boolean(recipe),
  });
  const currency = useCurrency();
  const costQuery = scaledServings !== null && recipe && scaledServings !== recipe.servings ? `?servings=${scaledServings}` : '';
  const { data: cost } = useQuery({
    queryKey: ['recipe', id, 'cost', costQuery],
    queryFn: () => api.get<RecipeCost>(`/recipes/${id}/cost${costQuery}`),
    enabled: Boolean(recipe),
  });
  const { run, pending } = useAction();
  // How many lines the last "add to the list" wrote, for the servings it was asked for.
  const [listed, setListed] = useState<{ servings: number; n: number } | null>(null);
  if (!recipe) return null;

  const addMissing = async () => {
    const added = (await run(() => api.post<ShoppingItem[]>('/shopping/from-recipe', { id, servings: activeServings }))) as ShoppingItem[];
    setListed({ servings: activeServings, n: added.length });
  };

  const remove = async () => {
    setConfirmingDelete(false);
    await run(() => api.del(`/recipes/${id}`));
    onBack();
  };

  // A tag naming a required appliance is already shown as equipment.
  const equipmentNames = new Set(recipe.equipment.map((e) => e.name.toLowerCase()));
  const ownTags = recipe.tags.filter((x) => !equipmentNames.has(x.toLowerCase()));
  const times = [
    recipe.prepMinutes ? t('recipes.prep', { time: t('common.minutes', { n: recipe.prepMinutes }) }) : null,
    recipe.cookMinutes ? t('recipes.cooking', { time: t('common.minutes', { n: recipe.cookMinutes }) }) : null,
  ].filter(Boolean);

  return (
    <>
      {cooking && recipe.steps.length > 0 && (
        <CookingMode
          recipe={recipe}
          activeServings={activeServings}
          mealId={initialMealId}
          onClose={() => {
            setCooking(false);
            if (location.hash.includes('/cook')) history.replaceState(null, '', `#recipes/${id}`);
          }}
        />
      )}
      {confirmingDelete && (
        <ConfirmDialog
          title={t('recipes.delete')}
          message={t('recipes.confirmDelete', { name: recipe.name })}
          confirmLabel={t('recipes.delete')}
          pending={pending}
          onConfirm={() => void remove()}
          onClose={() => setConfirmingDelete(false)}
        />
      )}
      {planning && <PlanRecipe recipe={recipe} onClose={() => setPlanning(false)} onPlanned={(date) => setPlanned(date)} />}
      {planned && (
        <p role="status" className="rounded-lg border border-accent/60 bg-accent/10 px-3 py-2 text-sm">
          {t('recipes.planned', { date: formatDate(planned) })}{' '}
          <a href="#planning" className="text-accent underline">
            {t('recipes.seePlan')}
          </a>
        </p>
      )}
      <Button variant="ghost" className="px-0! lg:hidden" onClick={onBack}>
        {t('recipes.back')}
      </Button>
      <Card
        title={<span className="text-xl">{recipe.name}</span>}
        actions={
          <div className="flex flex-wrap gap-2">
            {recipe.steps.length > 0 && (
              <Button variant="primary" onClick={() => setCooking(true)}>
                <Play size={16} weight="fill" />
                {t('cooking.start')}
              </Button>
            )}
            <Button variant={recipe.steps.length > 0 ? undefined : 'primary'} onClick={() => setPlanning(true)}>
              {t('recipes.plan')}
            </Button>
            <Button onClick={() => onEdit(recipe)}>{t('recipes.edit')}</Button>
            <ActionPopover
              label={t('recipes.moreActions')}
              actions={[{ key: 'delete', label: t('recipes.delete'), danger: true, run: () => setConfirmingDelete(true) }]}
            />
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <Stars
            value={recipe.rating}
            label={(n) => t('recipes.rate', { n })}
            onChange={(rating) => run(() => api.patch(`/recipes/${id}`, { rating }))}
          />
          <Button
            variant="ghost"
            compact
            aria-pressed={recipe.favorite}
            onClick={() => run(() => api.patch(`/recipes/${id}`, { favorite: !recipe.favorite }))}
          >
            <Heart size={16} weight={recipe.favorite ? 'fill' : 'regular'} className={recipe.favorite ? 'text-accent' : ''} />
            {recipe.favorite ? t('recipes.unfavorite') : t('recipes.favorite')}
          </Button>
          <p className="text-sm text-muted">{times.join(' · ')}</p>
        </div>
        {ownTags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {ownTags.map((x) => (
              <Badge key={x}>{x}</Badge>
            ))}
          </div>
        )}
        {recipe.equipment.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-sm">
            <span className="text-muted">{t('recipes.equipment')}:</span>
            {recipe.equipment.map((e) => (
              <Badge key={e.id} tone={e.owned ? undefined : 'warn'}>
                {e.name}
                {!e.owned && ` · ${t('recipes.equipment.missingBadge')}`}
              </Badge>
            ))}
          </div>
        )}
        {recipe.description && <p className="mt-2">{recipe.description}</p>}
        {/* What one cooks from comes first; cost, nutrition and history follow. */}
        <div className="grid gap-x-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:items-start">
          <div className="min-w-0">
            <h3 className="mt-4 mb-2 flex flex-wrap items-center gap-2 font-semibold">
              {t('recipes.ingredients')}
              <span className="inline-flex items-center gap-1 font-normal text-sm">
                <Button
                  compact
                  aria-label={t('recipes.servings.less')}
                  disabled={activeServings <= 1}
                  onClick={() => setScaledServings(activeServings - 1)}
                >
                  -
                </Button>
                <span className="min-w-16 text-center tabular-nums">{t('common.servings', { n: activeServings })}</span>
                <Button compact aria-label={t('recipes.servings.more')} onClick={() => setScaledServings(activeServings + 1)}>
                  +
                </Button>
              </span>
              {availability &&
                (availability.canCook ? (
                  <Badge tone="accent">{t('recipes.allInStock')}</Badge>
                ) : (
                  <Badge tone="warn">{t('recipes.someMissing')}</Badge>
                ))}
            </h3>
            {availability?.ingredients.some((x) => x.missing > 0) && (
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                {listed?.servings === activeServings ? (
                  <p role="status">
                    {listed.n > 0 ? t('recipes.addedMissing', { n: listed.n }) : t('recipes.alreadyListed')}{' '}
                    <a href="#shopping" className="text-accent underline">
                      {t('recipes.seeList')}
                    </a>
                  </p>
                ) : (
                  <Button compact disabled={pending} onClick={() => void addMissing()}>
                    {t('recipes.addMissing')}
                  </Button>
                )}
              </div>
            )}
            <ul className="divide-y divide-line text-sm">
              {recipe.ingredients.map((ing, i) => {
                const status = availability?.ingredients[i];
                const missing = status?.missing ?? 0;
                const scaledQty = Math.round(((ing.quantity * activeServings) / recipe.servings) * 100) / 100;
                return (
                  <li key={ing.id} className="flex items-baseline gap-x-2 py-1.5">
                    <span className="w-20 shrink-0 text-right text-muted">
                      {ing.toTaste ? t('recipes.toTaste') : formatQty(scaledQty, ing.unit)}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{ing.name}</span>
                      {ing.note && <span className="text-muted">({ing.note})</span>}
                      {status?.staple && <span className="text-muted">· {t('recipes.staple')}</span>}
                      {status?.approximate && <span className="text-muted">· {t('recipes.approximate')}</span>}
                      {missing > 0 && <span className="text-warn">{t('recipes.missing', { qty: formatQty(missing, ing.unit) })}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="min-w-0">
            {recipe.steps.length > 0 && (
              <>
                <h3 className="mt-4 mb-2 font-semibold">{t('recipes.steps')}</h3>
                <ol className="space-y-2 text-sm">
                  {recipe.steps.map((step) => (
                    <li key={step.position} className="flex gap-3">
                      <span className="w-5 shrink-0 text-right text-muted">{step.position}.</span>
                      <div className="flex-1">
                        <span>{step.text}</span>
                        <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                          {step.appliance && <Badge>{step.appliance}</Badge>}
                          {step.temperatureC !== null && <Badge>{step.temperatureC} °C</Badge>}
                          {step.durationMinutes !== null && <Badge>{t('common.minutes', { n: step.durationMinutes })}</Badge>}
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        </div>
        <div className="mt-5 border-t border-line pt-3">
          {cost && <CostLine cost={cost} currency={currency} />}
          <RecipeNutrition id={id} />
          <div className="mt-3">
            <RecipeHistory id={id} />
          </div>
        </div>
      </Card>
    </>
  );
}

/** What the recipe costs. With ingredients left unpriced it is a minimum, and their names fold behind their count. */
function CostLine({ cost, currency }: { cost: RecipeCost; currency: string }) {
  const t = useT();
  if (cost.totalCents <= 0) return <p className="text-sm">{t('recipes.cost.none')}</p>;
  const unpriced = cost.unpricedIngredients;
  return (
    <div>
      <MetricRow label={t('recipes.cost.label')}>
        <Badge tone="accent">
          {unpriced.length > 0 ? '≥ ' : '~ '}
          {formatMoney(cost.perServingCents, currency)}
        </Badge>
        {/* For a single serving the total would only repeat the figure. */}
        <span className="text-muted">
          {cost.servings === 1
            ? t('recipes.cost.perServing')
            : t('recipes.cost.perServingTotal', { total: formatMoney(cost.totalCents, currency) })}
        </span>
      </MetricRow>
      {unpriced.length > 0 && (
        <Disclosure summary={t('recipes.cost.missing', { n: unpriced.length })}>
          <p>{t('recipes.cost.unpriced', { names: unpriced.join(', ') })}</p>
        </Disclosure>
      )}
    </div>
  );
}

/** When this recipe was last cooked and how often: only meals marked as cooked count. */
function RecipeHistory({ id }: { id: number }) {
  const t = useT();
  const { data } = useQuery({ queryKey: ['recipe', id, 'stats'], queryFn: () => api.get<RecipeStats>(`/recipes/${id}/stats`) });
  if (!data) return null;
  if (data.timesCooked === 0) {
    // Nothing to unfold yet: one line says it.
    return (
      <p className="text-sm text-muted">
        {t('recipes.stats.never')}
        {data.nextPlannedOn && ` ${t('recipes.stats.next')}: ${formatDate(data.nextPlannedOn)}`}
      </p>
    );
  }
  const since = data.daysSinceLast;
  const ago =
    since === 0 ? t('recipes.stats.today') : since === 1 ? t('recipes.stats.yesterday') : t('recipes.stats.daysAgo', { n: since ?? 0 });
  const tiles: [string, string][] = [
    [t('recipes.stats.last'), `${formatDate(data.lastCookedOn ?? '')} (${ago})`],
    [t('recipes.stats.times'), String(data.timesCooked)],
    [t('recipes.stats.perMonth'), String(data.perMonth)],
    [t('recipes.stats.avgServings'), String(data.averageServings ?? '')],
    [t('recipes.stats.first'), formatDate(data.firstCookedOn ?? '')],
  ];
  if (data.nextPlannedOn) tiles.push([t('recipes.stats.next'), formatDate(data.nextPlannedOn)]);
  return (
    <Accordion summary={t('recipes.stats.title')}>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-xl bg-surface-high/60 p-2.5">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <h4 className="mt-3 mb-1 text-xs font-medium text-muted">{t('recipes.stats.recent')}</h4>
      <ul className="space-y-0.5 text-sm text-muted">
        {data.recent.map((m) => (
          <li key={m.id}>
            {t('recipes.stats.recentEntry', {
              date: formatDate(m.date),
              meal: t(`meal.${m.mealType}`),
              servings: t('common.servings', { n: m.servings }),
            })}
          </li>
        ))}
      </ul>
    </Accordion>
  );
}

interface Row {
  name: string;
  quantity: string;
  unit: string;
  note: string;
  toTaste: boolean;
}
const emptyRow = (): Row => ({ name: '', quantity: '', unit: '', note: '', toTaste: false });

interface StepRow {
  text: string;
  minutes: string;
  temperature: string;
  appliance: string;
}
const emptyStep = (): StepRow => ({ text: '', minutes: '', temperature: '', appliance: '' });

const positive = (value: string) => {
  const n = parseQty(value);
  return n !== undefined && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
};
const nonNegative = (value: string) => {
  const n = parseQty(value);
  return n !== undefined && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
};

/** Puts a recipe on the planning without leaving its page. */
function PlanRecipe({ recipe, onClose, onPlanned }: { recipe: Recipe; onClose: () => void; onPlanned: (date: string) => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [date, setDate] = useState(today());
  const [mealType, setMealType] = useState<MealType>('dinner');
  const [servings, setServings] = useState(String(recipe.servings));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await run(() => api.post('/plan', { date, mealType, recipeId: recipe.id, servings: servings ? Number(servings) : undefined }));
    onPlanned(date);
    onClose();
  };

  return (
    <Sheet title={recipe.name} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('plan.add.date')}>
            <Input
              type="date"
              required
              aria-label={t('plan.add.date')}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full"
            />
          </Field>
          <Field label={t('plan.add.meal')}>
            <Select
              aria-label={t('plan.add.meal')}
              value={mealType}
              onChange={(e) => setMealType(e.target.value as MealType)}
              className="w-full"
            >
              {MEALS.map((value) => (
                <option key={value} value={value}>
                  {t(`meal.${value}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('plan.add.servingsAria')}>
          <Input
            type="number"
            min={1}
            aria-label={t('plan.add.servingsAria')}
            value={servings}
            onChange={(e) => setServings(e.target.value)}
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

function RecipeForm({ recipe, onDone }: { recipe?: Recipe; onDone: (id?: number) => void }) {
  const t = useT();
  const { run, pending } = useAction();
  const [form, setForm] = useState({
    name: recipe?.name ?? '',
    description: recipe?.description ?? '',
    servings: String(recipe?.servings ?? 4),
    prepMinutes: recipe?.prepMinutes != null ? String(recipe.prepMinutes) : '',
    cookMinutes: recipe?.cookMinutes != null ? String(recipe.cookMinutes) : '',
    tags: recipe?.tags.join(', ') ?? '',
    equipment: recipe?.equipment.map((e) => e.name).join(', ') ?? '',
  });
  const [rows, setRows] = useState<Row[]>(
    recipe?.ingredients.map((i) => ({
      name: i.name,
      quantity: i.toTaste ? '' : String(i.quantity),
      unit: i.unit === 'piece' ? '' : i.unit,
      note: i.note ?? '',
      toTaste: i.toTaste,
    })) ?? [emptyRow()],
  );
  const [steps, setSteps] = useState<StepRow[]>(
    recipe?.steps.map((s) => ({
      text: s.text,
      minutes: s.durationMinutes != null ? String(s.durationMinutes) : '',
      temperature: s.temperatureC != null ? String(s.temperatureC) : '',
      appliance: s.appliance ?? '',
    })) ?? [],
  );
  const setRow = (index: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const setStep = (index: number, patch: Partial<StepRow>) => setSteps((ss) => ss.map((s, i) => (i === index ? { ...s, ...patch } : s)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      name: form.name,
      description: form.description || null,
      servings: Number(form.servings),
      prepMinutes: form.prepMinutes ? Number(form.prepMinutes) : null,
      cookMinutes: form.cookMinutes ? Number(form.cookMinutes) : null,
      tags: form.tags
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      equipment: form.equipment
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      steps: steps
        .filter((s) => s.text.trim())
        .map((s) => ({
          text: s.text.trim(),
          durationMinutes: positive(s.minutes),
          temperatureC: nonNegative(s.temperature),
          appliance: s.appliance.trim() || undefined,
        })),
      ingredients: rows
        .filter((r) => r.name.trim())
        .map((r) => ({
          name: r.name,
          toTaste: r.toTaste,
          quantity: r.toTaste ? undefined : (parseQty(r.quantity) ?? 1),
          unit: r.unit || undefined,
          note: r.note || null,
        })),
    };
    const saved = (await run(() =>
      recipe ? api.patch<Recipe>(`/recipes/${recipe.id}`, body) : api.post<Recipe>('/recipes', body),
    )) as Recipe;
    onDone(saved.id);
  };

  return (
    <Card title={recipe ? t('recipes.form.editTitle') : t('recipes.form.newTitle')}>
      <ProductDatalist foodOnly />
      <form onSubmit={submit} className="space-y-3">
        <Input
          required
          placeholder={t('recipes.form.name')}
          aria-label={t('recipes.form.nameAria')}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className="w-full"
        />
        <Input
          placeholder={t('recipes.form.description')}
          aria-label={t('recipes.form.descriptionAria')}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          className="w-full"
        />
        <div className="grid grid-cols-3 gap-2 text-xs text-muted sm:flex sm:flex-wrap sm:gap-3 sm:text-sm sm:text-ink">
          <label className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            {t('recipes.form.servings')}
            <Input
              type="number"
              min={1}
              required
              value={form.servings}
              onChange={(e) => setForm({ ...form, servings: e.target.value })}
              className="w-full sm:w-20"
            />
          </label>
          <label className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            {t('recipes.form.time')}
            <Input
              type="number"
              min={0}
              value={form.prepMinutes}
              onChange={(e) => setForm({ ...form, prepMinutes: e.target.value })}
              className="w-full sm:w-20"
            />
          </label>
          <label className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            {t('recipes.form.cookTime')}
            <Input
              type="number"
              min={0}
              value={form.cookMinutes}
              onChange={(e) => setForm({ ...form, cookMinutes: e.target.value })}
              className="w-full sm:w-20"
            />
          </label>
        </div>
        <Input
          placeholder={t('recipes.form.equipment')}
          aria-label={t('recipes.form.equipment')}
          value={form.equipment}
          onChange={(e) => setForm({ ...form, equipment: e.target.value })}
          className="w-full"
        />
        <Input
          placeholder={t('recipes.form.tags')}
          aria-label={t('recipes.form.tags')}
          value={form.tags}
          onChange={(e) => setForm({ ...form, tags: e.target.value })}
          className="w-full"
        />

        <fieldset className="space-y-2">
          <legend className="mb-1 font-semibold">{t('recipes.ingredients')}</legend>
          {rows.map((row, i) => (
            <div
              key={i}
              className="grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-2 rounded-2xl bg-surface-high/60 p-2.5 sm:flex sm:flex-wrap sm:items-center sm:bg-transparent sm:p-0"
            >
              <Input
                disabled={row.toTaste}
                inputMode="decimal"
                placeholder={t('common.qty')}
                aria-label={t('common.quantity')}
                value={row.quantity}
                onChange={(e) => setRow(i, { quantity: e.target.value })}
                className="w-full sm:w-20"
              />
              <Input
                disabled={row.toTaste}
                list="unit-names"
                placeholder={t('common.unit')}
                aria-label={t('common.unit')}
                value={row.unit}
                onChange={(e) => setRow(i, { unit: e.target.value })}
                className="w-full sm:w-24"
              />
              <Input
                list={productListFor(row.name)}
                placeholder={t('recipes.form.ingredient')}
                aria-label={t('recipes.form.ingredient')}
                value={row.name}
                onChange={(e) => setRow(i, { name: e.target.value })}
                className="col-span-2 row-start-1 flex-1 basis-32"
              />
              <Input
                placeholder={t('recipes.form.note')}
                aria-label={t('recipes.form.note')}
                value={row.note}
                onChange={(e) => setRow(i, { note: e.target.value })}
                className="col-span-3 flex-1 basis-24"
              />
              <label className="col-start-3 row-start-2 flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-(--accent)"
                  checked={row.toTaste}
                  onChange={(e) => setRow(i, { toTaste: e.target.checked })}
                />
                {t('recipes.form.toTaste')}
              </label>
              <Button
                variant="ghost"
                className="col-start-3 row-start-1 px-2"
                aria-label={t('recipes.form.removeIngredient')}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
              >
                ✕
              </Button>
            </div>
          ))}
          <Button onClick={() => setRows([...rows, emptyRow()])}>{t('recipes.form.addIngredient')}</Button>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="mb-1 font-semibold">{t('recipes.form.steps')}</legend>
          {steps.map((step, i) => (
            <div
              key={i}
              className="grid grid-cols-[1.5rem_repeat(3,minmax(0,1fr))_auto] gap-2 rounded-2xl bg-surface-high/60 p-2.5 sm:flex sm:flex-wrap sm:items-center sm:bg-transparent sm:p-0"
            >
              <span className="w-5 text-right text-sm text-muted">{i + 1}.</span>
              <Input
                placeholder={t('recipes.form.step')}
                aria-label={t('recipes.form.step')}
                value={step.text}
                onChange={(e) => setStep(i, { text: e.target.value })}
                className="col-span-3 flex-1 basis-56"
              />
              <Input
                inputMode="numeric"
                placeholder={t('recipes.form.stepMinutes')}
                aria-label={t('recipes.form.stepMinutes')}
                value={step.minutes}
                onChange={(e) => setStep(i, { minutes: e.target.value })}
                className="col-start-2 w-full sm:w-16"
              />
              <Input
                inputMode="numeric"
                placeholder={t('recipes.form.stepTemperature')}
                aria-label={t('recipes.form.stepTemperature')}
                value={step.temperature}
                onChange={(e) => setStep(i, { temperature: e.target.value })}
                className="w-full sm:w-16"
              />
              <Input
                placeholder={t('recipes.form.stepAppliance')}
                aria-label={t('recipes.form.stepAppliance')}
                value={step.appliance}
                onChange={(e) => setStep(i, { appliance: e.target.value })}
                className="w-full sm:w-32"
              />
              <Button
                variant="ghost"
                className="px-2"
                aria-label={t('recipes.form.removeStep')}
                onClick={() => setSteps(steps.filter((_, j) => j !== i))}
              >
                ✕
              </Button>
            </div>
          ))}
          <Button onClick={() => setSteps([...steps, emptyStep()])}>{t('recipes.form.addStep')}</Button>
        </fieldset>

        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={pending}>
            {t('recipes.form.save')}
          </Button>
          <Button onClick={() => onDone(recipe?.id)}>{t('recipes.form.cancel')}</Button>
        </div>
      </form>
    </Card>
  );
}
