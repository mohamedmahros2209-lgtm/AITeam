import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { db, decryptVaultSecret } from './db';
import { estimateCostUsd, rankFallbackProviders } from '../src/shared/routerLogic';
import type { AIProvider, ConnectionStatus, ProviderType } from '../src/shared/types';

interface ProviderRow {
  id: string;
  name: string;
  type: ProviderType;
  base_url: string;
  default_model: string;
  available_models: string;
  is_free: number;
  enabled: number;
  status: ConnectionStatus;
  last_error: string | null;
  last_tested_at: string | null;
  api_key_enc: string | null;
  monthly_limit_tokens: number | null;
  used_tokens: number;
}

const GEMINI_FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
];

const NON_CHAT_MODEL_RE =
  /(whisper|tts|embedding|embed|moderation|dall-e|sora|audio|realtime|transcribe|guard|safeguard|image-gen|imagen|veo)/i;

const PREFERRED_CHAT_MODEL_SUBSTRINGS = [
  'llama-3.3-70b',
  'llama-3.1-8b',
  'llama-3',
  'gpt-4o-mini',
  'gpt-4o',
  'deepseek-chat',
  'deepseek-r1',
  'qwen',
  'mistral',
  'gemma',
  'claude',
  'gpt-oss',
];

function isTransientOrModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('404') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('not found')
  );
}

function pickBestChatModel(models: string[], currentDefault?: string): string {
  if (currentDefault && models.includes(currentDefault)) {
    return currentDefault;
  }
  for (const needle of PREFERRED_CHAT_MODEL_SUBSTRINGS) {
    const found = models.find((m) => m.toLowerCase().includes(needle));
    if (found) return found;
  }
  return models[0] || currentDefault || 'gpt-4o-mini';
}

function resolveProviderApiKey(row: ProviderRow): string {
  if (row.type === 'gemini') {
    const k = process.env.GEMINI_API_KEY;
    return k && k !== 'MY_GEMINI_API_KEY' ? k : '';
  }
  if (row.type === 'openrouter') {
    return decryptVaultSecret(row.api_key_enc) || process.env.OPENROUTER_API_KEY || '';
  }
  if (row.type === 'openai') {
    return decryptVaultSecret(row.api_key_enc) || process.env.OPENAI_API_KEY || '';
  }
  if (row.type === 'custom') {
    return decryptVaultSecret(row.api_key_enc) || '';
  }
  return '';
}

function mapProviderRow(row: ProviderRow): AIProvider {
  const key = resolveProviderApiKey(row);
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    baseUrl: row.base_url,
    defaultModel: row.default_model,
    availableModels: JSON.parse(row.available_models) as string[],
    isFree: Boolean(row.is_free),
    enabled: Boolean(row.enabled),
    status: row.status,
    lastError: row.last_error,
    lastTestedAt: row.last_tested_at,
    hasApiKey: row.type === 'ollama' ? true : Boolean(key),
    monthlyLimitTokens: row.monthly_limit_tokens,
    usedTokens: row.used_tokens,
  };
}

export function listProviders(): AIProvider[] {
  const rows = db
    .prepare('SELECT * FROM ai_providers ORDER BY is_free DESC, name ASC')
    .all() as unknown as ProviderRow[];
  return rows.map(mapProviderRow);
}

export function getProviderById(id: string): AIProvider | null {
  const row = db
    .prepare('SELECT * FROM ai_providers WHERE id = ?')
    .get(id) as ProviderRow | undefined;
  return row ? mapProviderRow(row) : null;
}

export function validateProviderBaseUrl(type: ProviderType, rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('يُسمح فقط ببروتوكول HTTP أو HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host.endsWith('.internal')) {
    throw new Error('عنوان الخادم غير مسموح به لأسباب أمنية.');
  }
  if (type === 'openrouter' && host !== 'openrouter.ai') {
    throw new Error('يجب أن يشير مزود OpenRouter إلى openrouter.ai فقط.');
  }
  if (type === 'openai' && host !== 'api.openai.com') {
    throw new Error('يجب أن يشير مزود OpenAI إلى api.openai.com فقط.');
  }
  if (type === 'gemini' && host !== 'generativelanguage.googleapis.com') {
    throw new Error('عنوان Gemini غير صالح.');
  }
  if (type === 'custom') {
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    if (!isLocal && parsed.protocol !== 'https:') {
      throw new Error(
        'يجب أن يستخدم المزود المخصص بروتوكول HTTPS الآمن (أو localhost للتشغيل المحلي).',
      );
    }
    if (
      !isLocal &&
      (host.startsWith('10.') || host.startsWith('192.168.') || host.endsWith('.local'))
    ) {
      throw new Error('عنوان الخادم المخصص غير مسموح به لأسباب أمنية.');
    }
  }
  return parsed.toString().replace(/\/+$/, '');
}

async function discoverOpenAICompatibleModels(
  baseUrl: string,
  apiKey: string,
  timeoutMs = 5000,
): Promise<{ ok: boolean; status: number; models: string[]; errorMessage?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const resp = await fetch(`${baseUrl}/models`, {
      headers,
      signal: controller.signal,
    });
    if (!resp.ok) {
      let detail = '';
      try {
        detail = (await resp.text()).slice(0, 180);
      } catch {
        detail = '';
      }
      return {
        ok: false,
        status: resp.status,
        models: [],
        errorMessage: `فشل التحقق من الاتصال (${resp.status})${detail ? `: ${detail}` : ''}`,
      };
    }

    const payload = (await resp.json()) as { data?: Array<{ id?: string }> };
    const rawIds = Array.isArray(payload.data)
      ? payload.data
          .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
          .filter(Boolean)
      : [];
    const uniqueAll = Array.from(new Set(rawIds));
    const chatOnly = uniqueAll.filter((id) => !NON_CHAT_MODEL_RE.test(id));
    const models = (chatOnly.length > 0 ? chatOnly : uniqueAll).slice(0, 60);
    return { ok: true, status: resp.status, models };
  } finally {
    clearTimeout(timer);
  }
}

export async function testProviderConnection(providerId: string): Promise<AIProvider> {
  const row = db
    .prepare('SELECT * FROM ai_providers WHERE id = ?')
    .get(providerId) as ProviderRow | undefined;
  if (!row) {
    throw new Error('المزود غير موجود.');
  }

  const now = new Date().toISOString();
  let status: ConnectionStatus = 'disconnected';
  let lastError: string | null = null;
  let discoveredModels: string[] | null = null;
  let nextDefaultModel: string | null = null;

  try {
    if (row.type === 'gemini') {
      const apiKey = resolveProviderApiKey(row);
      if (!apiKey) {
        status = 'disconnected';
        lastError = 'متغير البيئة GEMINI_API_KEY غير مهيأ في إعدادات الخادم.';
      } else {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const candidates = Array.from(
          new Set([row.default_model || 'gemini-2.5-flash', ...GEMINI_FALLBACK_MODELS]),
        );
        let lastErr: unknown = null;
        for (const candidateModel of candidates) {
          try {
            const ping = await ai.models.generateContent({
              model: candidateModel,
              contents: 'Reply with OK',
            });
            if (ping.text !== undefined) {
              status = 'connected';
              lastError = null;
              if (candidateModel !== row.default_model) {
                nextDefaultModel = candidateModel;
              }
              break;
            }
          } catch (err) {
            lastErr = err;
            if (!isTransientOrModelError(err)) {
              throw err;
            }
          }
        }
        if (status !== 'connected') {
          status = 'unreachable';
          lastError =
            lastErr instanceof Error
              ? `تعذر الاتصال بنماذج Gemini مؤقتاً: ${lastErr.message.slice(0, 180)}`
              : 'لم يرجع نموذج Gemini استجابة صالحة.';
        }
      }
    } else if (row.type === 'ollama') {
      const baseUrl = validateProviderBaseUrl('ollama', row.base_url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const resp = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
        if (!resp.ok) {
          status = 'unreachable';
          lastError = `تعذر الوصول إلى Ollama (${resp.status})`;
        } else {
          const data = (await resp.json()) as { models?: Array<{ name: string }> };
          status = 'connected';
          lastError = null;
          if (Array.isArray(data.models) && data.models.length > 0) {
            discoveredModels = data.models.map((m) => m.name);
            nextDefaultModel = pickBestChatModel(discoveredModels, row.default_model);
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } else {
      const apiKey = resolveProviderApiKey(row);
      const baseUrl = validateProviderBaseUrl(row.type, row.base_url);
      const isLocalCustom =
        row.type === 'custom' &&
        (baseUrl.startsWith('http://localhost') || baseUrl.startsWith('http://127.0.0.1'));

      if (!apiKey && !isLocalCustom) {
        status = 'disconnected';
        lastError = 'مفتاح API الخاص بالمزود غير مضاف.';
      } else {
        const discovery = await discoverOpenAICompatibleModels(baseUrl, apiKey, 6000);
        if (!discovery.ok) {
          status = 'unreachable';
          lastError = discovery.errorMessage || `فشل التحقق من الاتصال (${discovery.status})`;
        } else {
          let existingModels: string[] = [];
          try {
            existingModels = JSON.parse(row.available_models) as string[];
          } catch {
            existingModels = [];
          }

          const effectiveModels =
            discovery.models.length > 0 ? discovery.models : existingModels;
          if (discovery.models.length > 0) {
            discoveredModels = discovery.models;
          }
          const candidateModel = pickBestChatModel(effectiveModels, row.default_model);

          // Probe actual chat completion so invalid/inaccessible model names are caught immediately
          const probeController = new AbortController();
          const probeTimer = setTimeout(() => probeController.abort(), 8000);
          try {
            const probeHeaders: Record<string, string> = {
              'Content-Type': 'application/json',
            };
            if (apiKey) probeHeaders.Authorization = `Bearer ${apiKey}`;
            if (row.type === 'openrouter') {
              probeHeaders['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
              probeHeaders['X-Title'] = 'AITeam Platform';
            }
            const probeResp = await fetch(`${baseUrl}/chat/completions`, {
              method: 'POST',
              headers: probeHeaders,
              signal: probeController.signal,
              body: JSON.stringify({
                model: candidateModel,
                max_tokens: 8,
                messages: [{ role: 'user', content: 'Hi' }],
              }),
            });

            if (probeResp.ok) {
              status = 'connected';
              lastError = null;
              nextDefaultModel = candidateModel;
            } else {
              const probeErr = await probeResp.text();
              status = 'unreachable';
              lastError = `تم الوصول للخادم ولكن تعذر تشغيل النموذج "${candidateModel}" (${probeResp.status}): ${probeErr.slice(0, 160)}`;
            }
          } finally {
            clearTimeout(probeTimer);
          }
        }
      }
    }
  } catch (err) {
    status = 'unreachable';
    lastError = err instanceof Error ? err.message : 'فشل الاتصال بالمزود.';
  }

  if (discoveredModels && discoveredModels.length > 0) {
    const resolvedDefault = nextDefaultModel || pickBestChatModel(discoveredModels, row.default_model);
    db.prepare(`
      UPDATE ai_providers
      SET status = ?, last_error = ?, last_tested_at = ?, available_models = ?, default_model = ?
      WHERE id = ?
    `).run(status, lastError, now, JSON.stringify(discoveredModels), resolvedDefault, providerId);
  } else if (nextDefaultModel) {
    db.prepare(`
      UPDATE ai_providers
      SET status = ?, last_error = ?, last_tested_at = ?, default_model = ?
      WHERE id = ?
    `).run(status, lastError, now, nextDefaultModel, providerId);
  } else {
    db.prepare(`
      UPDATE ai_providers
      SET status = ?, last_error = ?, last_tested_at = ?
      WHERE id = ?
    `).run(status, lastError, now, providerId);
  }

  return getProviderById(providerId)!;
}

export interface ModelInvocationRequest {
  providerId: string;
  modelName?: string;
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  projectId?: string | null;
  taskId?: string | null;
  agentId?: string | null;
  expectJson?: boolean;
}

export interface ModelInvocationResponse {
  text: string;
  modelUsed: string;
  providerId: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  isFreeTier: boolean;
  latencyMs: number;
}

export async function invokeModel(
  req: ModelInvocationRequest,
): Promise<ModelInvocationResponse> {
  const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(req.providerId) as
    | ProviderRow
    | undefined;
  if (!row) {
    throw new Error('المزود المطلوب غير موجود.');
  }
  if (!row.enabled) {
    throw new Error(`المزود (${row.name}) معطل حالياً.`);
  }

  let modelName = req.modelName || row.default_model;
  const startedAt = Date.now();
  let outputText = '';
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    if (row.type === 'gemini') {
      const apiKey = resolveProviderApiKey(row);
      if (!apiKey) {
        throw new Error('متغير البيئة GEMINI_API_KEY غير مهيأ على الخادم.');
      }
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const formattedContents = req.messages
        .map((m) => `${m.role === 'user' ? 'المستخدم' : 'المساعد'}: ${m.content}`)
        .join('\n\n');

      const candidateModels = Array.from(new Set([modelName, ...GEMINI_FALLBACK_MODELS]));
      let lastGeminiErr: unknown = null;
      let succeeded = false;

      for (const candidateModel of candidateModels) {
        try {
          const response = await ai.models.generateContent({
            model: candidateModel,
            contents: formattedContents,
            config: {
              systemInstruction: req.systemPrompt,
              ...(req.expectJson ? { responseMimeType: 'application/json' } : {}),
            },
          });

          modelName = candidateModel;
          outputText = response.text ?? '';
          const meta = response.usageMetadata;
          promptTokens = meta?.promptTokenCount ?? Math.ceil(formattedContents.length / 4);
          completionTokens = meta?.candidatesTokenCount ?? Math.ceil(outputText.length / 4);
          succeeded = true;
          break;
        } catch (gemErr) {
          lastGeminiErr = gemErr;
          if (!isTransientOrModelError(gemErr)) {
            throw gemErr;
          }
        }
      }

      if (!succeeded) {
        const rawMsg = lastGeminiErr instanceof Error ? lastGeminiErr.message : '';
        if (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE')) {
          throw new Error(
            'خوادم Google Gemini مزدحمة مؤقتاً (503) عبر جميع النماذج الاحتياطية. أضف أو فعّل مزوداً آخر مثل Groq أو OpenRouter للتبديل التلقائي.',
          );
        }
        throw lastGeminiErr instanceof Error
          ? lastGeminiErr
          : new Error('تعذر تنفيذ الطلب عبر Google Gemini.');
      }
    } else if (row.type === 'ollama') {
      const baseUrl = validateProviderBaseUrl('ollama', row.base_url);
      const resp = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          stream: false,
          messages: [
            { role: 'system', content: req.systemPrompt },
            ...req.messages,
          ],
        }),
      });
      if (!resp.ok) {
        throw new Error(`تعذر استجابة Ollama (${resp.status})`);
      }
      const data = (await resp.json()) as {
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
      };
      outputText = data.message?.content ?? '';
      promptTokens = data.prompt_eval_count ?? 0;
      completionTokens = data.eval_count ?? 0;
    } else {
      const apiKey = resolveProviderApiKey(row);
      const baseUrl = validateProviderBaseUrl(row.type, row.base_url);
      const isLocalCustom =
        row.type === 'custom' &&
        (baseUrl.startsWith('http://localhost') || baseUrl.startsWith('http://127.0.0.1'));
      if (!apiKey && !isLocalCustom) {
        throw new Error(`مفتاح API لمزود (${row.name}) غير مضاف.`);
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      if (row.type === 'openrouter') {
        headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
        headers['X-Title'] = 'AITeam Platform';
      }

      const sendChatRequest = async (targetModel: string) =>
        fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: targetModel,
            messages: [
              { role: 'system', content: req.systemPrompt },
              ...req.messages,
            ],
          }),
        });

      let resp = await sendChatRequest(modelName);
      if (!resp.ok) {
        let errBody = await resp.text();
        const isModelNotFound =
          resp.status === 404 ||
          errBody.includes('model_not_found') ||
          errBody.includes('does not exist');

        // Auto-discover valid models from /models if the configured model was rejected
        if (isModelNotFound) {
          const discovery = await discoverOpenAICompatibleModels(baseUrl, apiKey, 5000);
          if (discovery.ok && discovery.models.length > 0) {
            const fallbackModel = pickBestChatModel(discovery.models);
            if (fallbackModel && fallbackModel !== modelName) {
              db.prepare(`
                UPDATE ai_providers SET available_models = ?, default_model = ? WHERE id = ?
              `).run(JSON.stringify(discovery.models), fallbackModel, row.id);
              modelName = fallbackModel;
              resp = await sendChatRequest(fallbackModel);
              if (!resp.ok) {
                errBody = await resp.text();
              }
            }
          }
        }

        if (!resp.ok) {
          const hint = isModelNotFound
            ? ' — اضغط «اختبار الاتصال» في إعدادات النماذج لاكتشاف النماذج المتاحة لمفتاحك تلقائياً.'
            : '';
          throw new Error(`خطأ من ${row.name} (${resp.status}): ${errBody.slice(0, 180)}${hint}`);
        }
      }

      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      outputText = data.choices?.[0]?.message?.content ?? '';
      promptTokens = data.usage?.prompt_tokens ?? Math.ceil(req.systemPrompt.length / 4);
      completionTokens = data.usage?.completion_tokens ?? Math.ceil(outputText.length / 4);
    }

    const latencyMs = Date.now() - startedAt;
    const totalTokens = promptTokens + completionTokens;
    const { costUsd, isFreeTier } = estimateCostUsd(
      row.type,
      modelName,
      promptTokens,
      completionTokens,
    );

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE ai_providers
      SET status = 'connected', last_error = NULL, last_tested_at = ?, used_tokens = used_tokens + ?
      WHERE id = ?
    `).run(now, totalTokens, row.id);

    db.prepare(`
      INSERT INTO usage_metrics (
        id, project_id, task_id, agent_id, provider_id, model_name,
        prompt_tokens, completion_tokens, total_tokens, cost_usd,
        is_free_tier, latency_ms, success, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      `use-${crypto.randomUUID()}`,
      req.projectId ?? null,
      req.taskId ?? null,
      req.agentId ?? null,
      row.id,
      modelName,
      promptTokens,
      completionTokens,
      totalTokens,
      costUsd,
      isFreeTier ? 1 : 0,
      latencyMs,
      now,
    );

    return {
      text: outputText,
      modelUsed: modelName,
      providerId: row.id,
      promptTokens,
      completionTokens,
      totalTokens,
      costUsd,
      isFreeTier,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const msg = err instanceof Error ? err.message : 'فشل تنفيذ الطلب.';
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE ai_providers SET status = 'unreachable', last_error = ?, last_tested_at = ? WHERE id = ?
    `).run(msg, now, row.id);

    db.prepare(`
      INSERT INTO usage_metrics (
        id, project_id, task_id, agent_id, provider_id, model_name,
        prompt_tokens, completion_tokens, total_tokens, cost_usd,
        is_free_tier, latency_ms, success, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, 0, ?)
    `).run(
      `use-${crypto.randomUUID()}`,
      req.projectId ?? null,
      req.taskId ?? null,
      req.agentId ?? null,
      row.id,
      modelName,
      row.is_free ? 1 : 0,
      latencyMs,
      now,
    );

    throw err;
  }
}

export async function invokeWithProviderFailover(
  req: ModelInvocationRequest,
): Promise<ModelInvocationResponse> {
  const providers = listProviders();
  const primary = providers.find((p) => p.id === req.providerId);
  const candidates: Array<{ providerId: string; modelName?: string; expectJson?: boolean }> = [];

  if (primary && primary.enabled) {
    candidates.push({
      providerId: primary.id,
      modelName: req.modelName || primary.defaultModel,
      expectJson: Boolean(req.expectJson && primary.type === 'gemini'),
    });
  }

  const fallbacks = rankFallbackProviders(
    providers,
    primary ? new Set([primary.id]) : new Set(),
  );
  for (const fb of fallbacks) {
    candidates.push({
      providerId: fb.id,
      modelName: fb.defaultModel,
      expectJson: Boolean(req.expectJson && fb.type === 'gemini'),
    });
  }

  if (candidates.length === 0) {
    throw new Error('لا يوجد أي مزوّد ذكاء اصطناعي مفعّل ومهيأ بالمفتاح حالياً.');
  }

  const errors: string[] = [];
  for (const cand of candidates) {
    try {
      return await invokeModel({
        ...req,
        providerId: cand.providerId,
        modelName: cand.modelName,
        expectJson: cand.expectJson,
      });
    } catch (err) {
      const label = providers.find((p) => p.id === cand.providerId)?.name ?? cand.providerId;
      errors.push(`${label}: ${err instanceof Error ? err.message : 'فشل الاتصال'}`);
    }
  }

  throw new Error(errors.join(' | '));
}
