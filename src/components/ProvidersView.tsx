import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  KeyRound,
  Plus,
  Server,
  Trash2,
  Users,
  WifiOff,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AIProvider, ProviderType } from '../shared/types';

interface ProvidersViewProps {
  providers: AIProvider[];
  onRefresh: () => Promise<void>;
}

const PROVIDER_PRESETS: Array<{
  label: string;
  name: string;
  type: Exclude<ProviderType, 'gemini'>;
  baseUrl: string;
  defaultModel: string;
  isFree: boolean;
}> = [
  {
    label: 'Groq Cloud',
    name: 'Groq Cloud',
    type: 'custom',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    isFree: true,
  },
  {
    label: 'DeepSeek API',
    name: 'DeepSeek AI',
    type: 'custom',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    isFree: false,
  },
  {
    label: 'Mistral AI',
    name: 'Mistral AI',
    type: 'custom',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-large-latest',
    isFree: false,
  },
  {
    label: 'LM Studio / خادم محلي',
    name: 'LM Studio المحلي',
    type: 'custom',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    isFree: true,
  },
];

export const ProvidersView: React.FC<ProvidersViewProps> = ({ providers, onRefresh }) => {
  const [testingId, setTestingId] = useState<string | null>(null);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [editingKeys, setEditingKeys] = useState<Record<string, string>>({});
  const [editingUrls, setEditingUrls] = useState<Record<string, string>>({});
  const [newModelInputs, setNewModelInputs] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Add custom AI provider form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customType, setCustomType] = useState<Exclude<ProviderType, 'gemini'>>('custom');
  const [customBaseUrl, setCustomBaseUrl] = useState('https://api.groq.com/openai/v1');
  const [customDefaultModel, setCustomDefaultModel] = useState('');
  const [customExtraModels, setCustomExtraModels] = useState('');
  const [customApiKey, setCustomApiKey] = useState('');
  const [customIsFree, setCustomIsFree] = useState(true);
  const [creating, setCreating] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const applyPreset = (preset: (typeof PROVIDER_PRESETS)[number]) => {
    setCustomName(preset.name);
    setCustomType(preset.type);
    setCustomBaseUrl(preset.baseUrl);
    setCustomDefaultModel(preset.defaultModel);
    setCustomIsFree(preset.isFree);
  };

  const handleCreateProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customDefaultModel.trim()) return;
    setCreating(true);
    setFeedback(null);
    try {
      const parsedExtras = customExtraModels
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      const availableModels = Array.from(
        new Set([customDefaultModel.trim(), ...parsedExtras]),
      );

      await api.createProvider({
        name: customName.trim(),
        type: customType,
        baseUrl: customBaseUrl.trim(),
        defaultModel: customDefaultModel.trim(),
        availableModels,
        isFree: customIsFree,
        apiKey: customApiKey.trim() || undefined,
      });

      setCustomName('');
      setCustomBaseUrl('https://api.groq.com/openai/v1');
      setCustomDefaultModel('');
      setCustomExtraModels('');
      setCustomApiKey('');
      setShowAddForm(false);
      setFeedback({ type: 'ok', text: 'تمت إضافة مزوّد الذكاء الاصطناعي الجديد بنجاح.' });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إضافة المزوّد الجديد.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleTest = async (providerId: string) => {
    setTestingId(providerId);
    setFeedback(null);
    try {
      const updated = await api.testProvider(providerId);
      setFeedback({
        type: updated.status === 'connected' ? 'ok' : 'err',
        text:
          updated.status === 'connected'
            ? `تم التحقق من اتصال ${updated.name} بنجاح (${updated.availableModels.length} نموذج متاح، الافتراضي: ${updated.defaultModel}).`
            : `${updated.name}: ${updated.lastError || 'تعذر الاتصال'}`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'فشل اختبار الاتصال.',
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleAssignToTeam = async (prov: AIProvider) => {
    setAssigningId(prov.id);
    setFeedback(null);
    try {
      const res = await api.assignProviderToAllAgents(prov.id);
      setFeedback({
        type: 'ok',
        text: `تم تعيين ${prov.name} (${prov.defaultModel}) كمزوّد افتراضي لـ ${res.updatedCount} من أعضاء الفريق.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تعيين المزوّد للفريق.',
      });
    } finally {
      setAssigningId(null);
    }
  };

  const handleSaveProvider = async (prov: AIProvider) => {
    setFeedback(null);
    try {
      await api.updateProvider(prov.id, {
        baseUrl: editingUrls[prov.id] ?? prov.baseUrl,
        defaultModel: prov.defaultModel,
        apiKey: editingKeys[prov.id] || undefined,
      });
      setEditingKeys((prev) => ({ ...prev, [prov.id]: '' }));
      setFeedback({ type: 'ok', text: `تم تحديث إعدادات ${prov.name} وحفظها مشفرة على الخادم.` });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.',
      });
    }
  };

  const handleToggleEnabled = async (prov: AIProvider) => {
    await api.updateProvider(prov.id, { enabled: !prov.enabled });
    await onRefresh();
  };

  const handleChangeDefaultModel = async (prov: AIProvider, model: string) => {
    await api.updateProvider(prov.id, { defaultModel: model });
    await onRefresh();
  };

  const handleAddModelToProvider = async (e: React.FormEvent, prov: AIProvider) => {
    e.preventDefault();
    const candidate = (newModelInputs[prov.id] ?? '').trim();
    if (!candidate) return;
    setFeedback(null);
    try {
      const nextModels = Array.from(new Set([...prov.availableModels, candidate]));
      await api.updateProvider(prov.id, {
        availableModels: nextModels,
        defaultModel: candidate,
      });
      setNewModelInputs((prev) => ({ ...prev, [prov.id]: '' }));
      setFeedback({
        type: 'ok',
        text: `تمت إضافة النموذج "${candidate}" وتعيينه كافتراضي لمزوّد ${prov.name}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إضافة النموذج.',
      });
    }
  };

  const handleDeleteCustomProvider = async (prov: AIProvider) => {
    setFeedback(null);
    try {
      await api.deleteProvider(prov.id);
      setConfirmDeleteId(null);
      setFeedback({ type: 'ok', text: `تم حذف المزوّد "${prov.name}".` });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف المزوّد.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">
            إدارة مزوّدي الذكاء الاصطناعي والنماذج
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            أضف أي نموذج أو مزوّد ذكاء اصطناعي يدوي مع ربط مفتاح API المشفر مباشرة من داخل البرنامج
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة ذكاء اصطناعي / نموذج</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-950/40 border-emerald-800 text-emerald-200'
              : 'bg-rose-950/50 border-rose-800 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleCreateProvider}
          className="bg-[#111827] border border-emerald-500/30 rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">
                إضافة مزوّد ذكاء اصطناعي جديد (OpenAI-Compatible / محلي)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                يدعم أي منصة متوافقة مع OpenAI API مثل Groq و DeepSeek و Mistral و LM Studio — عند «اختبار الاتصال» يتم جلب النماذج المتاحة لمفتاحك تلقائياً.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {PROVIDER_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md transition-colors whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="custom-prov-name" className="block text-xs text-slate-400 mb-1.5">
                اسم المزوّد أو النموذج
              </label>
              <input
                id="custom-prov-name"
                type="text"
                required
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="مثال: Groq أو DeepSeek"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="custom-prov-type" className="block text-xs text-slate-400 mb-1.5">
                نوع البروتوكول
              </label>
              <select
                id="custom-prov-type"
                value={customType}
                onChange={(e) =>
                  setCustomType(e.target.value as Exclude<ProviderType, 'gemini'>)
                }
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              >
                <option value="custom">مزوّد مخصص (OpenAI-Compatible)</option>
                <option value="openrouter">OpenRouter</option>
                <option value="openai">OpenAI</option>
                <option value="ollama">خادم Ollama محلي</option>
              </select>
            </div>

            <div>
              <label htmlFor="custom-prov-url" className="block text-xs text-slate-400 mb-1.5">
                رابط الخادم (Base URL)
              </label>
              <input
                id="custom-prov-url"
                type="url"
                dir="ltr"
                required
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder="https://api.groq.com/openai/v1"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
              />
            </div>

            <div>
              <label htmlFor="custom-prov-model" className="block text-xs text-slate-400 mb-1.5">
                معرّف النموذج الافتراضي (Model ID)
              </label>
              <input
                id="custom-prov-model"
                type="text"
                dir="ltr"
                required
                value={customDefaultModel}
                onChange={(e) => setCustomDefaultModel(e.target.value)}
                placeholder="llama-3.3-70b-versatile"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
              />
            </div>

            <div>
              <label htmlFor="custom-prov-models" className="block text-xs text-slate-400 mb-1.5">
                نماذج إضافية (مفصولة بفاصلة - اختياري)
              </label>
              <input
                id="custom-prov-models"
                type="text"
                dir="ltr"
                value={customExtraModels}
                onChange={(e) => setCustomExtraModels(e.target.value)}
                placeholder="deepseek-r1, mixtral-8x7b"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
              />
            </div>

            {customType !== 'ollama' && (
              <div>
                <label htmlFor="custom-prov-key" className="block text-xs text-slate-400 mb-1.5">
                  مفتاح API Key (يُحفظ مشفراً على الخادم)
                </label>
                <input
                  id="custom-prov-key"
                  type="password"
                  dir="ltr"
                  value={customApiKey}
                  onChange={(e) => setCustomApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={customIsFree}
                onChange={(e) => setCustomIsFree(e.target.checked)}
                className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] text-emerald-500"
              />
              <span>خيار مجاني أو محلي بدون تكلفة</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-medium rounded-lg whitespace-nowrap"
              >
                {creating ? 'جارٍ الإضافة...' : 'إضافة وحفظ المزوّد'}
              </button>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-lg whitespace-nowrap"
              >
                إلغاء
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {providers.map((prov) => {
          const isCustomProvider = prov.id.startsWith('prov-custom-');
          const supportsApiKey =
            prov.type === 'openrouter' || prov.type === 'openai' || prov.type === 'custom';
          const supportsUrlEdit = prov.type === 'ollama' || prov.type === 'custom';

          return (
            <div
              key={prov.id}
              className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center text-emerald-400 shrink-0">
                    <Server className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-white">{prov.name}</h3>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {prov.isFree ? 'خيار مجاني / محلي' : 'مزود مدفوع اختياري'} ·{' '}
                      <span className="tabular-nums">{prov.availableModels.length}</span> نموذج ·
                      المستهلك:{' '}
                      <span className="font-mono tabular-nums">
                        {prov.usedTokens.toLocaleString('en-US')}
                      </span>{' '}
                      رمز
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleEnabled(prov)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                      prov.enabled
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {prov.enabled ? 'مفعّل' : 'معطّل'}
                  </button>
                  {isCustomProvider && (
                    <button
                      type="button"
                      aria-label={`حذف ${prov.name}`}
                      onClick={() =>
                        setConfirmDeleteId((prev) => (prev === prov.id ? null : prov.id))
                      }
                      className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-950/30 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {confirmDeleteId === prov.id && (
                <div className="p-3 bg-rose-950/30 border border-rose-900/50 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-rose-200">تأكيد حذف هذا المزوّد؟</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomProvider(prov)}
                      className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-md"
                    >
                      حذف نهائياً
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2.5 py-1 bg-slate-800 text-slate-300 rounded-md"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">النموذج الافتراضي</label>
                  <select
                    aria-label={`النموذج الافتراضي لـ ${prov.name}`}
                    value={prov.defaultModel}
                    onChange={(e) => handleChangeDefaultModel(prov, e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
                  >
                    {prov.availableModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">حالة الاتصال</label>
                  <div className="px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs flex items-center gap-2">
                    {prov.status === 'connected' ? (
                      <span className="text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        متصل وجاهز
                      </span>
                    ) : prov.status === 'unreachable' ? (
                      <span className="text-rose-400 flex items-center gap-1.5">
                        <WifiOff className="w-3.5 h-3.5" />
                        متعذر الاتصال
                      </span>
                    ) : (
                      <span className="text-amber-400">غير متصل</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Add custom model name to this provider */}
              <form
                onSubmit={(e) => handleAddModelToProvider(e, prov)}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  dir="ltr"
                  aria-label={`إضافة نموذج جديد لـ ${prov.name}`}
                  value={newModelInputs[prov.id] ?? ''}
                  onChange={(e) =>
                    setNewModelInputs((prev) => ({ ...prev, [prov.id]: e.target.value }))
                  }
                  placeholder="deepseek-r1 / claude-3-7-sonnet"
                  className="flex-1 min-w-0 px-3 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
                />
                <button
                  type="submit"
                  className="flex items-center gap-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة نموذج</span>
                </button>
              </form>

              {supportsUrlEdit && (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {prov.type === 'ollama' ? 'رابط خادم Ollama المحلي' : 'رابط الخادم (Base URL)'}
                  </label>
                  <input
                    type="url"
                    dir="ltr"
                    value={editingUrls[prov.id] ?? prov.baseUrl}
                    onChange={(e) =>
                      setEditingUrls((prev) => ({ ...prev, [prov.id]: e.target.value }))
                    }
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
                  />
                </div>
              )}

              {prov.type === 'gemini' && (
                <div className="p-3 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs text-slate-300 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    يُدار اعتماد Google Gemini تلقائياً عبر إعدادات الخادم الآمنة دون تخزين أي مفاتيح في الواجهة.
                  </span>
                </div>
              )}

              {supportsApiKey && (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    مفتاح API Key ({prov.hasApiKey ? 'محفوظ ومشفّر على الخادم' : 'غير مضاف'})
                  </label>
                  <input
                    type="password"
                    dir="ltr"
                    value={editingKeys[prov.id] ?? ''}
                    onChange={(e) =>
                      setEditingKeys((prev) => ({ ...prev, [prov.id]: e.target.value }))
                    }
                    placeholder={
                      prov.hasApiKey
                        ? '•••••••••••••••• (اتركه فارغاً للإبقاء على الحالي)'
                        : 'أدخل مفتاح API لحفظه مشفراً على الخادم'
                    }
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
                  />
                </div>
              )}

              {prov.lastError && (
                <div className="text-xs text-amber-300/90 bg-amber-950/30 border border-amber-900/50 rounded-lg p-2.5">
                  {prov.lastError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={testingId === prov.id}
                  onClick={() => handleTest(prov.id)}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-medium rounded-lg whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>{testingId === prov.id ? 'جارٍ الاختبار...' : 'اختبار الاتصال'}</span>
                </button>

                {prov.type !== 'gemini' && (
                  <button
                    type="button"
                    onClick={() => handleSaveProvider(prov)}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg whitespace-nowrap"
                  >
                    حفظ الإعدادات
                  </button>
                )}

                {prov.enabled &&
                  (prov.status === 'connected' ||
                    (prov.type !== 'ollama' && prov.type !== 'gemini' && prov.hasApiKey)) && (
                    <button
                      type="button"
                      disabled={assigningId === prov.id}
                      onClick={() => handleAssignToTeam(prov)}
                      className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-emerald-300 text-xs font-medium rounded-lg whitespace-nowrap"
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>
                        {assigningId === prov.id ? 'جارٍ التعيين...' : 'تعيين افتراضياً للفريق'}
                      </span>
                    </button>
                  )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
