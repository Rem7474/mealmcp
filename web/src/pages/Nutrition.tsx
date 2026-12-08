import { Barcode } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { api, useAction } from '../api';
import { formatNumber } from '../format';
import { type MessageKey, useI18n, useT } from '../i18n';
import type { CatalogLookup, HouseholdSettings, NutrientValues, NutritionHit, Product, RecipeNutritionInfo } from '../types';
import { Badge, Button, Input } from '../ui';
import { CameraScan, canScan, cleanCode, isCode } from './Scan';
import { parseQty } from './shared';

/** The nutrition module is optional (household setting): nothing here shows or calls out until it is on. */
export function useNutritionEnabled(): boolean {
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<HouseholdSettings>('/settings') });
  return !!data?.nutrition?.enabled;
}

const summary = (v: NutrientValues) =>
  [
    `${Math.round(v.kcal ?? 0)} kcal`,
    v.protein !== undefined ? `P ${v.protein}` : null,
    v.carbs !== undefined ? `G ${v.carbs}` : null,
    v.fat !== undefined ? `L ${v.fat}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

// Recipes already tried this session, so a product Open Food Facts does not know is not searched again on every visit.
const autofilled = new Set<number>();

/** Calories and macros of a recipe, per serving, with how many ingredients had values. Missing values are looked up by themselves. */
export function RecipeNutrition({ id }: { id: number }) {
  const t = useT();
  const on = useNutritionEnabled();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['recipe', id, 'nutrition'],
    enabled: on,
    queryFn: () => api.get<RecipeNutritionInfo>(`/recipes/${id}/nutrition`),
  });
  const [looking, setLooking] = useState(false);
  const incomplete = !!data && data.coverage.missing.length > 0;
  useEffect(() => {
    if (!on || !incomplete || autofilled.has(id)) return;
    autofilled.add(id);
    setLooking(true);
    api
      .post<{ filled: number }>(`/recipes/${id}/nutrition/autofill`, {})
      .then((r) =>
        r.filled > 0
          ? queryClient
              .invalidateQueries({ queryKey: ['recipe', id, 'nutrition'] })
              .then(() => queryClient.invalidateQueries({ queryKey: ['products'] }))
          : undefined,
      )
      .catch(() => undefined)
      .finally(() => setLooking(false));
  }, [on, incomplete, id, queryClient]);
  if (!on || !data) return null;
  const { perServing: p, coverage } = data;
  const noWeight = coverage.noWeight.length > 0 && (
    <p className="mt-1 text-muted">{t('nutrition.noWeight', { names: coverage.noWeight.join(', ') })}</p>
  );
  const lowerBound = incomplete || coverage.noWeight.length > 0;
  return (
    <div className="mt-2 text-sm">
      {coverage.covered === 0 ? (
        <>
          {(looking || coverage.missing.length > 0 || !noWeight) && (
            <p className="text-muted">{looking ? t('nutrition.looking') : t('nutrition.none')}</p>
          )}
          {noWeight}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted">{t('nutrition.perServing')}</span>
            <Badge tone="accent">
              {lowerBound && '≥ '}
              {Math.round(p.kcal)} kcal
            </Badge>
            <Badge>
              {t('nutrition.protein')} {formatNumber(p.protein ?? 0)} g
            </Badge>
            <Badge>
              {t('nutrition.carbs')} {formatNumber(p.carbs ?? 0)} g
            </Badge>
            <Badge>
              {t('nutrition.fat')} {formatNumber(p.fat ?? 0)} g
            </Badge>
            <Badge>
              {t('nutrition.fiber')} {formatNumber(p.fiber ?? 0)} g
            </Badge>
          </div>
          {looking && incomplete && <p className="mt-1 text-muted">{t('nutrition.looking')}</p>}
          {(lowerBound || coverage.estimated.length > 0) && (
            <details className="mt-1 text-muted">
              <summary className="cursor-pointer">ⓘ {t('nutrition.details')}</summary>
              {incomplete && !looking && <p className="mt-1">{t('nutrition.incomplete', { names: coverage.missing.join(', ') })}</p>}
              {noWeight}
              {coverage.estimated.length > 0 && (
                <p className="mt-1">{t('nutrition.estimated', { names: coverage.estimated.join(', ') })}</p>
              )}
            </details>
          )}
        </>
      )}
    </div>
  );
}

const toManual = (v?: NutrientValues | null) => ({
  kcal: v?.kcal !== undefined ? String(v.kcal) : '',
  protein: v?.protein !== undefined ? String(v.protein) : '',
  carbs: v?.carbs !== undefined ? String(v.carbs) : '',
  sugars: v?.sugars !== undefined ? String(v.sugars) : '',
  fat: v?.fat !== undefined ? String(v.fat) : '',
  saturatedFat: v?.saturatedFat !== undefined ? String(v.saturatedFat) : '',
  fiber: v?.fiber !== undefined ? String(v.fiber) : '',
  salt: v?.salt !== undefined ? String(v.salt) : '',
});

/** Per-product values: looked up on Open Food Facts (only the product name is sent) or typed by hand. Shown in the product sheet. */
export function ProductEditor({ product, onDone }: { product: Product; onDone?: () => void }) {
  const { t, lang } = useI18n();
  const { run, pending } = useAction();
  const [query, setQuery] = useState(product.name);
  const [hits, setHits] = useState<NutritionHit[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [nutrition, setNutrition] = useState(product.nutrition);
  const [manual, setManual] = useState(() => toManual(product.nutrition?.per100));

  const nutritionKey = JSON.stringify(product.nutrition ?? null);
  useEffect(() => {
    const next = nutritionKey === 'null' ? null : (JSON.parse(nutritionKey) as Product['nutrition']);
    setNutrition(next);
    setManual(toManual(next?.per100));
  }, [nutritionKey]);

  const lookupCode = async (raw: string) => {
    const code = cleanCode(raw);
    if (!isCode(code)) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.get<CatalogLookup>(`/catalog/products/${encodeURIComponent(code)}?lang=${lang}&refresh=true`);
      setHits(res.hit?.per100 ? [{ code: res.hit.code, name: res.hit.name, brands: res.hit.brands, per100: res.hit.per100 }] : []);
    } catch (err) {
      setHits(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const search = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = cleanCode(query);
    if (cleaned === query.trim() && isCode(cleaned)) {
      await lookupCode(cleaned);
      return;
    }
    setBusy(true);
    setError('');
    try {
      setHits(await api.get<NutritionHit[]>(`/nutrition/search?query=${encodeURIComponent(query)}`));
    } catch (err) {
      setHits(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const save = async (body: Record<string, unknown>) => {
    setError('');
    try {
      const updated = await run(() => api.put<Product>(`/products/${product.id}/nutrition`, body));
      if (updated && typeof updated === 'object' && 'nutrition' in updated) {
        const next = (updated as Product).nutrition ?? null;
        setNutrition(next);
        setManual(toManual(next?.per100));
      }
      setHits(null);
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const saveManual = (e: FormEvent) => {
    e.preventDefault();
    const num = (v: string) => parseQty(v);
    const kcal = num(manual.kcal);
    if (kcal === undefined || Number.isNaN(kcal)) return;
    const per100: Record<string, number> = { kcal };
    for (const k of ['protein', 'carbs', 'sugars', 'fat', 'saturatedFat', 'fiber', 'salt'] as const) {
      const v = num(manual[k]);
      if (v !== undefined && !Number.isNaN(v)) per100[k] = v;
    }
    void save({ per100 });
  };

  return (
    <div className="mt-2 space-y-3 rounded-lg bg-ink/5 p-3">
      <p className="text-xs text-muted">
        {nutrition
          ? `${summary(nutrition.per100)} (${nutrition.source === 'openfoodfacts' ? (nutrition.label ?? 'Open Food Facts') : t('nutrition.manual')})`
          : t('nutrition.unset')}
      </p>
      {product.barcodes.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {product.barcodes.map((b) => (
            <Button key={b.code} compact disabled={busy || pending} onClick={() => void lookupCode(b.code)}>
              <Barcode size={14} />
              {t('nutrition.fromBarcode', { code: b.code })}
            </Button>
          ))}
        </div>
      )}
      {scanning && (
        <CameraScan
          onCode={(code) => {
            setScanning(false);
            setQuery(code);
            void lookupCode(code);
          }}
          onClose={() => setScanning(false)}
        />
      )}
      <form onSubmit={search} className="flex flex-wrap gap-2">
        <Input
          required
          minLength={2}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t('nutrition.searchAria', { name: product.name })}
          className="min-w-0 flex-1 basis-48"
        />
        {canScan() && !scanning && (
          <Button type="button" onClick={() => setScanning(true)} aria-label={t('stock.scan.start')}>
            <Barcode size={16} />
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {t('nutrition.search')}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {hits && hits.length === 0 && <p className="text-muted">{t('nutrition.noHits')}</p>}
      {hits && hits.length > 0 && (
        <ul className="space-y-1">
          {hits.map((h) => (
            <li key={h.code} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="min-w-40 flex-1">
                <div className="wrap-break-word">
                  {h.name}
                  {h.brands ? ` · ${h.brands}` : ''}
                </div>
                <div className="text-xs text-muted">{summary(h.per100)}</div>
              </div>
              <Button compact disabled={pending} onClick={() => void save({ code: h.code, lang })}>
                {t('nutrition.use')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={saveManual} className="space-y-2.5">
        <p className="text-xs font-medium text-muted">{t('nutrition.manualHelp')}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(['kcal', 'protein', 'carbs', 'sugars', 'fat', 'saturatedFat', 'fiber', 'salt'] as const).map((k) => {
            const label = k === 'kcal' ? 'kcal' : `${t(`nutrition.${k}` as MessageKey)} (g)`;
            return (
              <label key={k} className="block min-w-0">
                <span className="mb-1 block truncate text-xs text-muted" title={label}>
                  {label}
                </span>
                <Input
                  inputMode="decimal"
                  aria-label={t(`nutrition.${k}Aria` as MessageKey, { name: product.name })}
                  value={manual[k]}
                  onChange={(e) => setManual({ ...manual, [k]: e.target.value })}
                  className="h-9 w-full px-2.5 text-right text-sm tabular-nums"
                />
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" compact disabled={pending}>
            {t('nutrition.save')}
          </Button>
          {nutrition && (
            <Button type="button" variant="ghost" compact disabled={pending} onClick={() => void save({})}>
              {t('nutrition.clear')}
            </Button>
          )}
        </div>
      </form>
      <p className="text-xs text-muted">{t('nutrition.credit')}</p>
    </div>
  );
}
