import React from 'react';
import { BarChart3, Clock } from 'lucide-react';
import type { AIAgent, AIProvider, ExecutionLog, UsageMetric } from '../shared/types';

interface MonitoringViewProps {
  logs: ExecutionLog[];
  metrics: UsageMetric[];
  agents: AIAgent[];
  providers: AIProvider[];
}

export const MonitoringView: React.FC<MonitoringViewProps> = ({
  logs,
  metrics,
  agents,
  providers,
}) => {
  const totalRequests = metrics.length;
  const successCount = metrics.filter((m) => m.success).length;
  const successRate = totalRequests > 0 ? Math.round((successCount / totalRequests) * 100) : 100;
  const freeTokens = metrics.filter((m) => m.isFreeTier).reduce((s, m) => s + m.totalTokens, 0);
  const paidTokens = metrics.filter((m) => !m.isFreeTier).reduce((s, m) => s + m.totalTokens, 0);
  const totalCostUsd = metrics.reduce((s, m) => s + m.costUsd, 0);

  const agentName = (id: string | null) => agents.find((a) => a.id === id)?.name ?? 'عام';
  const providerName = (id: string | null) =>
    providers.find((p) => p.id === id)?.name ?? id ?? '—';

  return (
    <div className="space-y-6">
      {/* Performance & Cost Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-400 mb-1">إجمالي الطلبات المنفذة</div>
          <div className="text-2xl font-bold text-white tabular-nums">{totalRequests}</div>
          <div className="text-xs text-emerald-400 mt-1 tabular-nums">
            نسبة النجاح: {successRate}%
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-400 mb-1">استهلاك النماذج المجانية</div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {freeTokens.toLocaleString('en-US')}
          </div>
          <div className="text-xs text-slate-400 mt-1">رمز (Gemini / OpenRouter / Ollama)</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-400 mb-1">استهلاك النماذج المدفوعة</div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {paidTokens.toLocaleString('en-US')}
          </div>
          <div className="text-xs text-slate-400 mt-1">رمز</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-400 mb-1">التكلفة التقديرية</div>
          <div className="text-2xl font-bold text-white tabular-nums">
            ${totalCostUsd.toFixed(4)}
          </div>
          <div className="text-xs text-slate-400 mt-1">دولار أمريكي</div>
        </div>
      </div>

      {/* Model Comparison Table */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <BarChart3 className="w-4 h-4 text-emerald-400" />
          <h3 className="text-base font-semibold text-white">تقارير الأداء والاستخدام حسب المساعد</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-3 font-medium">المساعد</th>
                <th className="py-2.5 px-3 font-medium">النموذج</th>
                <th className="py-2.5 px-3 font-medium">الطلبات</th>
                <th className="py-2.5 px-3 font-medium">النجاح</th>
                <th className="py-2.5 px-3 font-medium">الرموز</th>
                <th className="py-2.5 px-3 font-medium">متوسط السرعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {agents.map((ag) => {
                const agMetrics = metrics.filter((m) => m.agentId === ag.id);
                const agTokens = agMetrics.reduce((s, m) => s + m.totalTokens, 0);
                const agOk = agMetrics.filter((m) => m.success).length;
                const avgMs =
                  agMetrics.length > 0
                    ? Math.round(agMetrics.reduce((s, m) => s + m.latencyMs, 0) / agMetrics.length)
                    : 0;
                return (
                  <tr key={ag.id} className="hover:bg-slate-900/40">
                    <td className="py-3 px-3 font-medium text-white">{ag.name}</td>
                    <td className="py-3 px-3 font-mono text-slate-300">{ag.modelName}</td>
                    <td className="py-3 px-3 tabular-nums text-slate-300">{agMetrics.length}</td>
                    <td className="py-3 px-3 tabular-nums text-emerald-400">{agOk}</td>
                    <td className="py-3 px-3 tabular-nums text-slate-300">
                      {agTokens.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 px-3 tabular-nums text-slate-300">{avgMs} ms</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Execution Logs */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <Clock className="w-4 h-4 text-emerald-400" />
          <h3 className="text-base font-semibold text-white">سجل مراقبة التنفيذ والعمليات</h3>
        </div>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-400">
            لا توجد عمليات منفذة مسجلة بعد. شغّل إحدى المهام لمتابعة سجل التنفيذ.
          </p>
        ) : (
          <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
            {logs.map((log) => (
              <div key={log.id} className="py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div>
                  <div className="font-medium text-white">
                    {log.operation} · {agentName(log.agentId)} ({providerName(log.providerId)})
                  </div>
                  <div className="text-slate-400 mt-0.5">
                    {log.errorMessage ? (
                      <span className="text-rose-400">{log.errorMessage}</span>
                    ) : (
                      log.details
                    )}
                  </div>
                </div>
                <div className="text-left font-mono tabular-nums text-slate-400 shrink-0">
                  <div
                    className={
                      log.status === 'success'
                        ? 'text-emerald-400'
                        : log.status === 'failed'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                    }
                  >
                    {log.status === 'success' ? 'ناجح' : log.status === 'failed' ? 'فاشل' : 'جارٍ'}
                    {log.durationMs !== null ? ` · ${log.durationMs}ms` : ''}
                  </div>
                  <div>{new Date(log.startedAt).toLocaleTimeString('ar-EG')}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
