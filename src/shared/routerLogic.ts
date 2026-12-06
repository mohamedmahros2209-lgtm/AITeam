import type {
  AIAgent,
  AIProvider,
  AgentSpecialty,
  ProviderType,
  Task,
} from './types';

export interface TaskAnalysisResult {
  primarySpecialty: AgentSpecialty;
  complexity: 'low' | 'medium' | 'high';
  recommendedChain: AgentSpecialty[];
  matchedKeywords: string[];
}

const SPECIALTY_KEYWORDS: Record<AgentSpecialty, string[]> = {
  analyst: [
    'متطلبات',
    'تحليل',
    'مواصفات',
    'تخطيط',
    'توثيق',
    'requirements',
    'spec',
    'analyze',
    'plan',
    'user story',
    'scope',
  ],
  architect: [
    'قاعدة بيانات',
    'قواعد البيانات',
    'جداول',
    'مخطط',
    'معمارية',
    'schema',
    'database',
    'sql',
    'sqlite',
    'migration',
    'erd',
    'architecture',
  ],
  coder: [
    'برمجة',
    'كود',
    'تطوير',
    'إنشاء',
    'تعديل',
    'واجهة',
    'api',
    'endpoint',
    'implement',
    'build',
    'code',
    'refactor',
    'fix',
    'feature',
    'function',
    'component',
  ],
  reviewer: [
    'مراجعة',
    'تدقيق',
    'فحص',
    'أمان',
    'جودة',
    'review',
    'audit',
    'security',
    'inspect',
    'clean',
  ],
  tester: [
    'اختبار',
    'اختبارات',
    'فحص جودة',
    'unit test',
    'test',
    'qa',
    'assert',
    'verify',
    'coverage',
  ],
};

/**
 * Analyzes task text to determine primary specialty, complexity, and sequential pipeline.
 */
export function analyzeTaskRequirements(
  title: string,
  description: string,
): TaskAnalysisResult {
  const combined = `${title} ${description}`.toLowerCase();
  const scores: Record<AgentSpecialty, number> = {
    analyst: 0,
    architect: 0,
    coder: 0,
    reviewer: 0,
    tester: 0,
  };
  const matchedKeywords: string[] = [];

  (Object.keys(SPECIALTY_KEYWORDS) as AgentSpecialty[]).forEach((specialty) => {
    for (const kw of SPECIALTY_KEYWORDS[specialty]) {
      if (combined.includes(kw.toLowerCase())) {
        scores[specialty] += 1;
        matchedKeywords.push(kw);
      }
    }
  });

  // Default to coder if no clear keyword match
  let primarySpecialty: AgentSpecialty = 'coder';
  let bestScore = 0;
  for (const specialty of Object.keys(scores) as AgentSpecialty[]) {
    if (scores[specialty] > bestScore) {
      bestScore = scores[specialty];
      primarySpecialty = specialty;
    }
  }

  const lengthScore = combined.length;
  const complexity: 'low' | 'medium' | 'high' =
    lengthScore > 260 || matchedKeywords.length >= 4
      ? 'high'
      : lengthScore > 100 || matchedKeywords.length >= 2
        ? 'medium'
        : 'low';

  let recommendedChain: AgentSpecialty[];
  if (primarySpecialty === 'analyst') {
    recommendedChain = ['analyst', 'architect', 'coder', 'reviewer'];
  } else if (primarySpecialty === 'architect') {
    recommendedChain = ['architect', 'coder', 'reviewer'];
  } else if (primarySpecialty === 'reviewer') {
    recommendedChain = ['reviewer', 'tester'];
  } else if (primarySpecialty === 'tester') {
    recommendedChain = ['coder', 'tester', 'reviewer'];
  } else {
    recommendedChain =
      complexity === 'high'
        ? ['analyst', 'coder', 'reviewer', 'tester']
        : ['coder', 'reviewer'];
  }

  return {
    primarySpecialty,
    complexity,
    recommendedChain,
    matchedKeywords: Array.from(new Set(matchedKeywords)),
  };
}

/**
 * Checks whether all dependencies of a task are completed.
 */
export function checkTaskDependencies(
  task: Pick<Task, 'id' | 'dependencyIds'>,
  allTasks: Task[],
): { canRun: boolean; blockedBy: Task[] } {
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const blockedBy: Task[] = [];

  for (const depId of task.dependencyIds) {
    if (depId === task.id) continue;
    const dep = byId.get(depId);
    if (!dep || dep.status !== 'completed') {
      if (dep) blockedBy.push(dep);
    }
  }

  return {
    canRun: blockedBy.length === 0,
    blockedBy,
  };
}

/**
 * Detects circular dependencies before saving task dependencies.
 */
export function hasCircularDependency(
  taskId: string,
  candidateDepIds: string[],
  allTasks: Task[],
): boolean {
  const graph = new Map<string, string[]>();
  for (const t of allTasks) {
    graph.set(t.id, t.id === taskId ? candidateDepIds : t.dependencyIds);
  }
  if (!graph.has(taskId)) {
    graph.set(taskId, candidateDepIds);
  }

  const visited = new Set<string>();
  const stack = [...candidateDepIds];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const deps = graph.get(current) ?? [];
    for (const d of deps) {
      stack.push(d);
    }
  }

  return false;
}

export interface RoutedAssignment {
  agent: AIAgent;
  provider: AIProvider;
  modelName: string;
  usedFallback: boolean;
  reason: string;
}

export function rankFallbackProviders(
  providers: AIProvider[],
  excludeIds: Set<string> = new Set(),
): AIProvider[] {
  const candidates = providers.filter((p) => {
    if (!p.enabled || excludeIds.has(p.id)) return false;
    const isLocalCustom =
      p.type === 'custom' &&
      (p.baseUrl.startsWith('http://localhost') || p.baseUrl.startsWith('http://127.0.0.1'));
    if (p.type !== 'ollama' && !isLocalCustom && !p.hasApiKey) {
      return false;
    }
    return true;
  });

  const score = (p: AIProvider) => {
    if (p.status === 'connected') return 0;
    if (p.status === 'disconnected') return 1;
    return 2;
  };

  return [...candidates].sort((a, b) => score(a) - score(b));
}

/**
 * Selects the best available active agent and connected/enabled provider for a specialty,
 * preferring verified connected providers over untested/disconnected ones.
 */
export function selectAgentAndProvider(
  specialty: AgentSpecialty,
  agents: AIAgent[],
  providers: AIProvider[],
  preferredAgentId?: string | null,
): RoutedAssignment | null {
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const activeAgents = agents.filter((a) => a.active);
  if (activeAgents.length === 0) return null;

  const hasConnectedProvider = providers.some((p) => p.enabled && p.status === 'connected');
  const isProviderViable = (p: AIProvider | undefined): p is AIProvider => {
    if (!p || !p.enabled) return false;
    return hasConnectedProvider ? p.status === 'connected' : p.status !== 'unreachable';
  };

  const fallbackProvider =
    providers.find((p) => p.enabled && p.status === 'connected') ??
    rankFallbackProviders(providers)[0] ??
    providers.find((p) => p.enabled && p.status !== 'unreachable') ??
    providers.find((p) => p.enabled);

  // 1. Explicit agent override if requested
  if (preferredAgentId) {
    const explicit = activeAgents.find((a) => a.id === preferredAgentId);
    if (explicit) {
      const p = providerById.get(explicit.providerId);
      if (isProviderViable(p)) {
        return {
          agent: explicit,
          provider: p,
          modelName: explicit.modelName || p.defaultModel,
          usedFallback: false,
          reason: `توجيه مباشر إلى ${explicit.name} عبر ${p.name}`,
        };
      }
      if (fallbackProvider) {
        return {
          agent: explicit,
          provider: fallbackProvider,
          modelName: fallbackProvider.defaultModel,
          usedFallback: true,
          reason: `تبديل تلقائي للمزود إلى ${fallbackProvider.name} لتعذر أو عدم اتصال المزود الأساسي`,
        };
      }
    }
  }

  // 2. Specialty match with healthy provider
  const specialtyAgents = activeAgents.filter((a) => a.specialty === specialty);
  for (const agent of specialtyAgents) {
    const p = providerById.get(agent.providerId);
    if (isProviderViable(p)) {
      return {
        agent,
        provider: p,
        modelName: agent.modelName || p.defaultModel,
        usedFallback: false,
        reason: `اختيار ${agent.name} لتطابق تخصص (${specialty})`,
      };
    }
  }

  // 3. Specialty match with fallback provider
  if (specialtyAgents.length > 0 && fallbackProvider) {
    const agent = specialtyAgents[0];
    return {
      agent,
      provider: fallbackProvider,
      modelName: fallbackProvider.defaultModel,
      usedFallback: true,
      reason: `اختيار ${agent.name} مع التحويل الاحتياطي إلى ${fallbackProvider.name}`,
    };
  }

  // 4. Any active agent with viable/fallback provider
  for (const agent of activeAgents) {
    const p = providerById.get(agent.providerId);
    if (isProviderViable(p)) {
      return {
        agent,
        provider: p,
        modelName: agent.modelName || p.defaultModel,
        usedFallback: true,
        reason: `إعادة توجيه إلى المساعد المتاح ${agent.name}`,
      };
    }
  }

  if (fallbackProvider) {
    return {
      agent: activeAgents[0],
      provider: fallbackProvider,
      modelName: fallbackProvider.defaultModel,
      usedFallback: true,
      reason: `تشغيل عبر المساعد الاحتياطي ${activeAgents[0].name}`,
    };
  }

  return null;
}

/**
 * Estimates request cost in USD. Free/local models always return 0.
 */
export function estimateCostUsd(
  providerType: ProviderType,
  modelName: string,
  promptTokens: number,
  completionTokens: number,
): { costUsd: number; isFreeTier: boolean } {
  const normalizedModel = modelName.toLowerCase();
  if (
    providerType === 'ollama' ||
    normalizedModel.endsWith(':free') ||
    normalizedModel.includes('hydrogen') ||
    normalizedModel.includes('flash-lite')
  ) {
    return { costUsd: 0, isFreeTier: true };
  }

  // Approximate per-1M token pricing for paid models
  let inputPerMillion = 0.5;
  let outputPerMillion = 1.5;

  if (normalizedModel.includes('gpt-4o-mini') || normalizedModel.includes('mini')) {
    inputPerMillion = 0.15;
    outputPerMillion = 0.6;
  } else if (normalizedModel.includes('gpt-4o') || normalizedModel.includes('neon')) {
    inputPerMillion = 2.5;
    outputPerMillion = 10.0;
  } else if (normalizedModel.includes('carbon') || normalizedModel.includes('claude')) {
    inputPerMillion = 3.0;
    outputPerMillion = 15.0;
  }

  const cost =
    (promptTokens / 1_000_000) * inputPerMillion +
    (completionTokens / 1_000_000) * outputPerMillion;

  return {
    costUsd: Number(cost.toFixed(6)),
    isFreeTier: false,
  };
}

/**
 * Compares two semantic version strings (e.g. "1.0.0" and "v1.2.0").
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);

  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function isNewerVersion(currentVersion: string, candidateVersion: string): boolean {
  return compareSemver(candidateVersion, currentVersion) > 0;
}
