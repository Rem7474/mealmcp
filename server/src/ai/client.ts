import type { z } from 'zod';
import type { LlmConfig } from '../config.js';
import { TooManyRequestsError } from '../domain/errors.js';
import { trimSlashes } from '../domain/names.js';

/** Something is wrong with the AI server or its answer. The message is safe to show; the cause goes to the logs. */
export class AiError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown,
    /** Set when asking again may work; `afterMs` is the delay the server asked for. */
    readonly retry?: { afterMs?: number },
  ) {
    super(message);
    this.name = 'AiError';
  }
}

/** `yes` and `no` come from the server; `unknown` is never treated as `no`. */
export type Capability = 'yes' | 'no' | 'unknown';

export interface ModelInfo {
  id: string;
  vision: Capability;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  /** Base64 data URLs (data:image/jpeg;base64,...), only for a vision model. */
  images?: string[];
}

type Fetch = typeof fetch;
type Sleep = (ms: number) => Promise<void>;

/** Waits between the tries of a chat request that failed for a passing reason. */
const RETRY_DELAYS_MS = [1000, 3000];
const MAX_RETRY_AFTER_MS = 10_000;
const PASSING_STATUS = new Set([429, 500, 502, 503, 504]);
const sleepFor: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The server root without the /v1 suffix, where the native (non OpenAI) endpoints of Ollama, LM Studio and llama.cpp live. */
const rootOf = (base: URL) => {
  const root = new URL(base);
  const path = trimSlashes(root.pathname);
  root.pathname = trimSlashes(path.endsWith('/v1') ? path.slice(0, -3) : path);
  return trimSlashes(root.href);
};

function unwrapFence(text: string): string {
  const start = text.indexOf('```');
  if (start < 0) return text;
  const end = text.indexOf('```', start + 3);
  if (end < 0) return text;
  return text
    .slice(start + 3, end)
    .replace(/^json\b/i, '')
    .trim();
}

/** A model can answer in a fenced block or add words around the JSON: take the first object or array. */
export function extractJson(text: string): unknown {
  const fenced = unwrapFence(text);
  const obj = fenced.indexOf('{');
  const arr = fenced.indexOf('[');
  // Prefer `{` when both appear (e.g. "Here is [1]: {...}"), unless `[` is clearly the outer JSON array before `{`.
  const start = obj >= 0 && (arr < 0 || obj < arr || !fenced.slice(arr + 1, obj).trim()) ? (arr >= 0 && arr < obj ? arr : obj) : arr;
  if (start < 0) throw new AiError('The model did not answer with JSON');
  const open = fenced[start];
  const close = open === '{' ? '}' : ']';
  const end = fenced.lastIndexOf(close);
  if (end <= start) throw new AiError('The model did not answer with JSON');
  try {
    return JSON.parse(fenced.slice(start, end + 1));
  } catch (err) {
    throw new AiError('The model answered with invalid JSON', err);
  }
}

/** Runs at most `max` jobs at once, the others wait their turn. */
function createQueue(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    // A long line of waiting jobs only means every one of them will time out: refuse early instead.
    if (running >= max && waiting.length >= max * 8) throw new TooManyRequestsError('The AI server is busy, try again in a moment');
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      return await job();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

export interface LlmTarget {
  baseUrl: URL;
  apiKey?: string;
  vision?: 'auto' | 'true' | 'false';
}

export const GEMINI_OPENAI_URL = new URL('https://generativelanguage.googleapis.com/v1beta/openai');

const GEMINI_EXCLUDED =
  /(embedding|imagen|veo|lyria|aqa|tts|audio|robotics|computer-use|learnlm|deep-research|nano-banana|live|transcribe|-image|decision|antigravity|genie|customtools)/i;
const GEMINI_PRIORITY = [
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemma-4-31b-it',
];

/** Google's /models endpoint prefixes ids with `models/`, whereas /chat/completions rejects that prefix with 404. */
export const normalizeGeminiModel = (id: string) => id.replace(/^models\//, '');

function sortGeminiModels(ids: string[]): string[] {
  const rank = (id: string) => {
    const idx = GEMINI_PRIORITY.indexOf(id);
    return idx >= 0 ? idx : GEMINI_PRIORITY.length;
  };
  return [...new Set(ids)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * One client for any OpenAI-compatible server (Ollama, LM Studio, llama.cpp, Google Gemini...).
 * The address comes from the server's own configuration or a fixed provider preset, never an arbitrary user URL.
 */
export function createLlmClient(config: LlmConfig, fetchImpl: Fetch = fetch, sleep: Sleep = sleepFor) {
  const queue = createQueue(config.maxConcurrent);
  const busy = new Set<number>();
  const modelCache = new Map<string, { at: number; models: ModelInfo[] }>();

  const buildClient = (target: { baseUrl: URL | null; apiKey?: string; vision: 'auto' | 'true' | 'false' }) => {
    const base = target.baseUrl;
    const baseHref = base ? trimSlashes(base.href) : '';
    const cacheKey = `${baseHref}|${target.apiKey ? target.apiKey.slice(-6) : ''}`;

    const call = async (url: string, init: RequestInit = {}): Promise<unknown> => {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        ...(target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {}),
      };
      let res: Response;
      try {
        res = await fetchImpl(url, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(config.timeoutMs) });
      } catch (err) {
        const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        // A timeout is not retried: the person has already waited long enough.
        if (timedOut) throw new AiError('The AI server took too long to answer', err);
        throw new AiError('The AI server cannot be reached', err, {});
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        const seconds = Number(res.headers.get('retry-after'));
        throw new AiError(
          `The AI server answered with an error (${res.status})`,
          detail ? detail.slice(0, 300) : undefined,
          PASSING_STATUS.has(res.status) ? { afterMs: seconds > 0 ? seconds * 1000 : undefined } : undefined,
        );
      }
      try {
        return await res.json();
      } catch (err) {
        throw new AiError('The AI server answered with something that is not JSON', err);
      }
    };

    /** Tries again after a passing failure, unless the server asks for a longer wait than a person would sit through. */
    const withRetry = async <T>(job: () => Promise<T>): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await job();
        } catch (err) {
          const delay = RETRY_DELAYS_MS[attempt];
          if (delay === undefined || !(err instanceof AiError) || !err.retry) throw err;
          const wait = err.retry.afterMs ?? delay;
          if (wait > MAX_RETRY_AFTER_MS) throw err;
          await sleep(wait);
        }
      }
    };

    const runChat = (args: { household: number; model: string; messages: ChatMessage[]; json?: boolean }): Promise<string> =>
      // The wait between two tries is spent outside the queue, so it does not hold a slot other households need.
      withRetry(() =>
        queue(async () => {
          const model = base?.hostname === GEMINI_OPENAI_URL.hostname ? normalizeGeminiModel(args.model) : args.model;
          const body = {
            model,
            stream: false,
            temperature: 0.2,
            ...(args.json ? { response_format: { type: 'json_object' } } : {}),
            messages: args.messages.map((m) => ({
              role: m.role,
              content: m.images?.length
                ? [{ type: 'text', text: m.content }, ...m.images.map((url) => ({ type: 'image_url', image_url: { url } }))]
                : m.content,
            })),
          };
          const out = await call(`${baseHref}/chat/completions`, { method: 'POST', body: JSON.stringify(body) });
          const content =
            isRecord(out) && Array.isArray(out.choices) && isRecord(out.choices[0]) && isRecord(out.choices[0].message)
              ? out.choices[0].message.content
              : undefined;
          if (typeof content !== 'string' || content.trim() === '') throw new AiError('The model gave an empty answer', undefined, {});
          return content;
        }),
      );

    const client = {
      get enabled() {
        return base !== null;
      },
      get config() {
        return config;
      },

      /** Creates a scoped client for a specific provider target (e.g. household Gemini key) sharing queue and concurrency limits. */
      withTarget(next: LlmTarget) {
        return buildClient({ baseUrl: next.baseUrl, apiKey: next.apiKey, vision: next.vision ?? 'auto' });
      },

      /** Model ids the server lists (`GET /v1/models`). */
      async listIds(): Promise<string[]> {
        if (!base) throw new AiError('The AI server is not configured');
        const body = await call(`${baseHref}/models`);
        const data = isRecord(body) && Array.isArray(body.data) ? body.data : [];
        const raw = data.flatMap((m) => (isRecord(m) && typeof m.id === 'string' ? [m.id] : []));
        if (base.hostname === GEMINI_OPENAI_URL.hostname) {
          const chatOnly = raw.map(normalizeGeminiModel).filter((id) => /^(gemini|gemma)-/i.test(id) && !GEMINI_EXCLUDED.test(id));
          return sortGeminiModels(chatOnly);
        }
        return raw;
      },

      /**
       * Whether a model reads images. Each server family reports it in its own place; anything not recognised is
       * `unknown`, and `LLM_VISION` overrides what was found.
       */
      async visionOf(model: string): Promise<Capability> {
        if (target.vision === 'true') return 'yes';
        if (target.vision === 'false') return 'no';
        if (!base) return 'unknown';
        // Google Gemini multimodal models natively support vision.
        if (base.hostname === GEMINI_OPENAI_URL.hostname) {
          return /gemini/i.test(model) ? 'yes' : 'unknown';
        }
        const root = rootOf(base);
        // Ollama: POST /api/show lists capabilities (completion, vision, tools...).
        try {
          const shown = await call(`${root}/api/show`, { method: 'POST', body: JSON.stringify({ model }) });
          if (isRecord(shown) && Array.isArray(shown.capabilities)) return shown.capabilities.includes('vision') ? 'yes' : 'no';
        } catch {
          /* not Ollama */
        }
        // LM Studio: GET /api/v0/models gives each model a type (llm, vlm, embeddings).
        try {
          const listed = await call(`${root}/api/v0/models`);
          const entries = isRecord(listed) && Array.isArray(listed.data) ? listed.data : [];
          const entry = entries.find((m) => isRecord(m) && m.id === model);
          if (isRecord(entry) && typeof entry.type === 'string') return entry.type === 'vlm' ? 'yes' : 'no';
        } catch {
          /* not LM Studio */
        }
        // llama.cpp serves one model and reports its modalities on /props.
        try {
          const props = await call(`${root}/props`);
          if (isRecord(props) && isRecord(props.modalities) && typeof props.modalities.vision === 'boolean')
            return props.modalities.vision ? 'yes' : 'no';
        } catch {
          /* not llama.cpp */
        }
        return 'unknown';
      },

      async models(): Promise<ModelInfo[]> {
        const ids = await client.listIds();
        return Promise.all(ids.map(async (id) => ({ id, vision: await client.visionOf(id) })));
      },

      /** The same list, kept for a short while: the settings screen and the status check ask often. */
      async cachedModels(ttlMs = 30_000): Promise<ModelInfo[]> {
        const hit = modelCache.get(cacheKey);
        if (hit && Date.now() - hit.at < ttlMs) return hit.models;
        const models = await client.models();
        modelCache.set(cacheKey, { at: Date.now(), models });
        return models;
      },

      /**
       * One chat completion. A household runs one job at a time and the server runs `maxConcurrent` in all, because local
       * inference is expensive.
       */
      async chat(args: { household: number; model: string; messages: ChatMessage[]; json?: boolean }): Promise<string> {
        if (!base) throw new AiError('The AI server is not configured');
        if (busy.has(args.household)) throw new TooManyRequestsError('An AI request is already running for your household');
        busy.add(args.household);
        try {
          return await runChat(args);
        } finally {
          busy.delete(args.household);
        }
      },

      /**
       * Asks for JSON and checks it against a schema. A model that does not honour JSON mode, or that gets a field wrong,
       * gets one more try with the problem spelled out; after that the caller gets an error, never half-valid data.
       */
      async json<S extends z.ZodType>(
        args: { household: number; model: string; messages: ChatMessage[] },
        schema: S,
        /** Used for the last attempt: what `schema` sends back to the model can be settled for there. */
        lastSchema: S = schema,
      ): Promise<z.output<S>> {
        if (!base) throw new AiError('The AI server is not configured');
        if (busy.has(args.household)) throw new TooManyRequestsError('An AI request is already running for your household');
        busy.add(args.household);
        try {
          let messages = args.messages;
          let lastProblem = '';
          for (let attempt = 0; attempt < 2; attempt++) {
            const text = await runChat({ ...args, messages, json: true });
            try {
              const parsed = (attempt === 0 ? schema : lastSchema).safeParse(extractJson(text));
              if (parsed.success) return parsed.data;
              lastProblem = parsed.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
            } catch (err) {
              if (!(err instanceof AiError)) throw err;
              lastProblem = err.message;
            }
            messages = [
              ...args.messages,
              { role: 'assistant', content: text.slice(0, 4000) },
              { role: 'user', content: `That answer was not valid (${lastProblem}). Answer again with only the corrected JSON.` },
            ];
          }
          throw new AiError(`The model did not give a usable answer (${lastProblem})`);
        } finally {
          busy.delete(args.household);
        }
      },
    };
    return client;
  };

  return buildClient({ baseUrl: config.baseUrl, apiKey: config.apiKey, vision: config.vision });
}

export type LlmClient = ReturnType<typeof createLlmClient>;
