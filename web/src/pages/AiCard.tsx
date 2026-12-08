import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, useAction } from '../api';
import { useT } from '../i18n';
import type { AiModel, AiProvider, AiStatus, AiTest, User } from '../types';
import { Badge, Button, Card, Field, Input, Select } from '../ui';

/** What the AI server offers this household. Flows that need a model read this and hide their AI buttons when it is off. */
export function useAiStatus() {
  return useQuery({ queryKey: ['ai', 'status'], queryFn: () => api.get<AiStatus>('/ai/status'), staleTime: 15_000 });
}

/**
 * Household AI configuration: lets the owner connect a free Google Gemini API key (BYOK) or use the
 * server's local LLM (`LLM_BASE_URL`), pick models, and test the connection.
 */
export function AiCard({ user }: { user: User }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { run, pending } = useAction();
  const status = useAiStatus();
  const enabled = status.data?.enabled === true;
  const models = useQuery({ queryKey: ['ai', 'models'], queryFn: () => api.get<AiModel[]>('/ai/models'), enabled });
  const [result, setResult] = useState<AiTest | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [selectedProvider, setSelectedProvider] = useState<AiProvider | null>(null);

  if (!status.data) return null;
  const s = status.data;
  const owner = user.role === 'owner';
  // Members only see the card when AI is actually enabled.
  if (!enabled && !owner) return null;

  const provider: AiProvider = selectedProvider ?? s.provider ?? (s.serverConfigured ? 'server' : 'gemini');

  const saveConfig = (patch: { provider?: AiProvider | null; apiKey?: string | null }) =>
    run(() => api.put('/ai/config', patch)).then(() => {
      setResult(null);
      setApiKey('');
      return queryClient.invalidateQueries({ queryKey: ['ai'] });
    });

  const choose = (field: 'model' | 'visionModel', value: string) =>
    run(() => api.put('/ai/model', { [field]: value === '' ? null : value })).then(() => {
      setResult(null);
      return queryClient.invalidateQueries({ queryKey: ['ai'] });
    });
  const test = () => run(async () => setResult(await api.post<AiTest>('/ai/test', {})));

  const options = (vision: boolean) =>
    (models.data ?? [])
      .filter((m) => !vision || m.vision !== 'no')
      .map((m) => (
        <option key={m.id} value={m.id}>
          {m.id}
          {s.provider === 'gemini' && (m.id === 'gemini-flash-lite-latest' || m.id === 'gemini-3.5-flash-lite')
            ? ` · ${t('ai.recommended')}`
            : ''}
          {m.vision === 'yes' ? ` · ${t('ai.images')}` : ''}
        </option>
      ));

  const badge = !enabled
    ? { tone: 'muted' as const, label: t('ai.off') }
    : s.reachable
      ? { tone: 'accent' as const, label: t('ai.reachable') }
      : { tone: 'warn' as const, label: t('ai.unreachable') };

  return (
    <Card title={t('ai.title')} actions={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      <p className="mb-3 text-sm text-muted">{t('ai.intro')}</p>

      {owner && (
        <div className="mb-4 space-y-3 rounded-xl border border-line bg-surface-high/50 p-3">
          {s.serverConfigured && (
            <Field label={t('ai.provider')}>
              <Select
                className="w-full max-w-full truncate"
                disabled={pending}
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as AiProvider;
                  setSelectedProvider(next);
                  if (next === 'server' || s.hasApiKey) void saveConfig({ provider: next });
                }}
              >
                <option value="server">{t('ai.provider.server')}</option>
                <option value="gemini">{t('ai.provider.gemini')}</option>
              </Select>
            </Field>
          )}

          {provider === 'gemini' && (
            <div className="space-y-2">
              <p className="text-xs text-muted">{t('ai.geminiHint')}</p>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = apiKey.trim();
                  if (!trimmed) return;
                  void saveConfig({ provider: 'gemini', apiKey: trimmed });
                }}
              >
                <div className="min-w-48 flex-1">
                  <Field label={t('ai.geminiKey')}>
                    <Input
                      className="w-full"
                      type="password"
                      autoComplete="off"
                      placeholder={s.hasApiKey ? '••••••••••••••••' : 'AIza...'}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      disabled={pending}
                    />
                  </Field>
                </div>
                <Button variant="primary" type="submit" disabled={pending || !apiKey.trim()}>
                  {t('ai.saveKey')}
                </Button>
                {s.hasApiKey && (
                  <Button
                    type="button"
                    disabled={pending}
                    onClick={() => void saveConfig({ apiKey: null, provider: s.serverConfigured ? 'server' : null })}
                  >
                    {t('ai.removeKey')}
                  </Button>
                )}
              </form>
            </div>
          )}
        </div>
      )}

      {enabled && !s.reachable && (
        <p className="mb-3 text-sm text-warn">{s.provider === 'gemini' ? t('ai.geminiUnreachableHelp') : t('ai.unreachableHelp')}</p>
      )}

      {enabled && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('ai.textModel')} hint={s.provider === 'gemini' ? t('ai.geminiModelHint') : undefined}>
              <Select
                className="w-full max-w-full truncate"
                disabled={!owner || pending || !s.reachable}
                value={s.textModel ?? ''}
                onChange={(e) => choose('model', e.target.value)}
              >
                <option value="">{t('ai.notChosen')}</option>
                {s.textModel && !(models.data ?? []).some((m) => m.id === s.textModel) && (
                  <option value={s.textModel}>{s.textModel}</option>
                )}
                {options(false)}
              </Select>
            </Field>
            <Field label={t('ai.visionModel')} hint={t('ai.visionHint')}>
              <Select
                className="w-full max-w-full truncate"
                disabled={!owner || pending || !s.reachable}
                value={s.visionModel ?? ''}
                onChange={(e) => choose('visionModel', e.target.value)}
              >
                <option value="">{t('ai.sameModel')}</option>
                {s.visionModel && !(models.data ?? []).some((m) => m.id === s.visionModel) && (
                  <option value={s.visionModel}>{s.visionModel}</option>
                )}
                {options(true)}
              </Select>
            </Field>
          </div>
          {!owner && <p className="mt-2 text-xs text-muted">{t('ai.ownerOnly')}</p>}
          <p className="mt-3 text-sm">
            {s.text ? t('ai.text.yes') : t('ai.text.no')} · {t(`ai.vision.${s.vision}`)}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button disabled={pending || !s.textModel} onClick={test}>
              {t('ai.test')}
            </Button>
            {result && (
              <ul className="text-sm" aria-label={t('ai.testResult')}>
                <li>
                  {result.reachable ? '✓' : '✗'} {t('ai.test.reachable')}
                </li>
                <li>
                  {result.model ? '✓' : '✗'} {t('ai.test.model')}
                </li>
                <li>
                  {result.json ? '✓' : '✗'} {t('ai.test.json')}
                </li>
                {result.vision !== 'skipped' && (
                  <li>
                    {result.vision === 'ok' ? '✓' : '✗'} {t('ai.test.vision')}
                  </li>
                )}
              </ul>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
