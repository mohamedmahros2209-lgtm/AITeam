export type UserRole = 'admin' | 'developer' | 'reviewer';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
}

export type ProviderType = 'gemini' | 'openrouter' | 'ollama' | 'openai' | 'custom';
export type ConnectionStatus = 'connected' | 'disconnected' | 'unreachable';

export interface AIProvider {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  defaultModel: string;
  availableModels: string[];
  isFree: boolean;
  enabled: boolean;
  status: ConnectionStatus;
  lastError: string | null;
  lastTestedAt: string | null;
  hasApiKey: boolean;
  monthlyLimitTokens: number | null;
  usedTokens: number;
}

export type AgentSpecialty = 'analyst' | 'coder' | 'reviewer' | 'tester' | 'architect';

export interface AIAgent {
  id: string;
  name: string;
  roleTitle: string;
  specialty: AgentSpecialty;
  responsibilities: string[];
  systemPrompt: string;
  providerId: string;
  modelName: string;
  active: boolean;
  maxRetries: number;
  createdAt: string;
}

export type TaskStatus = 'new' | 'in_progress' | 'completed' | 'failed' | 'paused';
export type TaskPriority = 'high' | 'medium' | 'low';

export interface Task {
  id: string;
  projectId: string;
  parentTaskId: string | null;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  assignedAgentId: string | null;
  targetFiles: string[];
  expectedOutput: string;
  dependencyIds: string[];
  pipelineMode: 'single' | 'sequential';
  resultSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskHandoff {
  id: string;
  taskId: string;
  projectId: string;
  fromAgentId: string | null;
  toAgentId: string;
  stepOrder: number;
  handoffPayload: string;
  contextSnapshot: string;
  validated: boolean;
  validationNotes: string;
  status: 'completed' | 'failed';
  createdAt: string;
}

export type ProjectStatus = 'in_progress' | 'completed';

export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  workspacePath: string;
  sourceType: 'created' | 'imported';
  gitEnabled: boolean;
  excludedPatterns: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFileEntry {
  path: string;
  name: string;
  size: number;
  isDirectory: boolean;
  updatedAt: string;
}

export interface ProjectSnapshot {
  id: string;
  projectId: string;
  label: string;
  description: string;
  gitCommitHash: string | null;
  fileCount: number;
  createdBy: string;
  createdAt: string;
}

export interface PendingChange {
  id: string;
  projectId: string;
  taskId: string | null;
  agentId: string | null;
  filePath: string;
  changeType: 'create' | 'modify' | 'delete';
  oldContent: string;
  newContent: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface DecisionRecord {
  id: string;
  projectId: string;
  taskId: string | null;
  agentId: string | null;
  title: string;
  decisionText: string;
  technicalRationale: string;
  previousDecisionId: string | null;
  changeReason: string | null;
  status: 'active' | 'superseded';
  createdAt: string;
}

export interface MemoryEntry {
  id: string;
  projectId: string;
  taskId: string | null;
  agentId: string | null;
  scope: 'project' | 'task' | 'agent';
  keyName: string;
  content: string;
  createdAt: string;
}

export interface ExecutionLog {
  id: string;
  projectId: string | null;
  taskId: string | null;
  agentId: string | null;
  providerId: string | null;
  modelName: string | null;
  operation: string;
  status: 'started' | 'success' | 'failed';
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  details: string | null;
}

export interface UsageMetric {
  id: string;
  projectId: string | null;
  taskId: string | null;
  agentId: string | null;
  providerId: string;
  modelName: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  isFreeTier: boolean;
  latencyMs: number;
  success: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  userId: string | null;
  username: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  details: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  agentId: string;
  role: 'user' | 'assistant';
  content: string;
  modelUsed: string | null;
  tokensUsed: number;
  createdAt: string;
}

export interface PlatformSettings {
  appName: string;
  appVersion: string;
  defaultLanguage: 'ar' | 'en';
  requireHumanApproval: boolean;
  autoCheckpointBeforeEdit: boolean;
  defaultExcludedPatterns: string[];
  maxContextFiles: number;
  maxContextCharsPerFile: number;
  updateFeedUrl: string;
  autoCheckUpdates: boolean;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseNotes: string;
  downloadUrl: string | null;
  publishedAt: string | null;
  checkedAt: string;
  error?: string;
}
