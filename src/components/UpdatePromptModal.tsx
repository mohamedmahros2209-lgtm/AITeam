import React from 'react';
import { ArrowUpCircle, Download, RefreshCw, X } from 'lucide-react';

export interface UpdateModalState {
  phase: 'available' | 'downloading' | 'downloaded';
  currentVersion: string;
  latestVersion: string;
  releaseNotes: string;
  percent: number;
  downloadUrl: string | null;
  isElectronMode: boolean;
}

interface UpdatePromptModalProps {
  state: UpdateModalState | null;
  onConfirmUpdate: () => void;
  onRestartNow: () => void;
  onDefer: () => void;
}

export const UpdatePromptModal: React.FC<UpdatePromptModalProps> = ({
  state,
  onConfirmUpdate,
  onRestartNow,
  onDefer,
}) => {
  if (!state) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="w-full max-w-md bg-[#111827] border border-emerald-500/40 rounded-xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              {state.phase === 'downloaded' ? (
                <RefreshCw className="w-5 h-5" />
              ) : (
                <ArrowUpCircle className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 id="update-dialog-title" className="text-base font-semibold text-white">
                {state.phase === 'downloaded'
                  ? 'تم تثبيت التحديث بنجاح'
                  : state.phase === 'downloading'
                    ? 'جارٍ تنزيل التحديث...'
                    : 'يتوفر تحديث جديد لـ AITeam'}
              </h2>
              <div dir="ltr" className="text-xs text-slate-400 font-mono tabular-nums mt-0.5 text-right">
                v{state.currentVersion} → v{state.latestVersion}
              </div>
            </div>
          </div>

          {state.phase !== 'downloading' && (
            <button
              type="button"
              aria-label="إغلاق نافذة التحديث"
              onClick={onDefer}
              className="p-1 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {state.phase === 'available' && (
          <div className="p-3.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs text-slate-300 leading-relaxed max-h-40 overflow-y-auto whitespace-pre-wrap">
            {state.releaseNotes || 'يتوفر إصدار جديد يتضمن تحسينات وميزات محدثة.'}
          </div>
        )}

        {state.phase === 'downloading' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>جارٍ تنزيل وتجهيز حزمة التحديث</span>
              <span className="font-mono tabular-nums">{state.percent}%</span>
            </div>
            <div className="w-full h-2 bg-[#0B0F17] rounded-full overflow-hidden border border-slate-800">
              <div
                className="h-full bg-emerald-500 transition-all duration-150"
                style={{ width: `${Math.min(100, Math.max(5, state.percent))}%` }}
              />
            </div>
          </div>
        )}

        {state.phase === 'downloaded' && (
          <div className="p-3.5 bg-emerald-950/30 border border-emerald-800/60 rounded-lg text-xs text-emerald-200 leading-relaxed">
            التحديث جاهز للتشغيل. أعد تشغيل التطبيق الآن لتطبيق الإصدار الجديد مع الحفاظ على مشاريعك وقاعدة بياناتك.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          {state.phase === 'available' && (
            <>
              <button
                type="button"
                onClick={onDefer}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg whitespace-nowrap"
              >
                تأجيل لاحقاً
              </button>
              <button
                type="button"
                onClick={onConfirmUpdate}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تحديث الآن</span>
              </button>
            </>
          )}

          {state.phase === 'downloaded' && (
            <>
              <button
                type="button"
                onClick={onDefer}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg whitespace-nowrap"
              >
                لاحقاً عند الإغلاق
              </button>
              <button
                type="button"
                onClick={onRestartNow}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة تشغيل التطبيق الآن</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
