import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileCode2,
  FolderPlus,
  FolderUp,
  History,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  Project,
  ProjectFileEntry,
  ProjectSnapshot,
  ProjectStatus,
} from '../shared/types';

interface ProjectsViewProps {
  projects: Project[];
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  onRefresh: () => Promise<void>;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onRefresh,
}) => {
  const [files, setFiles] = useState<ProjectFileEntry[]>([]);
  const [snapshots, setSnapshots] = useState<ProjectSnapshot[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [newFilePath, setNewFilePath] = useState('');
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const inProgressProjects = projects.filter((p) => p.status !== 'completed');
  const completedProjects = projects.filter((p) => p.status === 'completed');

  const selectedProject = projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;

  const loadProjectDetails = async (projectId: string) => {
    setLoadingFiles(true);
    try {
      const [fileList, snapList] = await Promise.all([
        api.listProjectFiles(projectId),
        api.listSnapshots(projectId),
      ]);
      setFiles(fileList);
      setSnapshots(snapList);
      const firstFile = fileList.find((f) => !f.isDirectory);
      if (firstFile) {
        const res = await api.readProjectFile(projectId, firstFile.path);
        setActiveFilePath(firstFile.path);
        setFileContent(res.content);
      } else {
        setActiveFilePath(null);
        setFileContent('');
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحميل ملفات المشروع.',
      });
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    if (selectedProject) {
      loadProjectDetails(selectedProject.id);
    } else {
      setFiles([]);
      setSnapshots([]);
      setActiveFilePath(null);
      setFileContent('');
    }
  }, [selectedProject?.id]);

  const handleOpenFile = async (filePath: string) => {
    if (!selectedProject) return;
    setFeedback(null);
    try {
      const res = await api.readProjectFile(selectedProject.id, filePath);
      setActiveFilePath(filePath);
      setFileContent(res.content);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر قراءة الملف.',
      });
    }
  };

  const handleSaveFile = async () => {
    if (!selectedProject || !activeFilePath) return;
    setFeedback(null);
    try {
      await api.writeProjectFile(selectedProject.id, activeFilePath, fileContent);
      setFeedback({ type: 'ok', text: `تم حفظ ${activeFilePath} بنجاح.` });
      await loadProjectDetails(selectedProject.id);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ الملف.',
      });
    }
  };

  const handleCreateNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || !newFilePath.trim()) return;
    setFeedback(null);
    try {
      await api.writeProjectFile(selectedProject.id, newFilePath.trim(), '// ملف جديد\n');
      const created = newFilePath.trim();
      setNewFilePath('');
      setFeedback({ type: 'ok', text: `تم إنشاء الملف ${created}` });
      await loadProjectDetails(selectedProject.id);
      await handleOpenFile(created);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تم رفض إنشاء الملف.',
      });
    }
  };

  const handleDeleteFile = async (filePath: string) => {
    if (!selectedProject) return;
    setFeedback(null);
    try {
      await api.deleteProjectFile(selectedProject.id, filePath);
      setFeedback({ type: 'ok', text: `تم حذف ${filePath}` });
      await loadProjectDetails(selectedProject.id);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف الملف.',
      });
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    setFeedback(null);
    try {
      const res = await api.createProject({
        name: newProjName.trim(),
        description: newProjDesc.trim(),
        sourceType: 'created',
      });
      setNewProjName('');
      setNewProjDesc('');
      setShowNewProject(false);
      await onRefresh();
      onSelectProject(res.project.id);
      setFeedback({ type: 'ok', text: `تم إنشاء مشروع "${res.project.name}" بنجاح.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إنشاء المشروع.',
      });
    }
  };

  const handleImportFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setFeedback(null);
    const importedFiles: Array<{ path: string; content: string }> = [];
    let rootFolderName = 'مشروع مستورد';

    const maxToRead = Math.min(fileList.length, 60);
    for (let i = 0; i < maxToRead; i++) {
      const file = fileList[i];
      const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
      if (i === 0 && rel.includes('/')) {
        rootFolderName = rel.split('/')[0];
      }
      const strippedRel = rel.includes('/') ? rel.split('/').slice(1).join('/') : rel;
      if (file.size > 250_000) continue;
      const text = await file.text();
      importedFiles.push({ path: strippedRel, content: text });
    }

    try {
      const res = await api.createProject({
        name: rootFolderName,
        description: `مشروع مستورد من الجهاز (${importedFiles.length} ملف مفحوص)`,
        sourceType: 'imported',
        importedFiles,
      });
      await onRefresh();
      onSelectProject(res.project.id);
      setFeedback({
        type: 'ok',
        text: `تم استيراد ${res.importedCount} ملف (تم استبعاد ${res.skippedExcludedCount} ملف حساس/غير مطلوب تلقائياً).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر استيراد المشروع.',
      });
    }
    e.target.value = '';
  };

  const handleToggleProjectStatus = async (project: Project) => {
    setFeedback(null);
    const nextStatus: ProjectStatus =
      project.status === 'completed' ? 'in_progress' : 'completed';
    try {
      await api.updateProject(project.id, { status: nextStatus });
      await onRefresh();
      setFeedback({
        type: 'ok',
        text:
          nextStatus === 'completed'
            ? `تم نقل "${project.name}" إلى قائمة المشاريع المنتهية.`
            : `تمت إعادة "${project.name}" إلى قائمة المشاريع تحت التنفيذ.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة المشروع.',
      });
    }
  };

  const handleConfirmDeleteProject = async (project: Project) => {
    setDeletingId(project.id);
    setFeedback(null);
    try {
      await api.deleteProject(project.id);
      const remaining = projects.filter((p) => p.id !== project.id);
      setConfirmDeleteId(null);
      await onRefresh();
      onSelectProject(remaining[0]?.id ?? '');
      setFeedback({
        type: 'ok',
        text: `تم حذف مشروع "${project.name}" وجميع مهامه وملفاته بنجاح.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف المشروع.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreateSnapshot = async () => {
    if (!selectedProject) return;
    setFeedback(null);
    try {
      await api.createSnapshot(
        selectedProject.id,
        `نقطة حفظ ${new Date().toLocaleTimeString('ar-EG')}`,
        'حفظ يدوي لنسخة المشروع',
      );
      setFeedback({ type: 'ok', text: 'تم إنشاء نقطة الحفظ وتوثيقها في السجل.' });
      await loadProjectDetails(selectedProject.id);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إنشاء نقطة الحفظ.',
      });
    }
  };

  const handleRestoreSnapshot = async (snapId: string) => {
    if (!selectedProject) return;
    setFeedback(null);
    try {
      const res = await api.restoreSnapshot(selectedProject.id, snapId);
      setFeedback({
        type: 'ok',
        text: `تمت استعادة النسخة الاحتياطية (${res.restoredCount} ملف).`,
      });
      await loadProjectDetails(selectedProject.id);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر استعادة النسخة.',
      });
    }
  };

  const renderProjectCard = (project: Project) => {
    const isSelected = selectedProject?.id === project.id;
    const isCompleted = project.status === 'completed';
    const isConfirming = confirmDeleteId === project.id;

    return (
      <div
        key={project.id}
        className={`p-3.5 rounded-lg border transition-colors ${
          isSelected
            ? 'bg-emerald-500/10 border-emerald-500/40'
            : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectProject(project.id)}
            className="text-right min-w-0 flex-1"
          >
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white truncate">{project.name}</span>
              {isSelected && (
                <span className="text-[11px] text-emerald-400 font-medium shrink-0">
                  (مفتوح)
                </span>
              )}
            </div>
            {project.description && (
              <p className="text-xs text-slate-400 mt-1 line-clamp-1">{project.description}</p>
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleToggleProjectStatus(project)}
              title={isCompleted ? 'إعادة للتنفيذ' : 'تحديد كمنتهي'}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                isCompleted
                  ? 'bg-slate-800 hover:bg-slate-700 text-amber-300'
                  : 'bg-slate-800 hover:bg-slate-700 text-emerald-300'
              }`}
            >
              {isCompleted ? 'إعادة للتنفيذ' : 'إنهاء المشروع'}
            </button>
            <button
              type="button"
              aria-label={`حذف مشروع ${project.name}`}
              onClick={() =>
                setConfirmDeleteId((prev) => (prev === project.id ? null : project.id))
              }
              className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-950/30 rounded-md transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {isConfirming && (
          <div className="mt-3 pt-3 border-t border-rose-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-rose-300">
              هل تريد حذف هذا المشروع وجميع ملفاته ومهامه نهائياً؟
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deletingId === project.id}
                onClick={() => handleConfirmDeleteProject(project)}
                className="px-3 py-1 bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white font-medium rounded-md whitespace-nowrap"
              >
                {deletingId === project.id ? 'جارٍ الحذف...' : 'تأكيد الحذف نهائياً'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-md whitespace-nowrap"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === 'all'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              الكل ({projects.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('in_progress')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === 'in_progress'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              تحت التنفيذ ({inProgressProjects.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('completed')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === 'completed'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              المنتهية ({completedProjects.length})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={handleImportFolder}
          />
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="flex items-center gap-2 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm rounded-lg transition-colors whitespace-nowrap"
          >
            <FolderUp className="w-4 h-4 text-emerald-400" />
            <span>استيراد مجلد من الجهاز</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewProject((v) => !v)}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" />
            <span>مشروع جديد</span>
          </button>
        </div>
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

      {showNewProject && (
        <form
          onSubmit={handleCreateProject}
          className="bg-[#111827] border border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4 items-end"
        >
          <div>
            <label htmlFor="new-proj-name" className="block text-xs text-slate-400 mb-1.5">
              اسم المشروع
            </label>
            <input
              id="new-proj-name"
              type="text"
              required
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="مثال: نظام إدارة المخزون"
              className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="new-proj-desc" className="block text-xs text-slate-400 mb-1.5">
              الوصف المختصر
            </label>
            <input
              id="new-proj-desc"
              type="text"
              value={newProjDesc}
              onChange={(e) => setNewProjDesc(e.target.value)}
              placeholder="وصف أهداف المشروع"
              className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium rounded-lg whitespace-nowrap"
            >
              إنشاء المشروع
            </button>
            <button
              type="button"
              onClick={() => setShowNewProject(false)}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-lg whitespace-nowrap"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {/* Separated Project Lists: In Progress vs Completed */}
      <div
        className={`grid grid-cols-1 ${
          statusFilter === 'all' ? 'lg:grid-cols-2' : ''
        } gap-6`}
      >
        {(statusFilter === 'all' || statusFilter === 'in_progress') && (
          <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">المشاريع تحت التنفيذ</h3>
              </div>
              <span className="text-xs text-slate-400 tabular-nums">
                {inProgressProjects.length} مشروع
              </span>
            </div>
            {inProgressProjects.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                لا توجد مشاريع قيد التنفيذ حالياً.
              </p>
            ) : (
              <div className="space-y-2.5">{inProgressProjects.map(renderProjectCard)}</div>
            )}
          </section>
        )}

        {(statusFilter === 'all' || statusFilter === 'completed') && (
          <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">المشاريع المنتهية</h3>
              </div>
              <span className="text-xs text-slate-400 tabular-nums">
                {completedProjects.length} مشروع
              </span>
            </div>
            {completedProjects.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                لم يتم نقل أي مشروع إلى قائمة المنتهية بعد.
              </p>
            ) : (
              <div className="space-y-2.5">{completedProjects.map(renderProjectCard)}</div>
            )}
          </section>
        )}
      </div>

      {!selectedProject ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-8 text-center text-sm text-slate-400">
          لا توجد مشاريع حالياً. اضغط على «مشروع جديد» أو «استيراد مجلد من الجهاز» للبدء.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* File Explorer & Add File */}
          <div className="lg:col-span-4 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-white">
                ملفات: {selectedProject.name}
              </h3>
              <span className="text-xs text-slate-400 tabular-nums">
                {files.filter((f) => !f.isDirectory).length} ملف
              </span>
            </div>

            <form onSubmit={handleCreateNewFile} className="flex items-center gap-2 mb-4">
              <input
                type="text"
                dir="ltr"
                aria-label="مسار الملف الجديد"
                value={newFilePath}
                onChange={(e) => setNewFilePath(e.target.value)}
                placeholder="src/module.ts"
                className="flex-1 min-w-0 px-3 py-1.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white"
              />
              <button
                type="submit"
                aria-label="إضافة ملف جديد"
                className="p-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>

            {loadingFiles ? (
              <div className="text-xs text-slate-400 py-4">جارٍ قراءة مساحة العمل...</div>
            ) : (
              <div className="space-y-1 max-h-[340px] overflow-y-auto">
                {files
                  .filter((f) => !f.isDirectory)
                  .map((f) => (
                    <div
                      key={f.path}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs transition-colors ${
                        activeFilePath === f.path
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : 'text-slate-300 hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenFile(f.path)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-right"
                      >
                        <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-mono truncate">{f.path}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف ${f.path}`}
                        onClick={() => handleDeleteFile(f.path)}
                        className="text-slate-500 hover:text-rose-400 p-1 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
              </div>
            )}

            <div className="mt-4 pt-4 border-t border-slate-800 text-xs text-slate-400 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                يُحظر تلقائياً قراءة أو تعديل الملفات الحساسة مثل{' '}
                <code className="font-mono">.env</code> و <code className="font-mono">*.key</code> و{' '}
                <code className="font-mono">node_modules</code>.
              </span>
            </div>
          </div>

          {/* Code Editor */}
          <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="font-mono text-sm text-white">
                {activeFilePath ?? 'اختر ملفاً للمعاينة أو التعديل'}
              </div>
              {activeFilePath && (
                <button
                  type="button"
                  onClick={handleSaveFile}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ الملف</span>
                </button>
              )}
            </div>
            <textarea
              aria-label="محرر محتوى الملف"
              dir={activeFilePath?.endsWith('.md') ? 'auto' : 'ltr'}
              value={fileContent}
              onChange={(e) => setFileContent(e.target.value)}
              disabled={!activeFilePath}
              rows={15}
              className="w-full flex-1 p-4 bg-[#0B0F17] border border-slate-800 rounded-lg font-mono text-xs text-slate-200 leading-relaxed focus:outline-none focus:border-emerald-500 disabled:opacity-50"
            />
          </div>

          {/* Snapshots & Git Checkpoints */}
          <div className="lg:col-span-12 bg-[#111827] border border-slate-800 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-emerald-400" />
                <h3 className="text-base font-semibold text-white">
                  نقاط الحفظ والنسخ الاحتياطي (Git & Checkpoints)
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCreateSnapshot}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                إنشاء نقطة حفظ الآن
              </button>
            </div>
            <div className="divide-y divide-slate-800">
              {snapshots.map((snap) => (
                <div
                  key={snap.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-sm font-medium text-white">
                      {snap.label}
                      {snap.gitCommitHash && (
                        <span className="mr-2 font-mono text-xs text-emerald-400">
                          {snap.gitCommitHash}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {snap.description} · {snap.fileCount} ملف · بواسطة {snap.createdBy} ·{' '}
                      {new Date(snap.createdAt).toLocaleString('ar-EG')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRestoreSnapshot(snap.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>استعادة هذه النسخة</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
