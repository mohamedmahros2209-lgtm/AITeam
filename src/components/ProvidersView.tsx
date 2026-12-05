import React, { useState } from 'react';
import { Activity, CheckCircle2, KeyRound, Server, WifiOff } from 'lucide-react';
import { api } from '../lib/api';
import type { AIProvider } from '../shared/types';

interface ProvidersViewProps {
  providers: AIProvider[];
  onRefresh: () => Promise<void>;
}

export const ProvidersView: React.FC<ProvidersViewProps> = ({ providers, onRefresh }) => {
  const [testingId, setTestingId] = useState<string | null>(null);
  const [editingKeys, setEditingKeys] = useState<Record<string, string>>({});
  const [editingUrls, setEditingUrls] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleTest = async (providerId: string) => {
    setTestingId(providerId);
    setFeedback(null);
    try {
      const updated = await api.testProvider(providerId);
      setFeedback({
        type: updated.status === 'connected' ? 'ok' : 'err',
        text:
          updated.status === 'connected'
            ? `تم التحقق من اتصال ${updated.name} بنجاح.`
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

  const handleSaveProvider = async (prov: AIProvider) => {
    setFeedback(null);
    try {
      await api.updateProvider(prov.id, {
        baseUrl: editingUrls[prov.id] ?? prov.baseUrl,
        defaultModel: prov.defaultModel,
        apiKey: editingKeys[prov.id] || undefined,
      });
      setEditingKeys((prev) => ({ ...prev, [prov.id]: '' }));
      setFeedback({ type: 'ok', text: `تم تحديث إعدادات ${prov.name} وحمايتها على الخادم.` });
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

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">إدارة مزوّدي الذكاء الاصطناعي والنماذج</h2>
        <p className="text-sm text-slate-400 mt-0.5">
          طبقة مزوّدين موحدة تدعم النماذج المجانية والمحلية (Gemini, OpenRouter Free, Ollama) والنماذج الإضافية
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {providers.map((prov) => (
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
                    {prov.isFree ? 'خيار مجاني / محلي' : 'مزود مدفوع اختياري'} · المستهلك:{' '}
                    <span className="font-mono tabular-nums">
                      {prov.usedTokens.toLocaleString('en-US')}
                    </span>{' '}
                    رمز
                  </div>
                </div>
              </div>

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
            </div>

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

            {prov.type === 'ollama' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">رابط خادم Ollama المحلي</label>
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

            {(prov.type === 'openrouter' || prov.type === 'openai') && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  مفتاح الطرف الثالث ({prov.hasApiKey ? 'محفوظ ومشفّر على الخادم' : 'غير مضاف'})
                </label>
                <input
                  type="password"
                  dir="ltr"
                  value={editingKeys[prov.id] ?? ''}
                  onChange={(e) =>
                    setEditingKeys((prev) => ({ ...prev, [prov.id]: e.target.value }))
                  }
                  placeholder={prov.hasApiKey ? '•••••••••••••••• (اتركه فارغاً للإبقاء على الحالي)' : 'أدخل المفتاح لحفظه مشفراً على الخادم'}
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
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
