import { z } from 'zod';
import { AiError, type Capability, GEMINI_OPENAI_URL, type LlmClient, type ModelInfo, normalizeGeminiModel } from '../ai/client.js';
import { ValidationError } from '../domain/errors.js';
import type { SettingsService } from './settings.js';

/** A 1x1 PNG: enough to learn whether the server accepts an image at all. */
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export type AiProvider = 'server' | 'gemini';

export const aiModelChoice = z.object({
  model: z.string().trim().min(1).max(200).nullable().optional(),
  visionModel: z.string().trim().min(1).max(200).nullable().optional(),
});

export const aiProviderConfig = z.object({
  provider: z.enum(['server', 'gemini']).nullable().optional(),
  apiKey: z.string().trim().min(1).max(500).nullable().optional(),
});

export interface AiStatus {
  /** Either the server has LLM_BASE_URL or this household configured Gemini. */
  enabled: boolean;
  /** True when the deployer configured LLM_BASE_URL on the server. */
  serverConfigured: boolean;
  /** Active provider for this household, or null when AI is off. */
  provider: AiProvider | null;
  /** Whether the household has saved its own Gemini API key (the key itself is never returned). */
  hasApiKey: boolean;
  /** The server answered the last model listing. */
  reachable: boolean;
  textModel: string | null;
  /** The model used for images, when there is one. */
  visionModel: string | null;
  /** Can this household use free text with a model? */
  text: boolean;
  /** Can it send images? `unknown` is shown as possible and left to the test. */
  vision: Capability;
}

const GEMINI_PREFERRED = [
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-2.5-flash',
];

function pickDefaultGeminiModel(models: ModelInfo[]): string | null {
  for (const candidate of GEMINI_PREFERRED) {
    const exact = models.find((m) => m.id === candidate);
    if (exact) return exact.id;
  }
  const flash = models.find((m) => /gemini.*flash/i.test(m.id));
  if (flash) return flash.id;
  const anyGemini = models.find((m) => /gemini/i.test(m.id));
  return anyGemini?.id ?? models[0]?.id ?? null;
}

/**
 * What the household can do with AI: either the deployer's local OpenAI-compatible server (`LLM_BASE_URL`)
 * or the household owner's own Google Gemini API key (BYOK).
 */
export function createAiService(llm: LlmClient, settings: SettingsService, household: number) {
  const activeProvider = (): AiProvider | null => {
    const ai = settings.get().ai ?? {};
    const hasKey = Boolean(settings.getAiApiKey());
    if (ai.provider === 'gemini') return hasKey ? 'gemini' : null;
    if (ai.provider === 'server') return llm.enabled ? 'server' : null;
    if (llm.enabled) return 'server';
    if (hasKey) return 'gemini';
    return null;
  };

  const activeClient = (): LlmClient => {
    if (activeProvider() === 'gemini') {
      const apiKey = settings.getAiApiKey();
      return llm.withTarget({ baseUrl: GEMINI_OPENAI_URL, apiKey, vision: 'auto' });
    }
    return llm;
  };

  const chosen = (provider: AiProvider | null) => {
    const ai = settings.get().ai ?? {};
    const defaults = provider === 'server' ? llm.config : { model: undefined, visionModel: undefined };
    const clean = (id: string | null) => (id && provider === 'gemini' ? normalizeGeminiModel(id) : id);
    const textModel = clean(ai.model ?? defaults.model ?? null);
    return { textModel, visionModel: clean(ai.visionModel ?? defaults.visionModel ?? null) };
  };

  const svc = {
    /** Effective LLM client for this household (server default or household Gemini BYOK). */
    client(): LlmClient {
      return activeClient();
    },

    /** A pure read apart from the (cached) call to the model server. Never throws: a down server is a status. */
    async status(): Promise<AiStatus> {
      const provider = activeProvider();
      const hasApiKey = Boolean(settings.getAiApiKey());
      const { textModel, visionModel } = chosen(provider);
      const off: AiStatus = {
        enabled: false,
        serverConfigured: llm.enabled,
        provider,
        hasApiKey,
        reachable: false,
        textModel,
        visionModel,
        text: false,
        vision: 'no',
      };
      if (!provider) return off;
      const client = activeClient();
      let models: ModelInfo[];
      try {
        models = await client.cachedModels();
      } catch {
        return { ...off, enabled: true };
      }
      const effectiveTextModel = textModel ?? (provider === 'gemini' ? pickDefaultGeminiModel(models) : null);
      const has = (id: string | null) => id !== null && models.some((m) => m.id === id);
      const text = has(effectiveTextModel);
      const visionId = visionModel ?? effectiveTextModel;
      const vision: Capability = !has(visionId) ? 'no' : (models.find((m) => m.id === visionId)?.vision ?? 'unknown');
      return {
        enabled: true,
        serverConfigured: llm.enabled,
        provider,
        hasApiKey,
        reachable: true,
        textModel: effectiveTextModel,
        visionModel: visionModel ?? null,
        text,
        vision,
      };
    },

    async models(): Promise<ModelInfo[]> {
      return activeProvider() ? activeClient().cachedModels() : [];
    },

    /** The owner configures the provider (server default or Google Gemini BYOK) and API key. */
    async configure(input: z.input<typeof aiProviderConfig>) {
      const patch = aiProviderConfig.parse(input);
      if (patch.apiKey !== undefined) {
        settings.setAiApiKey(patch.apiKey);
      }
      const current = settings.get().ai ?? {};
      const next = { ...current };
      const providerChanged = patch.provider !== undefined && patch.provider !== current.provider;
      if (patch.provider === null) delete next.provider;
      else if (patch.provider !== undefined) next.provider = patch.provider;
      // Clear model selections when switching provider so stale model ids do not linger.
      if (providerChanged) {
        delete next.model;
        delete next.visionModel;
      }
      settings.set({ ai: next });
      return svc.status();
    },

    /** The owner picks from what the server lists: a typed name is refused. `null` clears a choice. */
    async choose(input: z.input<typeof aiModelChoice>) {
      const pick = aiModelChoice.parse(input);
      const client = activeClient();
      const listed = await client.cachedModels().catch(() => {
        throw new ValidationError('The AI server cannot be reached, so models cannot be listed');
      });
      for (const name of [pick.model, pick.visionModel])
        if (name && !listed.some((m) => m.id === name)) throw new ValidationError('That model is not offered by the AI server');
      const current = settings.get().ai ?? {};
      const next = { ...current };
      if (pick.model === null) delete next.model;
      else if (pick.model !== undefined) next.model = pick.model;
      if (pick.visionModel === null) delete next.visionModel;
      else if (pick.visionModel !== undefined) next.visionModel = pick.visionModel;
      settings.set({ ai: next });
      return svc.status();
    },

    /** A real round trip: model present, valid JSON back, and an image accepted when vision is claimed. */
    async test(log?: { warn: (message: string, fields?: Record<string, unknown>) => void }) {
      const st = await svc.status();
      const { textModel, visionModel } = st;
      const result = { reachable: false, model: false, json: false, vision: 'skipped' as 'skipped' | 'ok' | 'failed' };
      if (!st.enabled || !textModel) return result;
      const client = activeClient();
      try {
        const ids = await client.listIds();
        result.reachable = true;
        result.model = ids.includes(textModel);
        if (!result.model) return result;
        const answer = await client.json(
          {
            household,
            model: textModel,
            messages: [{ role: 'user', content: 'Reply with the JSON object {"ok": true} and nothing else.' }],
          },
          z.object({ ok: z.boolean() }),
        );
        result.json = answer.ok;
      } catch (err) {
        log?.warn('AI test failed', { err: err instanceof AiError ? (err.cause ?? err) : err });
        return result;
      }
      const imageModel = visionModel ?? textModel;
      if ((await client.visionOf(imageModel)) !== 'no') {
        try {
          await client.chat({
            household,
            model: imageModel,
            messages: [{ role: 'user', content: 'What colour is this image? Answer in one word.', images: [TINY_PNG] }],
          });
          result.vision = 'ok';
        } catch (err) {
          log?.warn('AI vision test failed', { err: err instanceof AiError ? (err.cause ?? err) : err });
          result.vision = 'failed';
        }
      }
      return result;
    },
  };
  return svc;
}

export type AiService = ReturnType<typeof createAiService>;
