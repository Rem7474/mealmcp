import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { households } from '../db/schema.js';
import { NotFoundError } from '../domain/errors.js';
import { type HouseholdSettings, parseSettings } from '../domain/settings.js';

/** Household preferences (default servings, which meals are planned on which days). */
export function createSettingsService(db: Db, hid: number) {
  const raw = (): HouseholdSettings => {
    const row = db.select({ settings: households.settings }).from(households).where(eq(households.id, hid)).get();
    if (!row) throw new NotFoundError('Household', hid);
    return parseSettings(row.settings);
  };

  /** Strips private secrets (such as a household AI API key) before exposing settings anywhere. */
  const sanitize = (s: HouseholdSettings): HouseholdSettings => {
    if (!s.ai || s.ai.apiKey === undefined) return s;
    const { apiKey: _secret, ...restAi } = s.ai;
    return { ...s, ai: restAi };
  };

  const svc = {
    get(): HouseholdSettings {
      return sanitize(raw());
    },

    /** Internal accessor for the household's own AI API key; never exposed by `get()`. */
    getAiApiKey(): string | undefined {
      return raw().ai?.apiKey;
    },

    /** Merges the given fields into the current settings; `plannedMeals` replaces the whole pattern when given. */
    set(patch: HouseholdSettings): HouseholdSettings {
      const current = raw();
      const nextAi =
        patch.ai !== undefined
          ? {
              ...(current.ai?.apiKey && patch.ai.apiKey === undefined ? { apiKey: current.ai.apiKey } : {}),
              ...patch.ai,
            }
          : current.ai;
      const next: HouseholdSettings = { ...current, ...patch, ...(nextAi !== undefined ? { ai: nextAi } : {}) };
      db.update(households)
        .set({ settings: JSON.stringify(next) })
        .where(eq(households.id, hid))
        .run();
      return sanitize(next);
    },

    /** Updates or clears the household AI secret key directly (used only by the owner AI settings route). */
    setAiApiKey(apiKey: string | null): void {
      const current = raw();
      const nextAi = { ...(current.ai ?? {}) };
      if (apiKey === null) delete nextAi.apiKey;
      else nextAi.apiKey = apiKey;
      const next: HouseholdSettings = { ...current, ai: nextAi };
      db.update(households)
        .set({ settings: JSON.stringify(next) })
        .where(eq(households.id, hid))
        .run();
    },
  };
  return svc;
}

export type SettingsService = ReturnType<typeof createSettingsService>;
