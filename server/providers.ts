import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { db, decryptVaultSecret } from './db';
import { estimateCostUsd } from '../src/shared/routerLogic';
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
  const rows = db.prepare('SELECT * FROM ai_providers ORDER BY is_free DESC, name ASC').all() as unknown as ProviderRow[];
  return rows.map(mapProviderRow);
}

export function getProviderById(id: string): AIProvider | null {
  const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(id) as ProviderRow | undefined;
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
      throw new Error('يجب أن يستخدم المزود المخصص بروتوكول HTTPS الآمن (أو localhost للتشغيل المحلي).');
    }
    if (!isLocal && (host.startsWith('10.') || host.startsWith('192.168.') || host.endsWith('.local'))) {
      throw new Error('عنوان الخادم المخصص غير مسموح به لأسباب أمنية.');
    }
  }
  return parsed.toString().replace(/\/+$/, '');
}

export async function testProviderConnection(providerId: string): Promise<AIProvider> {
  const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(providerId) as ProviderRow | undefined;
  if (!row) {
    throw new Error('المزود غير موجود.');
  }

  const now = new Date().toISOString();
  let status: ConnectionStatus = 'disconnected';
  let lastError: string | null = null;
  let discoveredModels: string[] | null = null;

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
        const ping = await ai.models.generateContent({
          model: row.default_model || 'gemini-4-hydrogen',
          contents: 'Reply with OK',
        });
        if (ping.text !== undefined) {
          status = 'connected';
          lastError = null;
        } else {
          status = 'unreachable';
          lastError = 'لم يرجع نموذج Gemini استجابة صالحة.';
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
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const headers: Record<string, string> = {};
          if (apiKey) {
            headers.Authorization = `Bearer ${apiKey}`;
          }
          const resp = await fetch(`${baseUrl}/models`, {
            headers,
            signal: controller.signal,
          });
          if (resp.ok) {
            status = 'connected';
            lastError = null;
          } else {
            status = 'unreachable';
            lastError = `فشل التحقق من الاتصال (${resp.status})`;
          }
        } finally {
          clearTimeout(timer);
        }
      }
    }
  } catch (err) {
    status = 'unreachable';
    lastError = err instanceof Error ? err.message : 'فشل الاتصال بالمزود.';
  }

  if (discoveredModels && discoveredModels.length > 0) {
    db.prepare(`
      UPDATE ai_providers
      SET status = ?, last_error = ?, last_tested_at = ?, available_models = ?
      WHERE id = ?
    `).run(status, lastError, now, JSON.stringify(discoveredModels), providerId);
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

  const modelName = req.modelName || row.default_model;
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

      const response = await ai.models.generateContent({
        model: modelName,
        contents: formattedContents,
        config: {
          systemInstruction: req.systemPrompt,
          ...(req.expectJson ? { responseMimeType: 'application/json' } : {}),
        },
      });

      outputText = response.text ?? '';
      const meta = response.usageMetadata;
      promptTokens = meta?.promptTokenCount ?? Math.ceil(formattedContents.length / 4);
      completionTokens = meta?.candidatesTokenCount ?? Math.ceil(outputText.length / 4);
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

      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: 'system', content: req.systemPrompt },
            ...req.messages,
          ],
        }),
      });

      if (!resp.ok) {
        const errBody = await resp.text();
        throw new Error(`خطأ من ${row.name} (${resp.status}): ${errBody.slice(0, 180)}`);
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
