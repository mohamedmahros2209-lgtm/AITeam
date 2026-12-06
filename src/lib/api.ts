import type {
  ActivityLog,
  AIAgent,
  AIProvider,
  ChatMessage,
  DecisionRecord,
  ExecutionLog,
  MemoryEntry,
  PendingChange,
  PlatformSettings,
  Project,
  ProjectFileEntry,
  ProjectSnapshot,
  Task,
  TaskHandoff,
  UpdateCheckResult,
  UsageMetric,
  User,
} from '../shared/types';

export interface DesktopUpdateEvent {
  type: 'available' | 'up-to-date' | 'progress' | 'downloaded' | 'error';
  version?: string;
  releaseNotes?: string;
  percent?: number;
  message?: string;
}

declare global {
  interface Window {
    aiteamDesktop?: {
      isElectron: boolean;
      checkUpdates: (
        feedUrl?: string,
      ) => Promise<{ supported: boolean; ok?: boolean; error?: string }>;
      downloadUpdate: () => Promise<{ ok: boolean; error?: string }>;
      restartAndInstall: () => void;
      onUpdateEvent: (cb: (event: DesktopUpdateEvent) => void) => () => void;
    };
  }
}

let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (memoryAuthToken) {
    headers['Authorization'] = `Bearer ${memoryAuthToken}`;
  }

  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let errMsg = `فشل الطلب (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) errMsg = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(errMsg);
  }
  return (await res.json()) as T;
}

export const api = {
  authStatus: () =>
    apiRequest<{ needsBootstrap: boolean; user: User | null }>('/api/auth/status'),
  bootstrapAdmin: (payload: { username: string; displayName: string; password: string }) =>
    apiRequest<{ token: string; user: User }>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { username: string; password: string }) =>
    apiRequest<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listUsers: () => apiRequest<User[]>('/api/users'),
  createUser: (payload: {
    username: string;
    displayName: string;
    password: string;
    role: 'admin' | 'developer' | 'reviewer';
  }) => apiRequest<User>('/api/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (id: string, payload: { role?: string; active?: boolean }) =>
    apiRequest<{ ok: boolean }>(`/api/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  listActivityLogs: () => apiRequest<ActivityLog[]>('/api/activity-logs'),

  listProjects: () => apiRequest<Project[]>('/api/projects'),
  createProject: (payload: {
    name: string;
    description: string;
    sourceType?: 'created' | 'imported';
    importedFiles?: Array<{ path: string; content: string }>;
  }) =>
    apiRequest<{ project: Project; importedCount: number; skippedExcludedCount: number }>(
      '/api/projects',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateProject: (
    id: string,
    payload: { name?: string; description?: string; status?: 'in_progress' | 'completed' },
  ) =>
    apiRequest<Project>(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProject: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  listProjectFiles: (projectId: string) =>
    apiRequest<ProjectFileEntry[]>(`/api/projects/${projectId}/files`),
  readProjectFile: (projectId: string, filePath: string) =>
    apiRequest<{ path: string; content: string }>(
      `/api/projects/${projectId}/file?path=${encodeURIComponent(filePath)}`,
    ),
  writeProjectFile: (projectId: string, filePath: string, content: string) =>
    apiRequest<{ ok: boolean }>(`/api/projects/${projectId}/file`, {
      method: 'POST',
      body: JSON.stringify({ path: filePath, content }),
    }),
  deleteProjectFile: (projectId: string, filePath: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/projects/${projectId}/file?path=${encodeURIComponent(filePath)}`,
      { method: 'DELETE' },
    ),
  listSnapshots: (projectId: string) =>
    apiRequest<ProjectSnapshot[]>(`/api/projects/${projectId}/snapshots`),
  createSnapshot: (projectId: string, label: string, description: string) =>
    apiRequest<{ id: string; fileCount: number }>(`/api/projects/${projectId}/snapshots`, {
      method: 'POST',
      body: JSON.stringify({ label, description }),
    }),
  restoreSnapshot: (projectId: string, snapId: string) =>
    apiRequest<{ ok: boolean; restoredCount: number }>(
      `/api/projects/${projectId}/snapshots/${snapId}/restore`,
      { method: 'POST' },
    ),

  listTasks: (projectId?: string) =>
    apiRequest<Task[]>(projectId ? `/api/tasks?projectId=${projectId}` : '/api/tasks'),
  createTask: (payload: Record<string, unknown>) =>
    apiRequest<Task>('/api/tasks', { method: 'POST', body: JSON.stringify(payload) }),
  updateTask: (id: string, payload: Record<string, unknown>) =>
    apiRequest<Task>(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  runTask: (id: string) =>
    apiRequest<{ task: Task; handoffsCount: number; stagedChangesCount: number }>(
      `/api/tasks/${id}/run`,
      { method: 'POST' },
    ),
  listHandoffs: (projectId?: string) =>
    apiRequest<TaskHandoff[]>(
      projectId ? `/api/handoffs?projectId=${projectId}` : '/api/handoffs',
    ),

  listPendingChanges: (projectId?: string) =>
    apiRequest<PendingChange[]>(
      projectId ? `/api/pending-changes?projectId=${projectId}` : '/api/pending-changes',
    ),
  approveChange: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/pending-changes/${id}/approve`, { method: 'POST' }),
  rejectChange: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/pending-changes/${id}/reject`, { method: 'POST' }),

  listAgents: () => apiRequest<AIAgent[]>('/api/agents'),
  createAgent: (payload: Record<string, unknown>) =>
    apiRequest<AIAgent>('/api/agents', { method: 'POST', body: JSON.stringify(payload) }),
  updateAgent: (id: string, payload: Record<string, unknown>) =>
    apiRequest<AIAgent>(`/api/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listProviders: () => apiRequest<AIProvider[]>('/api/providers'),
  createProvider: (payload: {
    name: string;
    type: 'custom' | 'openrouter' | 'openai' | 'ollama';
    baseUrl: string;
    defaultModel: string;
    availableModels?: string[];
    isFree?: boolean;
    apiKey?: string;
  }) => apiRequest<AIProvider>('/api/providers', { method: 'POST', body: JSON.stringify(payload) }),
  updateProvider: (id: string, payload: Record<string, unknown>) =>
    apiRequest<AIProvider>(`/api/providers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProvider: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/providers/${id}`, { method: 'DELETE' }),
  testProvider: (id: string) =>
    apiRequest<AIProvider>(`/api/providers/${id}/test`, { method: 'POST' }),
  assignProviderToAllAgents: (id: string) =>
    apiRequest<{ ok: boolean; updatedCount: number; provider: AIProvider }>(
      `/api/providers/${id}/assign-all`,
      { method: 'POST' },
    ),

  listDecisions: (projectId?: string) =>
    apiRequest<DecisionRecord[]>(
      projectId ? `/api/decisions?projectId=${projectId}` : '/api/decisions',
    ),
  createDecision: (payload: Record<string, unknown>) =>
    apiRequest<{ id: string }>('/api/decisions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listMemories: (projectId?: string) =>
    apiRequest<MemoryEntry[]>(
      projectId ? `/api/memories?projectId=${projectId}` : '/api/memories',
    ),
  createMemory: (payload: Record<string, unknown>) =>
    apiRequest<{ id: string }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listChat: (projectId: string, agentId: string) =>
    apiRequest<ChatMessage[]>(
      `/api/chat?projectId=${encodeURIComponent(projectId)}&agentId=${encodeURIComponent(agentId)}`,
    ),
  sendChat: (payload: { projectId: string; agentId: string; message: string }) =>
    apiRequest<ChatMessage>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listExecutionLogs: () => apiRequest<ExecutionLog[]>('/api/monitoring/logs'),
  listUsageMetrics: () => apiRequest<UsageMetric[]>('/api/monitoring/metrics'),
  getSettings: () => apiRequest<PlatformSettings>('/api/settings'),
  updateSettings: (payload: Partial<PlatformSettings>) =>
    apiRequest<PlatformSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  backupDatabase: () =>
    apiRequest<{ ok: boolean; fileName: string }>('/api/database/backup', { method: 'POST' }),
  checkDbIntegrity: () =>
    apiRequest<{ ok: boolean; result: string }>('/api/database/integrity'),
  checkUpdates: (feedUrl?: string) =>
    apiRequest<UpdateCheckResult>('/api/updates/check', {
      method: 'POST',
      body: JSON.stringify({ feedUrl }),
    }),

  async downloadDesktopPackage(): Promise<void> {
    const res = await fetch('/api/package/download', {
      headers: memoryAuthToken ? { Authorization: `Bearer ${memoryAuthToken}` } : {},
    });
    if (!res.ok) {
      throw new Error('تعذر تنزيل الحزمة المضغوطة.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'AITeam-Desktop-Package.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
