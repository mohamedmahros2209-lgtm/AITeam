import React, { useState } from 'react';
import { Check, GitPullRequest, X } from 'lucide-react';
import { api } from '../lib/api';
import { computeLineDiff } from '../shared/diffEngine';
import type { AIAgent, PendingChange } from '../shared/types';

interface ChangesViewProps {
  changes: PendingChange[];
  agents: AIAgent[];
  selectedProjectId: string;
  onRefresh: () => Promise<void>;
}

export const ChangesView: React.FC<ChangesViewProps> = ({
  changes,
  agents,
  selectedProjectId,
  onRefresh,
}) => {
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [feedback, setFeedback] = useState<string | null>(null);

  const visibleChanges = changes.filter((c) => {
    if (selectedProjectId && c.projectId !== selectedProjectId) return false;
    if (filter === 'pending') return c.status === 'pending';
    return true;
  });

  const agentName = (id: string | null) =>
    agents.find((a) => a.id === id)?.name ?? 'مساعد الذكاء الاصطناعي';

  const handleApprove = async (id: string) => {
    setFeedback(null);
    await api.approveChange(id);
    setFeedback('تم إنشاء نقطة حفظ تلقائية وتطبيق التعديل على ملفات المشروع.');
    await onRefresh();
  };

  const handleReject = async (id: string) => {
    setFeedback(null);
    await api.rejectChange(id);
    setFeedback('تم رفض التعديل المقترح دون المساس بالملف الأصلي.');
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">مراجعة التعديلات واعتمادها (Diff Review)</h2>
          <p className="text-sm text-slate-400 mt-0.5">
            مقارنة التغييرات المقترحة سطراً بسطر والموافقة البشرية قبل التعديل الفعلي على الملفات
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setFilter('pending')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              filter === 'pending' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            بانتظار الموافقة
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              filter === 'all' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            سجل جميع التعديلات
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3.5 bg-emerald-950/40 border border-emerald-800 rounded-lg text-sm text-emerald-200">
          {feedback}
        </div>
      )}

      {visibleChanges.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-2">
          <GitPullRequest className="w-8 h-8 text-slate-500 mx-auto" />
          <div className="text-sm font-medium text-white">لا توجد تعديلات مقترحة حالياً</div>
          <p className="text-xs text-slate-400">
            عند تشغيل المهام عبر المنسق، ستظهر هنا الفروقات المقترحة للمراجعة والاعتماد.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {visibleChanges.map((ch) => {
            const diff = computeLineDiff(ch.oldContent, ch.newContent);
            return (
              <div
                key={ch.id}
                className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden"
              >
                <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="font-mono text-sm font-semibold text-white">{ch.filePath}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {agentName(ch.agentId)} · {ch.reason} ·{' '}
                      <span className="text-emerald-400 font-mono tabular-nums">
                        +{diff.additions}
                      </span>{' '}
                      /{' '}
                      <span className="text-rose-400 font-mono tabular-nums">
                        -{diff.deletions}
                      </span>
                    </div>
                  </div>

                  {ch.status === 'pending' ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleApprove(ch.id)}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>اعتماد وتطبيق</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReject(ch.id)}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-800 hover:bg-rose-900/60 text-slate-200 text-xs font-medium rounded-lg whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>رفض</span>
                      </button>
                    </div>
                  ) : (
                    <span
                      className={`text-xs font-medium ${
                        ch.status === 'approved' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {ch.status === 'approved' ? 'معتمد ومطبّق' : 'مرفوض'} ({ch.reviewedBy})
                    </span>
                  )}
                </div>

                <div dir="ltr" className="bg-[#0B0F17] p-3 font-mono text-xs overflow-x-auto max-h-80">
                  {diff.lines.map((line, i) => (
                    <div
                      key={i}
                      className={`flex items-start px-2 py-0.5 ${
                        line.type === 'added'
                          ? 'bg-emerald-950/40 text-emerald-200'
                          : line.type === 'removed'
                            ? 'bg-rose-950/40 text-rose-200'
                            : 'text-slate-400'
                      }`}
                    >
                      <span className="w-10 shrink-0 text-slate-600 select-none tabular-nums">
                        {line.lineNumberOld ?? ''}
                      </span>
                      <span className="w-10 shrink-0 text-slate-600 select-none tabular-nums">
                        {line.lineNumberNew ?? ''}
                      </span>
                      <span className="w-4 shrink-0 select-none">
                        {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                      </span>
                      <span className="whitespace-pre">{line.content}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
