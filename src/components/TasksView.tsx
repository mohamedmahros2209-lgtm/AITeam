import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  Clock,
  FolderGit2,
  GitBranch,
  Lock,
  Play,
  Plus,
  Scale,
} from 'lucide-react';
import { api } from '../lib/api';
import { checkTaskDependencies } from '../shared/routerLogic';
import type {
  AIAgent,
  DecisionRecord,
  MemoryEntry,
  Project,
  ProjectStatus,
  Task,
  TaskHandoff,
  TaskPriority,
  TaskStatus,
} from '../shared/types';

interface TasksViewProps {
  projects: Project[];
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  tasks: Task[];
  agents: AIAgent[];
  handoffs: TaskHandoff[];
  decisions: DecisionRecord[];
  memories: MemoryEntry[];
  onRefresh: () => Promise<void>;
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  new: 'جديد',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  failed: 'فاشل',
  paused: 'متوقف',
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: 'عالية',
  medium: 'متوسطة',
  low: 'منخفضة',
};

export const TasksView: React.FC<TasksViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  tasks,
  agents,
  handoffs,
  decisions,
  memories,
  onRefresh,
}) => {
  const [projectGroup, setProjectGroup] = useState<'all' | ProjectStatus>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('high');
  const [pipelineMode, setPipelineMode] = useState<'sequential' | 'single'>('sequential');
  const [assignedAgentId, setAssignedAgentId] = useState('');
  const [dependencyId, setDependencyId] = useState('');
  const [savingTask, setSavingTask] = useState(false);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Decision / Memory quick forms
  const [decTitle, setDecTitle] = useState('');
  const [decText, setDecText] = useState('');
  const [decRationale, setDecRationale] = useState('');
  const [memKey, setMemKey] = useState('');
  const [memContent, setMemContent] = useState('');

  const inProgressProjects = useMemo(
    () => projects.filter((p) => p.status !== 'completed'),
    [projects],
  );
  const completedProjects = useMemo(
    () => projects.filter((p) => p.status === 'completed'),
    [projects],
  );

  const visibleProjects =
    projectGroup === 'in_progress'
      ? inProgressProjects
      : projectGroup === 'completed'
        ? completedProjects
        : projects;

  const activeProject =
    visibleProjects.find((p) => p.id === selectedProjectId) ?? visibleProjects[0] ?? null;

  const handleGroupChange = (group: 'all' | ProjectStatus) => {
    setProjectGroup(group);
    const list =
      group === 'in_progress'
        ? inProgressProjects
        : group === 'completed'
          ? completedProjects
          : projects;
    if (list.length > 0 && !list.some((p) => p.id === selectedProjectId)) {
      onSelectProject(list[0].id);
    }
  };

  const activeProjectId = activeProject?.id ?? '';

  const projectTasks = activeProjectId
    ? tasks.filter((t) => t.projectId === activeProjectId)
    : [];
  const filteredTasks =
    statusFilter === 'all'
      ? projectTasks
      : projectTasks.filter((t) => t.status === statusFilter);

  const projectHandoffs = activeProjectId
    ? handoffs.filter((h) => h.projectId === activeProjectId)
    : [];
  const projectDecisions = activeProjectId
    ? decisions.filter((d) => d.projectId === activeProjectId)
    : [];
  const projectMemories = activeProjectId
    ? memories.filter((m) => m.projectId === activeProjectId)
    : [];

  const agentName = (id: string | null) =>
    agents.find((a) => a.id === id)?.name ?? 'توجيه تلقائي';

  const createTaskWithOption = async (runImmediately: boolean) => {
    if (!activeProjectId || !title.trim() || savingTask) return;
    setSavingTask(true);
    setFeedback(null);
    try {
      const created = await api.createTask({
        projectId: activeProjectId,
        title: title.trim(),
        description: description.trim(),
        priority,
        pipelineMode,
        assignedAgentId: assignedAgentId || null,
        dependencyIds: dependencyId ? [dependencyId] : [],
      });
      setTitle('');
      setDescription('');
      setDependencyId('');
      setShowCreate(false);
      await onRefresh();
      if (runImmediately) {
        await handleRunTask(created.id);
      } else {
        setFeedback({
          type: 'ok',
          text: 'تم إنشاء المهمة. اضغط «ابدأ التنفيذ الآن» بجانبها عندما تكون جاهزاً لتشغيل الفريق.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إنشاء المهمة.',
      });
    } finally {
      setSavingTask(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    await createTaskWithOption(true);
  };

  const handleRunTask = async (taskId: string) => {
    setRunningTaskId(taskId);
    setFeedback(null);
    try {
      const res = await api.runTask(taskId);
      setFeedback({
        type: 'ok',
        text: `اكتمل تنفيذ المهمة (${res.handoffsCount} عملية تسليم بين المساعدين، ${res.stagedChangesCount} تعديل بانتظار المراجعة).`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'فشل تشغيل المهمة عبر المنسق.',
      });
      await onRefresh();
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleStatusChange = async (taskId: string, nextStatus: TaskStatus) => {
    setFeedback(null);
    try {
      await api.updateTask(taskId, { status: nextStatus });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث الحالة.',
      });
    }
  };

  const handleAddDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !decTitle.trim() || !decText.trim()) return;
    try {
      await api.createDecision({
        projectId: activeProjectId,
        title: decTitle.trim(),
        decisionText: decText.trim(),
        technicalRationale: decRationale.trim(),
      });
      setDecTitle('');
      setDecText('');
      setDecRationale('');
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ القرار.',
      });
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !memKey.trim() || !memContent.trim()) return;
    try {
      await api.createMemory({
        projectId: activeProjectId,
        scope: 'project',
        keyName: memKey.trim(),
        content: memContent.trim(),
      });
      setMemKey('');
      setMemContent('');
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ الذاكرة.',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Separated Project Classification & Switcher */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => handleGroupChange('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                projectGroup === 'all'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              كل المشاريع ({projects.length})
            </button>
            <button
              type="button"
              onClick={() => handleGroupChange('in_progress')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                projectGroup === 'in_progress'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>المشاريع تحت التنفيذ ({inProgressProjects.length})</span>
            </button>
            <button
              type="button"
              onClick={() => handleGroupChange('completed')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                projectGroup === 'completed'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>المشاريع المنتهية ({completedProjects.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <FolderGit2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <select
              aria-label="اختيار المشروع"
              value={activeProject?.id ?? ''}
              onChange={(e) => onSelectProject(e.target.value)}
              disabled={visibleProjects.length === 0}
              className="px-3 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500 disabled:opacity-50"
            >
              {visibleProjects.length === 0 ? (
                <option value="">لا توجد مشاريع في هذه القائمة</option>
              ) : (
                <>
                  {projectGroup === 'all' && inProgressProjects.length > 0 && (
                    <optgroup label="المشاريع تحت التنفيذ">
                      {inProgressProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {projectGroup === 'all' && completedProjects.length > 0 && (
                    <optgroup label="المشاريع المنتهية">
                      {completedProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {projectGroup !== 'all' &&
                    visibleProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </>
              )}
            </select>
          </div>
        </div>

        {activeProject && (
          <div className="text-xs text-slate-400">
            حالة المشروع:{' '}
            <span
              className={
                activeProject.status === 'completed'
                  ? 'text-emerald-400 font-medium'
                  : 'text-amber-400 font-medium'
              }
            >
              {activeProject.status === 'completed' ? 'منتهي' : 'تحت التنفيذ'}
            </span>
          </div>
        )}
      </div>

      {/* Filter & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
          {(['all', 'new', 'in_progress', 'completed', 'failed', 'paused'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {st === 'all' ? 'الكل' : STATUS_LABELS[st]}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={!activeProject}
          onClick={() => setShowCreate((v) => !v)}
          className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium rounded-lg whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>مهمة جديدة</span>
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

      {showCreate && activeProject && (
        <form
          onSubmit={handleCreateTask}
          className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="task-title" className="block text-xs text-slate-400 mb-1.5">
                عنوان المهمة (داخل: {activeProject.name})
              </label>
              <input
                id="task-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: إضافة التحقق من صلاحيات المستخدم"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="task-priority" className="block text-xs text-slate-400 mb-1.5">
                الأولوية ونمط التنفيذ
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  id="task-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  className="px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
                >
                  <option value="high">أولوية عالية</option>
                  <option value="medium">أولوية متوسطة</option>
                  <option value="low">أولوية منخفضة</option>
                </select>
                <select
                  aria-label="نمط التنفيذ"
                  value={pipelineMode}
                  onChange={(e) => setPipelineMode(e.target.value as 'sequential' | 'single')}
                  className="px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
                >
                  <option value="sequential">سلسلة وكلاء متتابعة</option>
                  <option value="single">مساعد واحد مباشر</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="task-desc" className="block text-xs text-slate-400 mb-1.5">
              المتطلبات والتفاصيل
            </label>
            <textarea
              id="task-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="اشرح المطلوب تنفيذه والملفات المستهدفة..."
              className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="task-agent" className="block text-xs text-slate-400 mb-1.5">
                توجيه لمساعد محدد (اختياري)
              </label>
              <select
                id="task-agent"
                value={assignedAgentId}
                onChange={(e) => setAssignedAgentId(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              >
                <option value="">توجيه ذكي تلقائي حسب التخصص</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.roleTitle})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="task-dep" className="block text-xs text-slate-400 mb-1.5">
                مهمة يجب أن تكتمل أولاً (اعتمادية)
              </label>
              <select
                id="task-dep"
                value={dependencyId}
                onChange={(e) => setDependencyId(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
              >
                <option value="">بدون اعتمادية مسبقة</option>
                {projectTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({STATUS_LABELS[t.status]})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingTask || runningTaskId !== null}
              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-medium rounded-lg whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              <span>{savingTask ? 'جارٍ الحفظ والتشغيل...' : 'حفظ وتشغيل المهمة فوراً'}</span>
            </button>
            <button
              type="button"
              disabled={savingTask}
              onClick={() => void createTaskWithOption(false)}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-200 text-sm font-medium rounded-lg whitespace-nowrap"
            >
              حفظ المهمة فقط
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-slate-400 text-sm rounded-lg whitespace-nowrap"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {/* Actionable start guide when new tasks await execution */}
      {activeProject &&
        (() => {
          const runnableNew = projectTasks.find(
            (t) => t.status === 'new' && checkTaskDependencies(t, tasks).canRun,
          );
          const newCount = projectTasks.filter((t) => t.status === 'new').length;
          if (!runnableNew || newCount === 0) return null;
          return (
            <div className="bg-emerald-950/25 border border-emerald-500/30 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-white">
                  لديك <span className="tabular-nums">{newCount}</span> مهمة جديدة جاهزة لبدء العمل
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  المهام لا تبدأ تلقائياً بعد الإنشاء. اضغط «ابدأ التنفيذ الآن» ليقوم فريق الذكاء الاصطناعي بتنفيذ المهمة واقتراح تعديلات الملفات لمراجعتها.
                </p>
              </div>
              <button
                type="button"
                disabled={runningTaskId !== null}
                onClick={() => handleRunTask(runnableNew.id)}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>
                  {runningTaskId === runnableNew.id
                    ? 'جارٍ التنفيذ...'
                    : `ابدأ تشغيل «${runnableNew.title}»`}
                </span>
              </button>
            </div>
          );
        })()}

      {/* Tasks List */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl divide-y divide-slate-800">
        {!activeProject ? (
          <div className="p-8 text-center text-sm text-slate-400">
            لا توجد مشاريع في هذه الفئة لعرض مهامها.
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            لا توجد مهام مطابقة للتصفية الحالية داخل مشروع «{activeProject.name}».
          </div>
        ) : (
          filteredTasks.map((task) => {
            const depCheck = checkTaskDependencies(task, tasks);
            const isRunning = runningTaskId === task.id;
            return (
              <div
                key={task.id}
                className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span
                      className={
                        task.status === 'completed'
                          ? 'text-emerald-400 font-medium'
                          : task.status === 'failed'
                            ? 'text-rose-400 font-medium'
                            : task.status === 'in_progress'
                              ? 'text-amber-400 font-medium'
                              : 'text-slate-300 font-medium'
                      }
                    >
                      {STATUS_LABELS[task.status]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>الأولوية: {PRIORITY_LABELS[task.priority]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{agentName(task.assignedAgentId)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {task.pipelineMode === 'sequential'
                        ? 'تنفيذ متتابع (Handoff)'
                        : 'تنفيذ مباشر'}
                    </span>
                  </div>

                  <h3 className="text-base font-semibold text-white">{task.title}</h3>
                  {task.description && (
                    <p className="text-sm text-slate-400 leading-relaxed">{task.description}</p>
                  )}

                  {!depCheck.canRun && (
                    <div className="text-xs text-amber-400 flex items-center gap-1.5 pt-1">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        بانتظار اكتمال: {depCheck.blockedBy.map((b) => b.title).join('، ')}
                      </span>
                    </div>
                  )}

                  {task.resultSummary && (
                    <div className="mt-2 p-3 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs text-slate-300 leading-relaxed">
                      {task.resultSummary}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <select
                    aria-label={`تغيير حالة ${task.title}`}
                    value={task.status}
                    onChange={(e) => handleStatusChange(task.id, e.target.value as TaskStatus)}
                    className="px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-slate-200"
                  >
                    <option value="new">جديد</option>
                    <option value="in_progress">قيد التنفيذ</option>
                    <option value="completed">مكتمل</option>
                    <option value="paused">متوقف</option>
                    <option value="failed">فاشل</option>
                  </select>

                  <button
                    type="button"
                    disabled={isRunning || !depCheck.canRun}
                    onClick={() => handleRunTask(task.id)}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>
                      {isRunning
                        ? 'جارٍ التنفيذ...'
                        : task.status === 'new' || task.status === 'failed'
                          ? 'ابدأ التنفيذ الآن'
                          : 'تشغيل عبر المنسّق'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Handoff Chain + Decisions + Memory */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <ArrowLeftRight className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">سجل تسليم المهام (Handoff)</h3>
          </div>
          {projectHandoffs.length === 0 ? (
            <p className="text-xs text-slate-400">
              ستظهر هنا انتقالات السياق بين المساعدين عند تشغيل المهام.
            </p>
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto">
              {projectHandoffs.map((h) => (
                <div
                  key={h.id}
                  className="p-3 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs"
                >
                  <div className="flex items-center justify-between text-emerald-400 mb-1">
                    <span>
                      الخطوة {h.stepOrder}: {agentName(h.fromAgentId)} ← {agentName(h.toAgentId)}
                    </span>
                    <GitBranch className="w-3.5 h-3.5" />
                  </div>
                  <p className="text-slate-300 leading-relaxed">{h.handoffPayload}</p>
                  <div className="text-slate-500 mt-1">{h.validationNotes}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Scale className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">سجل القرارات الفنية</h3>
          </div>
          <form onSubmit={handleAddDecision} className="space-y-2 mb-4">
            <input
              type="text"
              aria-label="عنوان القرار"
              value={decTitle}
              onChange={(e) => setDecTitle(e.target.value)}
              placeholder="عنوان القرار"
              className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            />
            <input
              type="text"
              aria-label="نص القرار"
              value={decText}
              onChange={(e) => setDecText(e.target.value)}
              placeholder="تفاصيل القرار والمبرر الفني"
              className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            />
            <button
              type="submit"
              disabled={!activeProjectId}
              className="w-full py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs text-white rounded-lg"
            >
              توثيق قرار جديد
            </button>
          </form>
          <div className="space-y-2.5 max-h-48 overflow-y-auto">
            {projectDecisions.map((d) => (
              <div
                key={d.id}
                className="p-3 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs"
              >
                <div className="font-medium text-white">{d.title}</div>
                <div className="text-slate-300 mt-1">{d.decisionText}</div>
                <div className="text-slate-500 mt-1">المبرر: {d.technicalRationale}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <BookOpen className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">ذاكرة المشروع والسياق</h3>
          </div>
          <form onSubmit={handleAddMemory} className="space-y-2 mb-4">
            <input
              type="text"
              aria-label="موضوع الذاكرة"
              value={memKey}
              onChange={(e) => setMemKey(e.target.value)}
              placeholder="موضوع المعلومة (مثال: معايير التسمية)"
              className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            />
            <input
              type="text"
              aria-label="محتوى الذاكرة"
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder="التفاصيل المحفوظة في السياق"
              className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            />
            <button
              type="submit"
              disabled={!activeProjectId}
              className="w-full py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs text-white rounded-lg"
            >
              حفظ في الذاكرة
            </button>
          </form>
          <div className="space-y-2.5 max-h-48 overflow-y-auto">
            {projectMemories.map((m) => (
              <div
                key={m.id}
                className="p-3 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs"
              >
                <div className="font-medium text-emerald-400">{m.keyName}</div>
                <div className="text-slate-300 mt-1">{m.content}</div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
