import { ArrowCounterClockwise, Camera, Check, Microphone, PaperPlaneRight, Stop, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { api, useAction } from '../api';
import { localizeError, type MessageKey, useI18n, useT } from '../i18n';
import type { AiAction } from '../types';
import { Badge, Button, Sheet } from '../ui';
import { useAiStatus } from './AiCard';

type Screen = 'planning' | 'recipes' | 'stock' | 'shopping';
export type ChatScreen = 'home' | Screen | 'budget';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  hasImage?: boolean;
  suggest?: Screen[];
  actions?: AiAction[];
  applied?: number[];
}

interface SpeechRecognitionEventLike {
  results: { [index: number]: { [index: number]: { transcript: string } }; length: number };
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const TABS = { planning: 'tab.planning', recipes: 'tab.recipes', stock: 'tab.stock', shopping: 'tab.shopping' } as const;
const KEEP = 12;
const STORAGE_KEY = 'mealmcp.assistant.turns';

const QUICK_PROMPTS: Record<ChatScreen, MessageKey[]> = {
  home: ['assistant.quick.cookTonight', 'assistant.quick.expiring', 'assistant.quick.planEmpty'],
  stock: ['assistant.quick.expiring', 'assistant.quick.cookTonight', 'assistant.quick.consume'],
  planning: ['assistant.quick.planEmpty', 'assistant.quick.cookTonight', 'assistant.quick.expiring'],
  shopping: ['assistant.quick.addShopping', 'assistant.quick.expiring', 'assistant.quick.cookTonight'],
  recipes: ['assistant.quick.cookTonight', 'assistant.quick.quickMeal', 'assistant.quick.expiring'],
  budget: ['assistant.quick.budget', 'assistant.quick.expiring', 'assistant.quick.cookTonight'],
};

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function loadTurns(): Turn[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-KEEP) : [];
  } catch {
    return [];
  }
}

function saveTurns(turns: Turn[]) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(turns.slice(-KEEP)));
  } catch {
    /* ignore storage quota errors */
  }
}

/** Resizes a chosen image to keep mobile uploads fast and well within the server's 1 MB JSON limit. */
async function compressImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid image')));
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.readAsDataURL(file);
  });
  if (typeof Image === 'undefined' || typeof document === 'undefined') return dataUrl;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = dataUrl;
    });
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/jpeg', 0.78);
    return out.startsWith('data:image/') ? out : dataUrl;
  } catch {
    return dataUrl;
  }
}

function actionDetails(action: AiAction, t: ReturnType<typeof useT>): string {
  const meal = (mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack') => t(`meal.${mealType}`);
  switch (action.type) {
    case 'shopping.add':
    case 'stock.add':
      return action.items
        .map((i) => [i.quantity != null ? `${i.quantity}${i.unit ? ` ${i.unit}` : ''}` : null, i.name].filter(Boolean).join(' '))
        .join(', ');
    case 'shopping.remove':
      return t('assistant.action.shoppingRemove', { name: action.name ?? `#${action.id ?? ''}` });
    case 'shopping.generate':
      return t('assistant.action.shoppingGenerate', { from: action.from, to: action.to });
    case 'stock.consume':
      return `${action.quantity}${action.unit ? ` ${action.unit}` : ''} ${action.name}`;
    case 'stock.open':
      return [t('assistant.action.openPack', { name: action.name ?? `#${action.id ?? ''}` }), action.openedOn ?? null]
        .filter(Boolean)
        .join(' · ');
    case 'stock.update':
      return [action.name ?? `#${action.id ?? ''}`, action.quantity != null ? `${action.quantity}` : null, action.expiresOn ?? null]
        .filter(Boolean)
        .join(' · ');
    case 'stock.freeze':
      return t(action.action === 'thaw' ? 'assistant.action.thaw' : 'assistant.action.freeze', {
        name: action.name ?? `#${action.id ?? ''}`,
      });
    case 'stock.discard':
      return t('assistant.action.discard', { name: action.name ?? `#${action.id ?? ''}` });
    case 'plan.add':
      return [action.date, meal(action.mealType), action.title ?? null, action.replace ? t('assistant.action.replace') : null]
        .filter(Boolean)
        .join(' · ');
    case 'plan.update':
      return [t('assistant.action.moveMeal', { id: action.id }), action.date ?? null, action.mealType ? meal(action.mealType) : null]
        .filter(Boolean)
        .join(' · ');
    case 'plan.remove':
      return t('assistant.action.removeMeal', { id: action.id });
    case 'plan.cook':
      return t('assistant.action.cookMeal', { id: action.id });
    case 'recipe.create': {
      const plans = [...(action.plan ? [action.plan] : []), ...(action.morePlans ?? [])];
      return [
        plans.map((p) => `${p.date} · ${meal(p.mealType)}`).join(', ') || action.name,
        t('assistant.action.recipeIngredients', { count: action.ingredients.length }),
        plans.some((p) => p.replace) ? t('assistant.action.replace') : null,
      ]
        .filter(Boolean)
        .join(' · ');
    }
  }
}

/**
 * Mobile-first AI assistant: answers from the household's data, accepts voice dictation and photos,
 * and proposes 1-tap Action Cards that execute only when the user confirms them.
 */
export function Assistant({ onClose, screen = 'home' }: { onClose: () => void; screen?: ChatScreen }) {
  const t = useT();
  const { lang } = useI18n();
  const { data: ai } = useAiStatus();
  const { run } = useAction();
  const [turns, setTurns] = useState<Turn[]>(loadTurns);
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [unanswered, setUnanswered] = useState<{ image: string | null } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const speechRef = useRef<SpeechRecognitionLike | null>(null);

  const canVoice = getSpeechCtor() !== null;
  const canVision = ai ? ai.vision !== 'no' : false;

  useEffect(() => {
    saveTurns(turns);
  }, [turns]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [turns.length, waiting]);

  useEffect(() => () => speechRef.current?.stop(), []);

  const send = async (overrideText?: string) => {
    const question = (overrideText ?? text).trim() || (image ? t('assistant.photoDefaultPrompt') : '');
    if (!question || waiting) return;
    const attached = image;
    const next: Turn[] = [...turns, { role: 'user', content: question, ...(attached ? { hasImage: true } : {}) }];
    setTurns(next);
    if (!overrideText) setText('');
    setImage(null);
    await ask(next, attached);
  };

  /** Asks for the answer to the last question of `next`; also used to try again without repeating the question. */
  const ask = async (next: Turn[], attached: string | null) => {
    setFailed(null);
    setUnanswered(null);
    setWaiting(true);
    try {
      const messages = next.slice(-KEEP).map((turn) => {
        if (turn.role !== 'assistant' || !turn.applied?.length || !turn.actions?.length) {
          return { role: turn.role, content: turn.content };
        }
        const doneLabels = turn.applied.map((idx) => turn.actions?.[idx]?.label).filter((l): l is string => Boolean(l));
        const suffix = doneLabels.length ? `\n[Applied: ${doneLabels.join('; ')}]` : '';
        return { role: turn.role, content: `${turn.content}${suffix}`.slice(0, 2000) };
      });
      const payload: { messages: { role: string; content: string }[]; screen?: ChatScreen; image?: string } = {
        messages,
        ...(screen !== 'home' ? { screen } : {}),
        ...(attached ? { image: attached } : {}),
      };
      const answer = await api.post<{ reply: string; suggest?: Screen[]; actions?: AiAction[] }>('/ai/chat', payload);
      setTurns([
        ...next,
        {
          role: 'assistant',
          content: answer.reply,
          suggest: answer.suggest ?? [],
          actions: answer.actions ?? [],
          applied: [],
        },
      ]);
    } catch (err) {
      setFailed(localizeError(t, err instanceof Error ? err.message : t('assistant.failed')));
      setUnanswered({ image: attached });
    } finally {
      setWaiting(false);
    }
  };

  const applyAction = async (turnIdx: number, actionIdx: number, action: AiAction) => {
    const key = `${turnIdx}:${actionIdx}`;
    setApplying(key);
    setFailed(null);
    setUnanswered(null);
    try {
      await run(() => api.post('/ai/actions/execute', action));
      setTurns((prev) =>
        prev.map((turn, idx) => (idx === turnIdx ? { ...turn, applied: [...new Set([...(turn.applied ?? []), actionIdx])] } : turn)),
      );
    } catch (err) {
      setFailed(localizeError(t, err instanceof Error ? err.message : t('assistant.actionFailed')));
    } finally {
      setApplying(null);
    }
  };

  const toggleVoice = () => {
    if (listening) {
      speechRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = lang === 'fr' ? 'fr-FR' : 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const spoken = e.results[0]?.[0]?.transcript?.trim();
      if (spoken) setText((prev) => (prev ? `${prev} ${spoken}` : spoken));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    speechRef.current = rec;
    setListening(true);
    rec.start();
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setFailed(null);
    try {
      setImage(await compressImage(file));
    } catch {
      setFailed(t('assistant.photoFailed'));
    }
  };

  const clearChat = () => {
    setTurns([]);
    setFailed(null);
    setUnanswered(null);
    saveTurns([]);
  };

  const prompts = QUICK_PROMPTS[screen] ?? QUICK_PROMPTS.home;

  const composer = (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {image && (
        <div className="flex items-center gap-2 rounded-xl bg-surface-high px-2.5 py-2">
          <img src={image} alt={t('assistant.photoAttached')} className="size-11 rounded-lg object-cover ring-1 ring-line" />
          <span className="min-w-0 flex-1 truncate text-xs text-muted">{t('assistant.photoReady')}</span>
          <button
            type="button"
            aria-label={t('assistant.photoRemove')}
            onClick={() => setImage(null)}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full bg-surface text-muted hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div className="rounded-2xl border-2 border-line bg-surface-high p-2 transition-colors focus-within:border-accent focus-within:bg-surface">
        <textarea
          aria-label={t('assistant.ask')}
          placeholder={t('assistant.placeholder')}
          className="block max-h-36 min-h-11 w-full resize-none bg-transparent px-1.5 py-1 text-base text-ink placeholder:text-muted focus:outline-none sm:text-sm"
          maxLength={2000}
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="mt-1 flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1">
            {canVision && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  className="hidden"
                  aria-label={t('assistant.photo')}
                  onChange={(e) => {
                    void pickPhoto(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  compact
                  variant="ghost"
                  aria-label={t('assistant.photo')}
                  title={t('assistant.photo')}
                  disabled={waiting}
                  onClick={() => fileRef.current?.click()}
                >
                  <Camera size={18} />
                </Button>
              </>
            )}
            {canVoice && (
              <Button
                type="button"
                compact
                variant={listening ? 'primary' : 'ghost'}
                aria-label={listening ? t('assistant.voiceStop') : t('assistant.voiceStart')}
                title={listening ? t('assistant.voiceStop') : t('assistant.voiceStart')}
                disabled={waiting}
                onClick={toggleVoice}
              >
                {listening ? <Stop size={18} /> : <Microphone size={18} />}
              </Button>
            )}
          </div>
          <Button compact variant="primary" type="submit" disabled={waiting || (!text.trim() && !image)}>
            <PaperPlaneRight size={15} />
            {t('assistant.send')}
          </Button>
        </div>
      </div>
    </form>
  );

  return (
    <Sheet
      title={t('assistant.title')}
      variant="drawer"
      onClose={onClose}
      headerActions={
        turns.length > 0 ? (
          <Button compact variant="ghost" onClick={clearChat} title={t('assistant.clear')}>
            <ArrowCounterClockwise size={14} />
            <span className="hidden sm:inline">{t('assistant.clear')}</span>
          </Button>
        ) : undefined
      }
      footer={composer}
    >
      <div className="flex min-h-full flex-col gap-3 text-sm" aria-live="polite">
        {turns.length === 0 && (
          <div className="my-auto space-y-4 py-6">
            <p className="text-sm leading-relaxed text-muted">{t('assistant.intro')}</p>
            <div className="flex flex-wrap gap-2">
              {prompts.map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={waiting}
                  onClick={() => void send(t(key))}
                  className="cursor-pointer rounded-2xl border border-line bg-surface-high px-3.5 py-2 text-left text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent/10"
                >
                  {t(key)}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, i) => (
          <div
            key={i}
            className={
              turn.role === 'user'
                ? 'ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-accent/18 px-3.5 py-2.5 text-ink'
                : 'mr-auto w-full max-w-[95%] rounded-2xl rounded-bl-md bg-surface-high px-3.5 py-3 text-ink sm:max-w-[90%]'
            }
          >
            {turn.hasImage && (
              <p className="mb-1 text-xs font-medium text-muted">
                <Camera size={12} className="mr-1 inline" />
                {t('assistant.photoAttached')}
              </p>
            )}
            <p className="whitespace-pre-wrap leading-relaxed">{turn.content}</p>

            {turn.actions && turn.actions.length > 0 && (
              <div className="mt-3 space-y-2">
                {turn.actions.map((action, j) => {
                  const done = turn.applied?.includes(j) ?? false;
                  const busy = applying === `${i}:${j}`;
                  return (
                    <div
                      key={j}
                      className={`flex items-center justify-between gap-2.5 rounded-xl border p-2.5 transition-colors sm:p-3 ${
                        done ? 'border-accent/40 bg-accent/5' : 'border-line bg-surface'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold leading-snug text-ink">{action.label}</p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted">{actionDetails(action, t)}</p>
                      </div>
                      {done ? (
                        <Badge tone="accent">
                          <Check size={12} className="mr-1 inline" />
                          {t('assistant.applied')}
                        </Badge>
                      ) : (
                        <Button
                          compact
                          variant="primary"
                          className="shrink-0"
                          disabled={busy || waiting}
                          onClick={() => void applyAction(i, j, action)}
                        >
                          {t('assistant.apply')}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {turn.suggest && turn.suggest.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-line/60 pt-2">
                {turn.suggest.map((target) => (
                  <Button
                    key={target}
                    compact
                    variant="ghost"
                    onClick={() => {
                      location.hash = target;
                      onClose();
                    }}
                  >
                    {t('assistant.open', { screen: t(TABS[target]) })}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ))}

        {waiting && (
          <div className="mr-auto inline-flex items-center gap-2 rounded-2xl rounded-bl-md bg-surface-high px-3.5 py-2.5 text-xs text-muted">
            <span className="inline-block size-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />
            {t('assistant.thinking')}
          </div>
        )}
        {failed && (
          <p role="alert" className="rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger">
            {failed}
          </p>
        )}
        {unanswered && (
          <Button compact variant="ghost" className="self-start" onClick={() => void ask(turns, unanswered.image)}>
            <ArrowCounterClockwise size={14} />
            {t('assistant.retry')}
          </Button>
        )}
        <div ref={endRef} />
      </div>
    </Sheet>
  );
}
