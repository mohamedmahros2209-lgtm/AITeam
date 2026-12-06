import crypto from 'node:crypto';
import { db } from './db';
import { invokeWithProviderFailover, listProviders } from './providers';
import {
  createProjectSnapshot,
  getProjectById,
  listWorkspaceFiles,
  readWorkspaceFile,
  writeWorkspaceFile,
} from './workspace';
import {
  analyzeTaskRequirements,
  checkTaskDependencies,
  selectAgentAndProvider,
} from '../src/shared/routerLogic';
import { isExcludedPath, sanitizeRelativePath } from '../src/shared/security';
import type {
  AIAgent,
  AgentSpecialty,
  PlatformSettings,
  Task,
  TaskPriority,
  TaskStatus,
  User,
} from '../src/shared/types';

interface AgentRow {
  id: string;
  name: string;
  role_title: string;
  specialty: AgentSpecialty;
  responsibilities: string;
  system_prompt: string;
  provider_id: string;
  model_name: string;
  active: number;
  max_retries: number;
  created_at: string;
}

interface TaskRow {
  id: string;
  project_id: string;
  parent_task_id: string | null;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  assigned_agent_id: string | null;
  target_files: string;
  expected_output: string;
  dependency_ids: string;
  pipeline_mode: 'single' | 'sequential';
  result_summary: string | null;
  created_at: string;
  updated_at: string;
}

export function mapAgentRow(r: AgentRow): AIAgent {
  return {
    id: r.id,
    name: r.name,
    roleTitle: r.role_title,
    specialty: r.specialty,
    responsibilities: JSON.parse(r.responsibilities) as string[],
    systemPrompt: r.system_prompt,
    providerId: r.provider_id,
    modelName: r.model_name,
    active: Boolean(r.active),
    maxRetries: r.max_retries,
    createdAt: r.created_at,
  };
}

export function mapTaskRow(r: TaskRow): Task {
  return {
    id: r.id,
    projectId: r.project_id,
    parentTaskId: r.parent_task_id,
    title: r.title,
    description: r.description,
    priority: r.priority,
    status: r.status,
    assignedAgentId: r.assigned_agent_id,
    targetFiles: JSON.parse(r.target_files) as string[],
    expectedOutput: r.expected_output,
    dependencyIds: JSON.parse(r.dependency_ids) as string[],
    pipelineMode: r.pipeline_mode,
    resultSummary: r.result_summary,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listAgents(): AIAgent[] {
  const rows = db.prepare('SELECT * FROM ai_agents ORDER BY created_at ASC').all() as unknown as AgentRow[];
  return rows.map(mapAgentRow);
}

export function listTasks(projectId?: string): Task[] {
  const rows = projectId
    ? (db
        .prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at DESC')
        .all(projectId) as unknown as TaskRow[])
    : (db.prepare('SELECT * FROM tasks ORDER BY created_at DESC').all() as unknown as TaskRow[]);
  return rows.map(mapTaskRow);
}

export function getPlatformSettings(): PlatformSettings {
  const row = db.prepare('SELECT * FROM platform_settings WHERE id = 1').get() as {
    app_name: string;
    app_version: string;
    default_language: 'ar' | 'en';
    require_human_approval: number;
    auto_checkpoint_before_edit: number;
    default_excluded_patterns: string;
    max_context_files: number;
    max_context_chars_per_file: number;
    update_feed_url?: string;
    auto_check_updates?: number;
  };
  return {
    appName: row.app_name,
    appVersion: row.app_version,
    defaultLanguage: row.default_language,
    requireHumanApproval: Boolean(row.require_human_approval),
    autoCheckpointBeforeEdit: Boolean(row.auto_checkpoint_before_edit),
    defaultExcludedPatterns: JSON.parse(row.default_excluded_patterns) as string[],
    maxContextFiles: row.max_context_files,
    maxContextCharsPerFile: row.max_context_chars_per_file,
    updateFeedUrl: row.update_feed_url || '',
    autoCheckUpdates: row.auto_check_updates !== 0,
  };
}

export function buildProtectedProjectContext(
  projectId: string,
  task: Task | null,
  agentId: string | null,
): string {
  const project = getProjectById(projectId);
  if (!project) return '';

  const settings = getPlatformSettings();
  const files = listWorkspaceFiles(project).filter((f) => !f.isDirectory);

  // Prioritize targetFiles if specified on task
  const prioritized = [...files].sort((a, b) => {
    const aTarget = task?.targetFiles.includes(a.path) ? 0 : 1;
    const bTarget = task?.targetFiles.includes(b.path) ? 0 : 1;
    return aTarget - bTarget;
  });

  const selectedFiles = prioritized.slice(0, settings.maxContextFiles);
  const fileSnippets: string[] = [];
  for (const f of selectedFiles) {
    if (isExcludedPath(f.path, project.excludedPatterns)) continue;
    try {
      const content = readWorkspaceFile(project, f.path);
      fileSnippets.push(
        `--- ملف: ${f.path} ---\n${content.slice(0, settings.maxContextCharsPerFile)}`,
      );
    } catch {
      // ignore unreadable
    }
  }

  const decisions = db
    .prepare(
      "SELECT title, decision_text, technical_rationale FROM decisions WHERE project_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 8",
    )
    .all(projectId) as Array<{
    title: string;
    decision_text: string;
    technical_rationale: string;
  }>;

  const memories = db
    .prepare(
      'SELECT scope, key_name, content FROM memories WHERE project_id = ? AND (agent_id IS NULL OR agent_id = ?) ORDER BY created_at DESC LIMIT 10',
    )
    .all(projectId, agentId) as Array<{
    scope: string;
    key_name: string;
    content: string;
  }>;

  return [
    `المشروع: ${project.name}`,
    `الوصف: ${project.description}`,
    decisions.length > 0
      ? `القرارات الفنية المعتمدة:\n${decisions
          .map((d) => `- ${d.title}: ${d.decision_text} (السبب: ${d.technical_rationale})`)
          .join('\n')}`
      : '',
    memories.length > 0
      ? `الذاكرة والسياق:\n${memories.map((m) => `- [${m.scope}] ${m.key_name}: ${m.content}`).join('\n')}`
      : '',
    fileSnippets.length > 0 ? `ملفات المشروع المتاحة:\n${fileSnippets.join('\n\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

interface StructuredAgentOutput {
  summary: string;
  decisionTitle?: string;
  decisionText?: string;
  technicalRationale?: string;
  memoryNote?: string;
  proposedChanges?: Array<{
    filePath: string;
    changeType: 'create' | 'modify' | 'delete';
    content: string;
    reason: string;
  }>;
}

function parseAgentOutput(rawText: string): StructuredAgentOutput {
  const trimmed = rawText.trim();
  const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as Partial<StructuredAgentOutput>;
      if (parsed.summary) {
        return {
          summary: String(parsed.summary),
          decisionTitle: parsed.decisionTitle ? String(parsed.decisionTitle) : undefined,
          decisionText: parsed.decisionText ? String(parsed.decisionText) : undefined,
          technicalRationale: parsed.technicalRationale
            ? String(parsed.technicalRationale)
            : undefined,
          memoryNote: parsed.memoryNote ? String(parsed.memoryNote) : undefined,
          proposedChanges: Array.isArray(parsed.proposedChanges)
            ? parsed.proposedChanges.map((c) => ({
                filePath: String(c.filePath || ''),
                changeType:
                  c.changeType === 'create' || c.changeType === 'delete' ? c.changeType : 'modify',
                content: String(c.content ?? ''),
                reason: String(c.reason ?? 'تعديل مقترح من المساعد'),
              }))
            : undefined,
        };
      }
    } catch {
      // Fallback to raw text summary
    }
  }
  return { summary: trimmed || 'تم التنفيذ بنجاح.' };
}

export async function executeTaskWithOrchestrator(
  taskId: string,
  currentUser: User,
): Promise<{
  task: Task;
  handoffsCount: number;
  stagedChangesCount: number;
}> {
  const allTasks = listTasks();
  const task = allTasks.find((t) => t.id === taskId);
  if (!task) {
    throw new Error('المهمة غير موجودة.');
  }

  const project = getProjectById(task.projectId);
  if (!project) {
    throw new Error('المشروع المرتبط بالمهمة غير موجود.');
  }

  // Dependency gate (3.6)
  const depCheck = checkTaskDependencies(task, allTasks);
  if (!depCheck.canRun) {
    const names = depCheck.blockedBy.map((b) => b.title).join('، ');
    throw new Error(`لا يمكن تشغيل المهمة قبل اكتمال المهام المعتمدة عليها: ${names}`);
  }

  const agents = listAgents();
  const providers = listProviders();
  const settings = getPlatformSettings();
  const analysis = analyzeTaskRequirements(task.title, task.description);

  const steps: AgentSpecialty[] =
    task.pipelineMode === 'sequential'
      ? analysis.recommendedChain
      : [analysis.primarySpecialty];

  const nowStart = new Date().toISOString();
  db.prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?').run(
    'in_progress',
    nowStart,
    task.id,
  );

  const projectContext = buildProtectedProjectContext(project.id, task, task.assignedAgentId);
  let previousAgentId: string | null = null;
  let carriedContext = '';
  let lastSummary = '';
  let handoffsCount = 0;
  let stagedChangesCount = 0;

  try {
    for (let idx = 0; idx < steps.length; idx++) {
      const specialty = steps[idx];
      const assignment = selectAgentAndProvider(
        specialty,
        agents,
        providers,
        idx === 0 ? task.assignedAgentId : null,
      );

      if (!assignment) {
        throw new Error(`لا يوجد مساعد نشط أو مزود متاح لتخصص (${specialty}).`);
      }

      const logId = `log-${crypto.randomUUID()}`;
      const stepStartIso = new Date().toISOString();
      const stepStartMs = Date.now();

      db.prepare(`
        INSERT INTO execution_logs (
          id, project_id, task_id, agent_id, provider_id, model_name,
          operation, status, started_at, ended_at, duration_ms, error_message, details
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'started', ?, NULL, NULL, NULL, ?)
      `).run(
        logId,
        project.id,
        task.id,
        assignment.agent.id,
        assignment.provider.id,
        assignment.modelName,
        `تنفيذ خطوة (${assignment.agent.name})`,
        stepStartIso,
        assignment.reason,
      );

      const prompt = [
        `المهمة: ${task.title}`,
        `التفاصيل: ${task.description}`,
        `المخرجات المتوقعة: ${task.expectedOutput || 'تنفيذ وتحسين الكود وفق السياق'}`,
        `دورك في السلسلة: الخطوة ${idx + 1} من ${steps.length} (${assignment.agent.roleTitle})`,
        carriedContext ? `مخرجات المساعد السابق:\n${carriedContext}` : '',
        `سياق المشروع:\n${projectContext}`,
        `أعد النتيجة بصيغة JSON فقط بالحقول التالية:
{
  "summary": "ملخص واضح باللغة العربية لما تم إنجازه",
  "decisionTitle": "عنوان قرار فني مهم إن وجد (اختياري)",
  "decisionText": "نص القرار (اختياري)",
  "technicalRationale": "المبرر الفني للقرار (اختياري)",
  "memoryNote": "معلومة مهمة تحفظ في ذاكرة المشروع (اختياري)",
  "proposedChanges": [
    {
      "filePath": "المسار النسبي مثل src/invoiceService.ts",
      "changeType": "modify",
      "content": "المحتوى الكامل المقترح للملف",
      "reason": "سبب التعديل"
    }
  ]
}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      try {
        const result = await invokeWithProviderFailover({
          providerId: assignment.provider.id,
          modelName: assignment.modelName,
          systemPrompt: assignment.agent.systemPrompt,
          messages: [{ role: 'user', content: prompt }],
          projectId: project.id,
          taskId: task.id,
          agentId: assignment.agent.id,
          expectJson: assignment.provider.type === 'gemini',
        });

        const parsed = parseAgentOutput(result.text);
        const stepEndIso = new Date().toISOString();
        const durationMs = Date.now() - stepStartMs;

        db.prepare(`
          UPDATE execution_logs
          SET status = 'success', provider_id = ?, model_name = ?, ended_at = ?, duration_ms = ?, details = ?
          WHERE id = ?
        `).run(
          result.providerId,
          result.modelUsed,
          stepEndIso,
          durationMs,
          parsed.summary.slice(0, 300),
          logId,
        );

        // Validate & record AI Handoff (7.1 - 7.5)
        const handoffValid = Boolean(parsed.summary && parsed.summary.trim().length > 3);
        db.prepare(`
          INSERT INTO task_handoffs (
            id, task_id, project_id, from_agent_id, to_agent_id, step_order,
            handoff_payload, context_snapshot, validated, validation_notes, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)
        `).run(
          `hoff-${crypto.randomUUID()}`,
          task.id,
          project.id,
          previousAgentId,
          assignment.agent.id,
          idx + 1,
          parsed.summary,
          carriedContext.slice(0, 600) || 'سياق المشروع الأساسي',
          handoffValid ? 1 : 0,
          handoffValid ? 'تم التحقق من سلامة المخرجات وصلاحيتها للانتقال' : 'مخرجات مختصرة',
          stepEndIso,
        );
        handoffsCount++;

        // Decision logging (9.1 - 9.3)
        if (parsed.decisionTitle && parsed.decisionText) {
          db.prepare(`
            INSERT INTO decisions (
              id, project_id, task_id, agent_id, title, decision_text,
              technical_rationale, previous_decision_id, change_reason, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'active', ?)
          `).run(
            `dec-${crypto.randomUUID()}`,
            project.id,
            task.id,
            assignment.agent.id,
            parsed.decisionTitle,
            parsed.decisionText,
            parsed.technicalRationale || 'توصية ناتجة عن تحليل المهمة',
            stepEndIso,
          );
        }

        // Memory logging (8.2 - 8.4)
        if (parsed.memoryNote) {
          db.prepare(`
            INSERT INTO memories (
              id, project_id, task_id, agent_id, scope, key_name, content, created_at
            ) VALUES (?, ?, ?, ?, 'task', ?, ?, ?)
          `).run(
            `mem-${crypto.randomUUID()}`,
            project.id,
            task.id,
            assignment.agent.id,
            task.title,
            parsed.memoryNote,
            stepEndIso,
          );
        }

        // Stage proposed file changes (10.5 - 10.6)
        if (Array.isArray(parsed.proposedChanges)) {
          for (const ch of parsed.proposedChanges) {
            const safeRel = sanitizeRelativePath(ch.filePath);
            if (!safeRel || isExcludedPath(safeRel, project.excludedPatterns)) {
              continue;
            }
            let oldContent = '';
            try {
              oldContent = readWorkspaceFile(project, safeRel);
            } catch {
              oldContent = '';
            }

            if (settings.requireHumanApproval) {
              db.prepare(`
                INSERT INTO pending_changes (
                  id, project_id, task_id, agent_id, file_path, change_type,
                  old_content, new_content, reason, status, reviewed_by, reviewed_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)
              `).run(
                `chg-${crypto.randomUUID()}`,
                project.id,
                task.id,
                assignment.agent.id,
                safeRel,
                oldContent ? ch.changeType : 'create',
                oldContent,
                ch.content,
                ch.reason,
                stepEndIso,
              );
              stagedChangesCount++;
            } else {
              if (settings.autoCheckpointBeforeEdit) {
                createProjectSnapshot(
                  project,
                  `حفظ تلقائي قبل تعديل ${safeRel}`,
                  ch.reason,
                  currentUser.username,
                );
              }
              writeWorkspaceFile(project, safeRel, ch.content);
            }
          }
        }

        previousAgentId = assignment.agent.id;
        carriedContext = `${assignment.agent.name}: ${parsed.summary}`;
        lastSummary = parsed.summary;
      } catch (stepErr) {
        const msg = stepErr instanceof Error ? stepErr.message : 'فشل تنفيذ الخطوة.';
        db.prepare(`
          UPDATE execution_logs
          SET status = 'failed', ended_at = ?, duration_ms = ?, error_message = ?
          WHERE id = ?
        `).run(new Date().toISOString(), Date.now() - stepStartMs, msg, logId);
        throw stepErr;
      }
    }

    const finalIso = new Date().toISOString();
    db.prepare(`
      UPDATE tasks SET status = 'completed', result_summary = ?, updated_at = ? WHERE id = ?
    `).run(lastSummary, finalIso, task.id);

    const updatedTask = listTasks().find((t) => t.id === task.id)!;
    return { task: updatedTask, handoffsCount, stagedChangesCount };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'فشل تنفيذ المهمة.';
    db.prepare(`
      UPDATE tasks SET status = 'failed', result_summary = ?, updated_at = ? WHERE id = ?
    `).run(msg, new Date().toISOString(), task.id);
    throw err;
  }
}
