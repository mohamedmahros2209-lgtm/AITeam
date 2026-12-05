import React from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  FolderGit2,
  GitPullRequest,
  ListChecks,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  AIAgent,
  AIProvider,
  PendingChange,
  Project,
  Task,
  TaskHandoff,
  UsageMetric,
} from '../shared/types';

export type NavTab =
  | 'overview'
  | 'projects'
  | 'tasks'
  | 'team'
  | 'chat'
  | 'providers'
  | 'changes'
  | 'monitoring'
  | 'settings';

interface OverviewViewProps {
  projects: Project[];
  tasks: Task[];
  agents: AIAgent[];
  providers: AIProvider[];
  pendingChanges: PendingChange[];
  handoffs: TaskHandoff[];
  metrics: UsageMetric[];
  onNavigate: (tab: NavTab) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  projects,
  tasks,
  agents,
  providers,
  pendingChanges,
  handoffs,
  metrics,
  onNavigate,
}) => {
  const completedTasks = tasks.filter((t) => t.status === 'completed').length;
  const activeAgents = agents.filter((a) => a.active).length;
  const connectedProviders = providers.filter((p) => p.status === 'connected').length;
  const pendingReviewCount = pendingChanges.filter((c) => c.status === 'pending').length;
  const totalTokens = metrics.reduce((sum, m) => sum + m.totalTokens, 0);
  const totalCost = metrics.reduce((sum, m) => sum + m.costUsd, 0);

  return (
    <div className="space-y-8">
      {/* Primary KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-400 text-sm mb-2">
            <span>المشاريع تحت التنفيذ</span>
            <FolderGit2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {projects.filter((p) => p.status !== 'completed').length}
          </div>
          <div className="text-xs text-slate-400 mt-1 tabular-nums">
            {projects.filter((p) => p.status === 'completed').length} منتهي · مساحات عمل محمية بنقاط حفظ
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-400 text-sm mb-2">
            <span>إنجاز المهام</span>
            <ListChecks className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {completedTasks} / {tasks.length}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            مهام مكتملة · {handoffs.length} عملية تسليم سياق
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-400 text-sm mb-2">
            <span>فريق المساعدين والمزوّدين</span>
            <Users className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {activeAgents} مساعد · {connectedProviders} مزوّد
          </div>
          <div className="text-xs text-slate-400 mt-1">
            طبقة موحدة تدعم المجاني والمحلي
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-400 text-sm mb-2">
            <span>مراجعات واستهلاك الرموز</span>
            <GitPullRequest className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-white tabular-nums">
            {pendingReviewCount} بانتظار الموافقة
          </div>
          <div className="text-xs text-slate-400 mt-1 tabular-nums">
            {totalTokens.toLocaleString('en-US')} رمز · ${totalCost.toFixed(4)}
          </div>
        </div>
      </div>

      {/* Architectural Workflow Flow (from user's diagram) */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-lg font-semibold text-white">تدفق العمل المعماري للمنصة</h2>
            <p className="text-sm text-slate-400 mt-0.5">
              فصل كامل بين منطق إدارة المهام وطبقة مزودي الذكاء الاصطناعي الموحدة
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('tasks')}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <span>تشغيل مهمة جديدة</span>
            <ArrowLeft className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          {[
            {
              step: '01',
              title: 'المستخدم والمشروع',
              desc: 'إنشاء أو استيراد مشروع مع حماية الملفات الحساسة',
              tab: 'projects' as NavTab,
            },
            {
              step: '02',
              title: 'مدير المهام والاعتماديات',
              desc: 'تقسيم المتطلبات وترتيب الأولويات والاعتماديات',
              tab: 'tasks' as NavTab,
            },
            {
              step: '03',
              title: 'AI Orchestrator',
              desc: 'توجيه المهمة وتنسيق التسليم المتتابع والذاكرة',
              tab: 'team' as NavTab,
            },
            {
              step: '04',
              title: 'AI Provider Manager',
              desc: 'واجهة موحدة لـ Gemini و OpenRouter و Ollama و OpenAI',
              tab: 'providers' as NavTab,
            },
            {
              step: '05',
              title: 'المراجعة والنتيجة النهائية',
              desc: 'فحص الفروقات والموافقة البشرية ونقاط الحفظ',
              tab: 'changes' as NavTab,
            },
          ].map((stage) => (
            <button
              key={stage.step}
              type="button"
              onClick={() => onNavigate(stage.tab)}
              className="text-right p-4 bg-[#0B0F17] hover:bg-slate-900/90 border border-slate-800 hover:border-emerald-500/40 rounded-lg transition-colors"
            >
              <div className="text-xs font-mono text-emerald-400 tabular-nums mb-1.5">
                {stage.step}
              </div>
              <div className="text-sm font-semibold text-white mb-1">{stage.title}</div>
              <div className="text-xs text-slate-400 leading-relaxed">{stage.desc}</div>
            </button>
          ))}
        </div>
      </section>

      {/* Recent Projects & Pending Approvals Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-white">أحدث المشاريع</h3>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs text-emerald-400 hover:text-emerald-300 whitespace-nowrap"
            >
              إدارة المشاريع
            </button>
          </div>
          {projects.length === 0 ? (
            <p className="text-sm text-slate-400">لا توجد مشاريع مسجلة بعد.</p>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {projects.slice(0, 4).map((p) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white truncate">{p.name}</div>
                    <div className="text-xs text-slate-400 truncate mt-0.5">
                      {p.status === 'completed' ? 'منتهي' : 'تحت التنفيذ'} ·{' '}
                      {p.sourceType === 'imported' ? 'مشروع مستورد' : 'مساحة عمل جديدة'} ·{' '}
                      {p.gitEnabled ? 'Git مفعّل' : 'بدون Git'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('projects')}
                    className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md whitespace-nowrap shrink-0"
                  >
                    فتح
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[#111827] border border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-white">المزوّدون وحالة الاتصال</h3>
            <button
              type="button"
              onClick={() => onNavigate('providers')}
              className="text-xs text-emerald-400 hover:text-emerald-300 whitespace-nowrap"
            >
              إعدادات النماذج
            </button>
          </div>
          <div className="divide-y divide-slate-800/80">
            {providers.map((prov) => (
              <div key={prov.id} className="py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white flex items-center gap-2">
                    <Cpu className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{prov.name}</span>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5 truncate">
                    <span className="font-mono" dir="ltr">{prov.defaultModel}</span>
                    <span> · </span>
                    <span>{prov.isFree ? 'مجاني' : 'مدفوع'}</span>
                  </div>
                </div>
                <div className="text-xs shrink-0 flex items-center gap-1.5">
                  {prov.status === 'connected' ? (
                    <span className="text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      متصل
                    </span>
                  ) : prov.status === 'unreachable' ? (
                    <span className="text-rose-400">متعذر الاتصال</span>
                  ) : (
                    <span className="text-amber-400">غير متصل</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Supporting Systems Notice */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
          <div className="text-sm text-slate-300">
            الأنظمة المساندة تعمل عبر جميع المراحل: الذاكرة والسياق، سجل القرارات، النسخ الاحتياطي، مراقبة الأداء، والأمان.
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-lg whitespace-nowrap shrink-0"
        >
          الإعدادات والتحديثات والأمان
        </button>
      </div>
    </div>
  );
};
