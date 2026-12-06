import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  isExcludedPath,
  maskSecret,
  resolveConfinedPath,
  sanitizeRelativePath,
} from './security';
import {
  analyzeTaskRequirements,
  checkTaskDependencies,
  estimateCostUsd,
  hasCircularDependency,
  isNewerVersion,
  rankFallbackProviders,
  selectAgentAndProvider,
} from './routerLogic';
import { computeLineDiff } from './diffEngine';
import type { AIAgent, AIProvider, Task } from './types';

test('security: excludes sensitive files and build directories', () => {
  assert.equal(isExcludedPath('.env'), true);
  assert.equal(isExcludedPath('.env.production'), true);
  assert.equal(isExcludedPath('config/secrets.key'), true);
  assert.equal(isExcludedPath('node_modules/express/index.js'), true);
  assert.equal(isExcludedPath('.git/HEAD'), true);
  assert.equal(isExcludedPath('src/index.ts'), false);
  assert.equal(isExcludedPath('docs/README.md'), false);
});

test('security: rejects path traversal and confines workspace paths', () => {
  assert.equal(sanitizeRelativePath('../etc/passwd'), null);
  assert.equal(sanitizeRelativePath('src/../../secret.txt'), null);
  assert.equal(sanitizeRelativePath('/abs/path.ts'), null);
  assert.equal(sanitizeRelativePath('C:\\windows\\system32'), null);
  assert.equal(sanitizeRelativePath('src/app/main.ts'), 'src/app/main.ts');

  const base = path.resolve('/tmp/aiteam-workspace-1');
  assert.equal(resolveConfinedPath(base, '../outside.txt'), null);
  const safe = resolveConfinedPath(base, 'src/utils.ts');
  assert.ok(safe && safe.startsWith(base + path.sep));
});

test('security: masks API secrets safely', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('short'), '••••••••');
  assert.equal(maskSecret('sk-1234567890abcdef'), 'sk-1••••cdef');
});

test('router: analyzes task requirements and builds sequential chain', () => {
  const dbTask = analyzeTaskRequirements(
    'تصميم قاعدة بيانات SQLite',
    'إنشاء جداول المستخدمين والمهام مع العلاقات schema migration',
  );
  assert.equal(dbTask.primarySpecialty, 'architect');
  assert.deepEqual(dbTask.recommendedChain, ['architect', 'coder', 'reviewer']);

  const codeTask = analyzeTaskRequirements(
    'Implement user login API endpoint and unit tests',
    'Build REST route with input validation, error handling, and security checks for auth flow.',
  );
  assert.equal(codeTask.complexity, 'high');
  assert.ok(codeTask.recommendedChain.includes('reviewer'));
});

test('router: blocks tasks with incomplete dependencies and detects cycles', () => {
  const baseTask: Omit<Task, 'id' | 'status' | 'dependencyIds'> = {
    projectId: 'p1',
    parentTaskId: null,
    title: 'Task',
    description: 'Desc',
    priority: 'medium',
    assignedAgentId: null,
    targetFiles: [],
    expectedOutput: '',
    pipelineMode: 'single',
    resultSummary: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const t1: Task = { ...baseTask, id: 't1', status: 'in_progress', dependencyIds: [] };
  const t2: Task = { ...baseTask, id: 't2', status: 'new', dependencyIds: ['t1'] };

  const check1 = checkTaskDependencies(t2, [t1, t2]);
  assert.equal(check1.canRun, false);
  assert.equal(check1.blockedBy.length, 1);

  t1.status = 'completed';
  const check2 = checkTaskDependencies(t2, [t1, t2]);
  assert.equal(check2.canRun, true);

  assert.equal(hasCircularDependency('t1', ['t2'], [t1, t2]), true);
  assert.equal(hasCircularDependency('t3', ['t1'], [t1, t2]), false);
});

test('router: selects matching agent and falls back when provider is unreachable', () => {
  const providers: AIProvider[] = [
    {
      id: 'prov-or',
      name: 'OpenRouter Free',
      type: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'qwen/qwen-2.5-coder-32b-instruct:free',
      availableModels: [],
      isFree: true,
      enabled: true,
      status: 'unreachable',
      lastError: 'Timeout',
      lastTestedAt: null,
      hasApiKey: false,
      monthlyLimitTokens: null,
      usedTokens: 0,
    },
    {
      id: 'prov-gem',
      name: 'Google Gemini',
      type: 'gemini',
      baseUrl: '',
      defaultModel: 'gemini-4-hydrogen',
      availableModels: ['gemini-4-hydrogen'],
      isFree: true,
      enabled: true,
      status: 'connected',
      lastError: null,
      lastTestedAt: null,
      hasApiKey: true,
      monthlyLimitTokens: null,
      usedTokens: 0,
    },
  ];

  const agents: AIAgent[] = [
    {
      id: 'ag-coder',
      name: 'المبرمج الذكي',
      roleTitle: 'مهندس برمجيات',
      specialty: 'coder',
      responsibilities: ['coding'],
      systemPrompt: 'Write clean TS',
      providerId: 'prov-or',
      modelName: 'qwen/qwen-2.5-coder-32b-instruct:free',
      active: true,
      maxRetries: 2,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const routed = selectAgentAndProvider('coder', agents, providers);
  assert.ok(routed);
  assert.equal(routed.agent.id, 'ag-coder');
  assert.equal(routed.provider.id, 'prov-gem');
  assert.equal(routed.usedFallback, true);
});

test('router: prefers connected provider over disconnected primary provider and ranks fallbacks', () => {
  const providers: AIProvider[] = [
    {
      id: 'prov-gem',
      name: 'Google Gemini',
      type: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com',
      defaultModel: 'gemini-2.5-flash',
      availableModels: ['gemini-2.5-flash'],
      isFree: true,
      enabled: true,
      status: 'disconnected',
      lastError: null,
      lastTestedAt: null,
      hasApiKey: false,
      monthlyLimitTokens: null,
      usedTokens: 0,
    },
    {
      id: 'prov-custom-groq',
      name: 'Groq Cloud',
      type: 'custom',
      baseUrl: 'https://api.groq.com/openai/v1',
      defaultModel: 'llama-3.1-8b-instant',
      availableModels: ['llama-3.1-8b-instant'],
      isFree: true,
      enabled: true,
      status: 'connected',
      lastError: null,
      lastTestedAt: null,
      hasApiKey: true,
      monthlyLimitTokens: null,
      usedTokens: 0,
    },
  ];

  const agents: AIAgent[] = [
    {
      id: 'ag-coder',
      name: 'المبرمج الذكي',
      roleTitle: 'مهندس برمجيات',
      specialty: 'coder',
      responsibilities: ['coding'],
      systemPrompt: 'Write clean TS',
      providerId: 'prov-gem',
      modelName: 'gemini-2.5-flash',
      active: true,
      maxRetries: 2,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const routed = selectAgentAndProvider('coder', agents, providers);
  assert.ok(routed);
  assert.equal(routed.provider.id, 'prov-custom-groq');
  assert.equal(routed.modelName, 'llama-3.1-8b-instant');
  assert.equal(routed.usedFallback, true);

  const ranked = rankFallbackProviders(providers, new Set(['prov-gem']));
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].id, 'prov-custom-groq');
});

test('router: cost estimation treats free/local tiers as $0 and computes paid tiers', () => {
  const freeOllama = estimateCostUsd('ollama', 'llama3.2', 2000, 1000);
  assert.equal(freeOllama.isFreeTier, true);
  assert.equal(freeOllama.costUsd, 0);

  const freeGem = estimateCostUsd('gemini', 'gemini-4-hydrogen', 5000, 2000);
  assert.equal(freeGem.isFreeTier, true);
  assert.equal(freeGem.costUsd, 0);

  const paid = estimateCostUsd('openai', 'gpt-4o', 1_000_000, 1_000_000);
  assert.equal(paid.isFreeTier, false);
  assert.equal(paid.costUsd, 12.5);

  const customFree = estimateCostUsd('custom', 'deepseek-r1:free', 1000, 500);
  assert.equal(customFree.isFreeTier, true);
  assert.equal(customFree.costUsd, 0);
});

test('diff: computes additions, deletions, and unchanged lines accurately', () => {
  const diff = computeLineDiff('const a = 1;\nconst b = 2;', 'const a = 1;\nconst b = 3;\nconst c = 4;');
  assert.equal(diff.deletions, 1);
  assert.equal(diff.additions, 2);
  assert.equal(diff.lines[0].type, 'unchanged');
});

test('updater: detects newer semantic versions accurately', () => {
  assert.equal(isNewerVersion('1.0.0', 'v1.0.1'), true);
  assert.equal(isNewerVersion('1.0.0', '1.2.0'), true);
  assert.equal(isNewerVersion('1.2.0', '1.2.0'), false);
  assert.equal(isNewerVersion('2.0.0', 'v1.9.9'), false);
});

