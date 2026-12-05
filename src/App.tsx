import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Cpu,
  Download,
  FolderGit2,
  GitPullRequest,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  MessageSquare,
  Settings,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { ChangesView } from './components/ChangesView';
import { ChatView } from './components/ChatView';
import { MonitoringView } from './components/MonitoringView';
import { OverviewView, type NavTab } from './components/OverviewView';
import { ProjectsView } from './components/ProjectsView';
import { ProvidersView } from './components/ProvidersView';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import { TeamView } from './components/TeamView';
import { UpdatePromptModal, type UpdateModalState } from './components/UpdatePromptModal';
import { api, setAuthToken } from './lib/api';
import type {
  AIAgent,
  AIProvider,
  DecisionRecord,
  ExecutionLog,
  MemoryEntry,
  PendingChange,
  PlatformSettings,
  Project,
  Task,
  TaskHandoff,
  UpdateCheckResult,
  UsageMetric,
  User,
} from './shared/types';

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'الشاشة الرئيسية', icon: LayoutDashboard },
  { id: 'projects', label: 'المشاريع والملفات', icon: FolderGit2 },
  { id: 'tasks', label: 'المهام والتسليم', icon: ListChecks },
  { id: 'team', label: 'فريق الذكاء الاصطناعي', icon: Bot },
  { id: 'chat', label: 'محادثات المساعدين', icon: MessageSquare },
  { id: 'providers', label: 'إعدادات النماذج', icon: Cpu },
  { id: 'changes', label: 'مراجعة التعديلات', icon: GitPullRequest },
  { id: 'monitoring', label: 'المراقبة والتقارير', icon: Activity },
  { id: 'settings', label: 'الإعدادات والتثبيت', icon: Settings },
];

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState('');

  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [agents, setAgents] = useState<AIAgent[]>([]);
  const [providers, setProviders] = useState<AIProvider[]>([]);
  const [pendingChanges, setPendingChanges] = useState<PendingChange[]>([]);
  const [handoffs, setHandoffs] = useState<TaskHandoff[]>([]);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const [metrics, setMetrics] = useState<UsageMetric[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [updateModal, setUpdateModal] = useState<UpdateModalState | null>(null);
  const [startupCheckedUpdates, setStartupCheckedUpdates] = useState(false);

  const refreshAll = useCallback(async () => {
    const [
      projList,
      taskList,
      agentList,
      provList,
      changeList,
      handoffList,
      decList,
      memList,
      logList,
      metricList,
      settingsData,
    ] = await Promise.all([
      api.listProjects(),
      api.listTasks(),
      api.listAgents(),
      api.listProviders(),
      api.listPendingChanges(),
      api.listHandoffs(),
      api.listDecisions(),
      api.listMemories(),
      api.listExecutionLogs(),
      api.listUsageMetrics(),
      api.getSettings(),
    ]);

    setProjects(projList);
    setTasks(taskList);
    setAgents(agentList);
    setProviders(provList);
    setPendingChanges(changeList);
    setHandoffs(handoffList);
    setDecisions(decList);
    setMemories(memList);
    setLogs(logList);
    setMetrics(metricList);
    setSettings(settingsData);

    setSelectedProjectId((prev) =>
      prev && projList.some((p) => p.id === prev) ? prev : projList[0]?.id ?? '',
    );
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const status = await api.authStatus();
        setNeedsBootstrap(status.needsBootstrap);
        if (status.user) {
          setUser(status.user);
          await refreshAll();
        }
      } finally {
        setBootLoading(false);
      }
    })();
  }, [refreshAll]);

  useEffect(() => {
    const desktopApi = window.aiteamDesktop;
    if (!desktopApi?.isElectron) return;
    const unsubscribe = desktopApi.onUpdateEvent((event) => {
      if (event.type === 'available') {
        setUpdateModal({
          phase: 'available',
          currentVersion: settings?.appVersion || '1.0.0',
          latestVersion: event.version || 'جديد',
          releaseNotes: event.releaseNotes || '',
          percent: 0,
          downloadUrl: null,
          isElectronMode: true,
        });
      } else if (event.type === 'progress') {
        setUpdateModal((prev) =>
          prev
            ? { ...prev, phase: 'downloading', percent: event.percent ?? prev.percent }
            : {
                phase: 'downloading',
                currentVersion: settings?.appVersion || '1.0.0',
                latestVersion: event.version || 'جديد',
                releaseNotes: '',
                percent: event.percent ?? 0,
                downloadUrl: null,
                isElectronMode: true,
              },
        );
      } else if (event.type === 'downloaded') {
        setUpdateModal((prev) =>
          prev
            ? { ...prev, phase: 'downloaded', percent: 100 }
            : {
                phase: 'downloaded',
                currentVersion: settings?.appVersion || '1.0.0',
                latestVersion: event.version || 'جديد',
                releaseNotes: '',
                percent: 100,
                downloadUrl: null,
                isElectronMode: true,
              },
        );
      }
    });
    return unsubscribe;
  }, [settings?.appVersion]);

  const openModalFromCheck = useCallback((result: UpdateCheckResult) => {
    if (!result.updateAvailable || !result.latestVersion) return;
    setUpdateModal({
      phase: 'available',
      currentVersion: result.currentVersion,
      latestVersion: result.latestVersion,
      releaseNotes: result.releaseNotes,
      percent: 0,
      downloadUrl: result.downloadUrl,
      isElectronMode: Boolean(window.aiteamDesktop?.isElectron),
    });
  }, []);

  useEffect(() => {
    if (!user || !settings || startupCheckedUpdates) return;
    if (!settings.autoCheckUpdates || !settings.updateFeedUrl) return;
    if (window.aiteamDesktop?.isElectron) return;

    setStartupCheckedUpdates(true);
    api
      .checkUpdates()
      .then(openModalFromCheck)
      .catch(() => {
        // silent background check
      });
  }, [user, settings, startupCheckedUpdates, openModalFromCheck]);

  const handleConfirmUpdate = async () => {
    if (!updateModal) return;
    if (updateModal.isElectronMode && window.aiteamDesktop) {
      setUpdateModal({ ...updateModal, phase: 'downloading', percent: 5 });
      await window.aiteamDesktop.downloadUpdate();
      return;
    }

    if (updateModal.downloadUrl && updateModal.downloadUrl.startsWith('https://')) {
      const link = document.createElement('a');
      link.href = updateModal.downloadUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setUpdateModal(null);
      return;
    }

    setUpdateModal(null);
    await api.downloadDesktopPackage();
  };

  const handleRestartNow = () => {
    if (window.aiteamDesktop?.isElectron) {
      window.aiteamDesktop.restartAndInstall();
    } else {
      window.location.reload();
    }
  };

  const handleAuthenticated = async (authedUser: User) => {
    setUser(authedUser);
    setNeedsBootstrap(false);
    await refreshAll();
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore logout error
    }
    setAuthToken(null);
    setUser(null);
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-300 flex items-center justify-center text-sm">
        جارٍ تهيئة منصة AITeam...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen needsBootstrap={needsBootstrap} onAuthenticated={handleAuthenticated} />;
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const pendingCount = pendingChanges.filter((c) => c.status === 'pending').length;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-[#111827] border-l border-slate-800 shrink-0">
        <div className="px-5 py-5 border-b border-slate-800">
          <div className="text-xl font-bold tracking-tight text-white">AITeam</div>
          <div className="text-xs text-slate-400 mt-0.5">منصة فريق الذكاء الاصطناعي</div>
        </div>

        <nav aria-label="التنقل الرئيسي" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'changes' && pendingCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-amber-400">
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="text-xs text-slate-400">
            <div className="font-medium text-slate-200">{user.displayName}</div>
            <div className="mt-0.5">
              @{user.username} · {user.role}
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#111827] border-l border-slate-800 flex flex-col p-4">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <span className="text-lg font-bold text-white">AITeam</span>
              <button
                type="button"
                aria-label="إغلاق القائمة"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm whitespace-nowrap ${
                      activeTab === item.id
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center justify-center gap-2 px-3 py-2 bg-slate-800 text-slate-200 text-xs rounded-lg"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
          <button
            type="button"
            aria-label="إغلاق الخلفية"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/60"
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-6 border-b border-slate-800 bg-[#111827]/70 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="فتح القائمة الجانبية"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 text-slate-300 hover:text-white"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base font-semibold text-white truncate whitespace-nowrap">
              AITeam / {currentNav.label}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => api.downloadDesktopPackage()}
              className="flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">تنزيل حزمة التثبيت (ZIP)</span>
              <span className="sm:hidden">حزمة ZIP</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              projects={projects}
              tasks={tasks}
              agents={agents}
              providers={providers}
              pendingChanges={pendingChanges}
              handoffs={handoffs}
              metrics={metrics}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'projects' && (
            <ProjectsView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onRefresh={refreshAll}
            />
          )}
          {activeTab === 'tasks' && (
            <TasksView
              projects={projects}
              selectedProjectId={selectedProjectId}
              tasks={tasks}
              agents={agents}
              handoffs={handoffs}
              decisions={decisions}
              memories={memories}
              onRefresh={refreshAll}
            />
          )}
          {activeTab === 'team' && (
            <TeamView agents={agents} providers={providers} onRefresh={refreshAll} />
          )}
          {activeTab === 'chat' && (
            <ChatView
              projects={projects}
              selectedProjectId={selectedProjectId}
              agents={agents}
            />
          )}
          {activeTab === 'providers' && (
            <ProvidersView providers={providers} onRefresh={refreshAll} />
          )}
          {activeTab === 'changes' && (
            <ChangesView
              changes={pendingChanges}
              agents={agents}
              selectedProjectId={selectedProjectId}
              onRefresh={refreshAll}
            />
          )}
          {activeTab === 'monitoring' && (
            <MonitoringView
              logs={logs}
              metrics={metrics}
              agents={agents}
              providers={providers}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsView
              currentUser={user}
              settings={settings}
              onRefresh={refreshAll}
              onUpdateFound={openModalFromCheck}
            />
          )}
        </main>
      </div>

      <UpdatePromptModal
        state={updateModal}
        onConfirmUpdate={handleConfirmUpdate}
        onRestartNow={handleRestartNow}
        onDefer={() => setUpdateModal(null)}
      />
    </div>
  );
}
