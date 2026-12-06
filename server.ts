import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import {
  createSessionForUser,
  getUserFromBearerHeader,
  getUsersCount,
  hashPassword,
  logActivity,
  requireAuth,
  requireRole,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth';
import {
  checkDatabaseIntegrity,
  createDatabaseBackup,
  db,
  encryptVaultSecret,
  initializeDatabase,
} from './server/db';
import {
  buildProtectedProjectContext,
  executeTaskWithOrchestrator,
  getPlatformSettings,
  listAgents,
  listTasks,
} from './server/orchestrator';
import { buildInstallableZipBuffer } from './server/packager';
import {
  invokeWithProviderFailover,
  listProviders,
  testProviderConnection,
  validateProviderBaseUrl,
} from './server/providers';
import {
  createProjectSnapshot,
  deleteProjectWorkspace,
  deleteWorkspaceFile,
  getProjectById,
  listWorkspaceFiles,
  readWorkspaceFile,
  restoreProjectSnapshot,
  WORKSPACES_ROOT,
  writeWorkspaceFile,
} from './server/workspace';
import { checkForRemoteUpdates, validateUpdateFeedInput } from './server/updater';
import { hasCircularDependency } from './src/shared/routerLogic';
import { DEFAULT_EXCLUDED_PATTERNS, isExcludedPath, sanitizeRelativePath } from './src/shared/security';
import type {
  AgentSpecialty,
  ProjectStatus,
  ProviderType,
  TaskPriority,
  TaskStatus,
  UserRole,
} from './src/shared/types';

if (process.env.AITEAM_DATA_DIR) {
  const userEnvPath = path.join(process.env.AITEAM_DATA_DIR, '.env');
  if (fs.existsSync(userEnvPath)) {
    dotenv.config({ path: userEnvPath });
  }
}
dotenv.config();
initializeDatabase();

async function startServer(): Promise<void> {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '15mb' }));

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'AITeam', version: '1.1.2' });
  });

  // ------------------------------------------------------------------
  // 1. Auth & User Management (15.1 - 15.7)
  // ------------------------------------------------------------------
  app.get('/api/auth/status', (req, res) => {
    const usersCount = getUsersCount();
    const session = getUserFromBearerHeader(req.headers.authorization);
    res.json({
      needsBootstrap: usersCount === 0,
      user: session?.user ?? null,
    });
  });

  app.post('/api/auth/bootstrap', (req, res) => {
    if (getUsersCount() > 0) {
      res.status(409).json({ error: 'تم إعداد حساب المدير مسبقاً.' });
      return;
    }
    const { username, displayName, password } = req.body as {
      username?: string;
      displayName?: string;
      password?: string;
    };
    if (!username || username.trim().length < 3) {
      res.status(400).json({ error: 'يجب أن يكون اسم المستخدم 3 أحرف على الأقل.' });
      return;
    }
    if (!password || password.length < 6) {
      res.status(400).json({ error: 'يجب أن تكون كلمة المرور 6 أحرف على الأقل.' });
      return;
    }

    const userId = `usr-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const cleanUsername = username.trim().toLowerCase();
    const cleanDisplay = (displayName || username).trim();

    db.prepare(`
      INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
      VALUES (?, ?, ?, ?, 'admin', 1, ?)
    `).run(userId, cleanUsername, cleanDisplay, hashPassword(password), now);

    const token = createSessionForUser(userId);
    const user = {
      id: userId,
      username: cleanUsername,
      displayName: cleanDisplay,
      role: 'admin' as UserRole,
      active: true,
      createdAt: now,
    };
    logActivity(user, 'BOOTSTRAP_ADMIN', 'user', userId, 'تأسيس حساب المدير الأول للمنصة');
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body as { username?: string; password?: string };
    if (!username || !password) {
      res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(username.trim().toLowerCase()) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
          role: UserRole;
          active: number;
          created_at: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
      return;
    }
    if (!row.active) {
      res.status(403).json({ error: 'تم تعطيل هذا الحساب من قبل المدير.' });
      return;
    }

    const token = createSessionForUser(row.id);
    const user = {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      active: true,
      createdAt: row.created_at,
    };
    logActivity(user, 'LOGIN', 'session', null, 'تسجيل دخول ناجح');
    res.json({ token, user });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.tokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.tokenHash);
    }
    logActivity(req.user ?? null, 'LOGOUT', 'session', null, 'تسجيل خروج');
    res.json({ ok: true });
  });

  app.get('/api/users', requireAuth, requireRole(['admin']), (_req, res) => {
    const rows = db
      .prepare('SELECT id, username, display_name, role, active, created_at FROM users ORDER BY created_at ASC')
      .all() as Array<{
      id: string;
      username: string;
      display_name: string;
      role: UserRole;
      active: number;
      created_at: string;
    }>;
    res.json(
      rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
        active: Boolean(r.active),
        createdAt: r.created_at,
      })),
    );
  });

  app.post('/api/users', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const { username, displayName, password, role } = req.body as {
      username?: string;
      displayName?: string;
      password?: string;
      role?: UserRole;
    };
    if (!username || username.trim().length < 3 || !password || password.length < 6) {
      res.status(400).json({ error: 'بيانات المستخدم غير مكتملة (كلمة المرور 6 أحرف على الأقل).' });
      return;
    }
    const validRole: UserRole = role === 'admin' || role === 'reviewer' ? role : 'developer';
    const userId = `usr-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    try {
      db.prepare(`
        INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
        VALUES (?, ?, ?, ?, ?, 1, ?)
      `).run(
        userId,
        username.trim().toLowerCase(),
        (displayName || username).trim(),
        hashPassword(password),
        validRole,
        now,
      );
      logActivity(
        req.user!,
        'CREATE_USER',
        'user',
        userId,
        `إضافة مستخدم (${username.trim()}) بصلاحية ${validRole}`,
      );
      res.status(201).json({
        id: userId,
        username: username.trim().toLowerCase(),
        displayName: (displayName || username).trim(),
        role: validRole,
        active: true,
        createdAt: now,
      });
    } catch {
      res.status(409).json({ error: 'اسم المستخدم مسجل مسبقاً.' });
    }
  });

  app.patch('/api/users/:id', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const { role, active } = req.body as { role?: UserRole; active?: boolean };
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as
      | { id: string; role: UserRole; active: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    const nextRole = role ?? existing.role;
    const nextActive = typeof active === 'boolean' ? (active ? 1 : 0) : existing.active;
    db.prepare('UPDATE users SET role = ?, active = ? WHERE id = ?').run(
      nextRole,
      nextActive,
      req.params.id,
    );
    logActivity(req.user!, 'UPDATE_USER', 'user', req.params.id, `تحديث الصلاحية/التفعيل`);
    res.json({ ok: true });
  });

  app.get('/api/activity-logs', requireAuth, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 100')
      .all() as Array<{
      id: string;
      user_id: string | null;
      username: string;
      action: string;
      resource_type: string;
      resource_id: string | null;
      details: string;
      created_at: string;
    }>;
    res.json(
      rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        username: r.username,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        details: r.details,
        createdAt: r.created_at,
      })),
    );
  });

  // ------------------------------------------------------------------
  // 2. Projects, Files & Snapshots / Git (2.1 - 2.6, 10.1 - 11.6)
  // ------------------------------------------------------------------
  app.get('/api/projects', requireAuth, (_req, res) => {
    const rows = db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Array<{
      id: string;
      name: string;
      description: string;
      status?: ProjectStatus;
      workspace_path: string;
      source_type: 'created' | 'imported';
      git_enabled: number;
      excluded_patterns: string;
      created_at: string;
      updated_at: string;
    }>;
    res.json(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        status: r.status === 'completed' ? 'completed' : 'in_progress',
        workspacePath: r.workspace_path,
        sourceType: r.source_type,
        gitEnabled: Boolean(r.git_enabled),
        excludedPatterns: JSON.parse(r.excluded_patterns) as string[],
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    );
  });

  app.patch(
    '/api/projects/:id',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const existing = getProjectById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const { name, description, status } = req.body as {
        name?: string;
        description?: string;
        status?: ProjectStatus;
      };
      const nextStatus: ProjectStatus =
        status === 'completed' ? 'completed' : status === 'in_progress' ? 'in_progress' : existing.status;

      db.prepare(`
        UPDATE projects SET name = ?, description = ?, status = ?, updated_at = ? WHERE id = ?
      `).run(
        name?.trim() || existing.name,
        description !== undefined ? description.trim() : existing.description,
        nextStatus,
        new Date().toISOString(),
        existing.id,
      );

      logActivity(
        req.user!,
        'UPDATE_PROJECT',
        'project',
        existing.id,
        `تحديث حالة/بيانات المشروع (${nextStatus === 'completed' ? 'منتهي' : 'تحت التنفيذ'})`,
      );
      res.json(getProjectById(existing.id));
    },
  );

  app.delete(
    '/api/projects/:id',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const existing = getProjectById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }

      db.prepare('DELETE FROM projects WHERE id = ?').run(existing.id);
      deleteProjectWorkspace(existing);
      logActivity(req.user!, 'DELETE_PROJECT', 'project', existing.id, `حذف المشروع: ${existing.name}`);
      res.json({ ok: true });
    },
  );

  app.post(
    '/api/projects',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const { name, description, sourceType, importedFiles, excludedPatterns } = req.body as {
        name?: string;
        description?: string;
        sourceType?: 'created' | 'imported';
        importedFiles?: Array<{ path: string; content: string }>;
        excludedPatterns?: string[];
      };
      if (!name || name.trim().length < 2) {
        res.status(400).json({ error: 'يرجى إدخال اسم المشروع.' });
        return;
      }

      const id = `proj-${crypto.randomUUID().slice(0, 8)}`;
      const wsPath = path.join(WORKSPACES_ROOT, id);
      fs.mkdirSync(wsPath, { recursive: true });
      const now = new Date().toISOString();
      const patterns =
        Array.isArray(excludedPatterns) && excludedPatterns.length > 0
          ? excludedPatterns
          : DEFAULT_EXCLUDED_PATTERNS;

      db.prepare(`
        INSERT INTO projects (
          id, name, description, workspace_path, source_type, git_enabled, excluded_patterns, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(
        id,
        name.trim(),
        (description || '').trim() || 'مشروع برمجي مُدار عبر AITeam',
        wsPath,
        sourceType === 'imported' ? 'imported' : 'created',
        JSON.stringify(patterns),
        now,
        now,
      );

      const project = getProjectById(id)!;
      let importedCount = 0;
      let skippedExcludedCount = 0;

      if (Array.isArray(importedFiles) && importedFiles.length > 0) {
        for (const f of importedFiles) {
          const safeRel = sanitizeRelativePath(f.path);
          if (!safeRel || isExcludedPath(safeRel, patterns)) {
            skippedExcludedCount++;
            continue;
          }
          writeWorkspaceFile(project, safeRel, f.content ?? '');
          importedCount++;
        }
      } else {
        writeWorkspaceFile(
          project,
          'README.md',
          `# ${project.name}\n\n${project.description}\n`,
        );
        importedCount = 1;
      }

      createProjectSnapshot(
        project,
        'نقطة الحفظ الأولية',
        sourceType === 'imported'
          ? `استيراد ${importedCount} ملف (تم استبعاد ${skippedExcludedCount} ملف حساس)`
          : 'تأسيس مساحة عمل المشروع',
        req.user!.username,
      );

      logActivity(req.user!, 'CREATE_PROJECT', 'project', id, `إنشاء مشروع (${project.name})`);
      res.status(201).json({ project, importedCount, skippedExcludedCount });
    },
  );

  app.get('/api/projects/:id/files', requireAuth, (req, res) => {
    const project = getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    res.json(listWorkspaceFiles(project));
  });

  app.get('/api/projects/:id/file', requireAuth, (req, res) => {
    const project = getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    const relPath = String(req.query.path || '');
    try {
      const content = readWorkspaceFile(project, relPath);
      res.json({ path: relPath, content });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر قراءة الملف.' });
    }
  });

  app.post(
    '/api/projects/:id/file',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const project = getProjectById(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const { path: relPath, content } = req.body as { path?: string; content?: string };
      if (!relPath) {
        res.status(400).json({ error: 'يرجى تحديد مسار الملف.' });
        return;
      }
      try {
        writeWorkspaceFile(project, relPath, content ?? '');
        logActivity(req.user!, 'WRITE_FILE', 'project', project.id, `حفظ الملف ${relPath}`);
        res.json({ ok: true, path: relPath });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الملف.' });
      }
    },
  );

  app.delete(
    '/api/projects/:id/file',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const project = getProjectById(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const relPath = String(req.query.path || '');
      try {
        deleteWorkspaceFile(project, relPath);
        logActivity(req.user!, 'DELETE_FILE', 'project', project.id, `حذف الملف ${relPath}`);
        res.json({ ok: true });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حذف الملف.' });
      }
    },
  );

  app.get('/api/projects/:id/snapshots', requireAuth, (req, res) => {
    const rows = db
      .prepare('SELECT * FROM project_snapshots WHERE project_id = ? ORDER BY created_at DESC')
      .all(req.params.id) as Array<{
      id: string;
      project_id: string;
      label: string;
      description: string;
      git_commit_hash: string | null;
      file_count: number;
      created_by: string;
      created_at: string;
    }>;
    res.json(
      rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        label: r.label,
        description: r.description,
        gitCommitHash: r.git_commit_hash,
        fileCount: r.file_count,
        createdBy: r.created_by,
        createdAt: r.created_at,
      })),
    );
  });

  app.post(
    '/api/projects/:id/snapshots',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const project = getProjectById(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const { label, description } = req.body as { label?: string; description?: string };
      const snap = createProjectSnapshot(
        project,
        (label || '').trim() || `نقطة حفظ ${new Date().toLocaleTimeString('ar-EG')}`,
        (description || '').trim() || 'نسخة احتياطية يدوية للمشروع',
        req.user!.username,
      );
      logActivity(req.user!, 'CREATE_SNAPSHOT', 'project', project.id, `إنشاء نقطة حفظ ${snap.id}`);
      res.status(201).json(snap);
    },
  );

  app.post(
    '/api/projects/:id/snapshots/:snapId/restore',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const project = getProjectById(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      try {
        const restoredCount = restoreProjectSnapshot(project, req.params.snapId);
        logActivity(
          req.user!,
          'RESTORE_SNAPSHOT',
          'project',
          project.id,
          `استعادة نقطة الحفظ (${restoredCount} ملف)`,
        );
        res.json({ ok: true, restoredCount });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر استعادة النسخة.' });
      }
    },
  );

  // ------------------------------------------------------------------
  // 3. Tasks, Dependencies & AI Handoffs (3.1 - 3.6, 6.1 - 7.5)
  // ------------------------------------------------------------------
  app.get('/api/tasks', requireAuth, (req, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
    res.json(listTasks(projectId));
  });

  app.post(
    '/api/tasks',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const {
        projectId,
        parentTaskId,
        title,
        description,
        priority,
        assignedAgentId,
        targetFiles,
        expectedOutput,
        dependencyIds,
        pipelineMode,
      } = req.body as {
        projectId?: string;
        parentTaskId?: string | null;
        title?: string;
        description?: string;
        priority?: TaskPriority;
        assignedAgentId?: string | null;
        targetFiles?: string[];
        expectedOutput?: string;
        dependencyIds?: string[];
        pipelineMode?: 'single' | 'sequential';
      };

      if (!projectId || !title || title.trim().length < 2) {
        res.status(400).json({ error: 'يرجى تحديد المشروع وعنوان المهمة.' });
        return;
      }

      const id = `task-${crypto.randomUUID().slice(0, 8)}`;
      const deps = Array.isArray(dependencyIds) ? dependencyIds : [];
      const allTasks = listTasks(projectId);
      if (hasCircularDependency(id, deps, allTasks)) {
        res.status(400).json({ error: 'تم اكتشاف اعتمادية دائرية بين المهام.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO tasks (
          id, project_id, parent_task_id, title, description, priority, status,
          assigned_agent_id, target_files, expected_output, dependency_ids,
          pipeline_mode, result_summary, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, NULL, ?, ?)
      `).run(
        id,
        projectId,
        parentTaskId || null,
        title.trim(),
        (description || '').trim(),
        priority === 'high' || priority === 'low' ? priority : 'medium',
        assignedAgentId || null,
        JSON.stringify(Array.isArray(targetFiles) ? targetFiles : []),
        (expectedOutput || '').trim(),
        JSON.stringify(deps),
        pipelineMode === 'single' ? 'single' : 'sequential',
        now,
        now,
      );

      logActivity(req.user!, 'CREATE_TASK', 'task', id, `إنشاء مهمة: ${title.trim()}`);
      const created = listTasks().find((t) => t.id === id);
      res.status(201).json(created);
    },
  );

  app.patch(
    '/api/tasks/:id',
    requireAuth,
    requireRole(['admin', 'developer', 'reviewer']),
    (req: AuthenticatedRequest, res) => {
      const all = listTasks();
      const existing = all.find((t) => t.id === req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'المهمة غير موجودة.' });
        return;
      }
      const { status, priority, assignedAgentId, dependencyIds } = req.body as {
        status?: TaskStatus;
        priority?: TaskPriority;
        assignedAgentId?: string | null;
        dependencyIds?: string[];
      };

      if (Array.isArray(dependencyIds) && hasCircularDependency(existing.id, dependencyIds, all)) {
        res.status(400).json({ error: 'اعتمادية دائرية غير مسموح بها.' });
        return;
      }

      db.prepare(`
        UPDATE tasks
        SET status = ?, priority = ?, assigned_agent_id = ?, dependency_ids = ?, updated_at = ?
        WHERE id = ?
      `).run(
        status ?? existing.status,
        priority ?? existing.priority,
        assignedAgentId !== undefined ? assignedAgentId : existing.assignedAgentId,
        JSON.stringify(dependencyIds ?? existing.dependencyIds),
        new Date().toISOString(),
        existing.id,
      );

      logActivity(req.user!, 'UPDATE_TASK', 'task', existing.id, 'تحديث بيانات/حالة المهمة');
      res.json(listTasks().find((t) => t.id === existing.id));
    },
  );

  app.post(
    '/api/tasks/:id/run',
    requireAuth,
    requireRole(['admin', 'developer']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await executeTaskWithOrchestrator(req.params.id, req.user!);
        logActivity(
          req.user!,
          'RUN_TASK',
          'task',
          req.params.id,
          `تنفيذ المهمة عبر المنسّق (${result.handoffsCount} تسليم، ${result.stagedChangesCount} تعديل مقترح)`,
        );
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'تعذر تشغيل المهمة.',
        });
      }
    },
  );

  app.get('/api/handoffs', requireAuth, (req, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const rows = projectId
      ? (db
          .prepare('SELECT * FROM task_handoffs WHERE project_id = ? ORDER BY created_at DESC LIMIT 80')
          .all(projectId) as Array<Record<string, unknown>>)
      : (db
          .prepare('SELECT * FROM task_handoffs ORDER BY created_at DESC LIMIT 80')
          .all() as Array<Record<string, unknown>>);

    res.json(
      rows.map((r) => ({
        id: r.id,
        taskId: r.task_id,
        projectId: r.project_id,
        fromAgentId: r.from_agent_id,
        toAgentId: r.to_agent_id,
        stepOrder: r.step_order,
        handoffPayload: r.handoff_payload,
        contextSnapshot: r.context_snapshot,
        validated: Boolean(r.validated),
        validationNotes: r.validation_notes,
        status: r.status,
        createdAt: r.created_at,
      })),
    );
  });

  // ------------------------------------------------------------------
  // 4. Pending File Changes & Human Approval (10.4 - 10.7)
  // ------------------------------------------------------------------
  app.get('/api/pending-changes', requireAuth, (req, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const rows = projectId
      ? (db
          .prepare('SELECT * FROM pending_changes WHERE project_id = ? ORDER BY created_at DESC')
          .all(projectId) as Array<Record<string, unknown>>)
      : (db
          .prepare('SELECT * FROM pending_changes ORDER BY created_at DESC')
          .all() as Array<Record<string, unknown>>);

    res.json(
      rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        taskId: r.task_id,
        agentId: r.agent_id,
        filePath: r.file_path,
        changeType: r.change_type,
        oldContent: r.old_content,
        newContent: r.new_content,
        reason: r.reason,
        status: r.status,
        reviewedBy: r.reviewed_by,
        reviewedAt: r.reviewed_at,
        createdAt: r.created_at,
      })),
    );
  });

  app.post(
    '/api/pending-changes/:id/approve',
    requireAuth,
    requireRole(['admin', 'reviewer', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const ch = db.prepare('SELECT * FROM pending_changes WHERE id = ?').get(req.params.id) as
        | {
            id: string;
            project_id: string;
            file_path: string;
            change_type: 'create' | 'modify' | 'delete';
            new_content: string;
            reason: string;
            status: string;
          }
        | undefined;
      if (!ch || ch.status !== 'pending') {
        res.status(404).json({ error: 'التعديل غير موجود أو تمت مراجعته مسبقاً.' });
        return;
      }

      const project = getProjectById(ch.project_id);
      if (!project) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }

      const settings = getPlatformSettings();
      if (settings.autoCheckpointBeforeEdit) {
        createProjectSnapshot(
          project,
          `حفظ قبل اعتماد ${ch.file_path}`,
          ch.reason,
          req.user!.username,
        );
      }

      if (ch.change_type === 'delete') {
        deleteWorkspaceFile(project, ch.file_path);
      } else {
        writeWorkspaceFile(project, ch.file_path, ch.new_content);
      }

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE pending_changes SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ?
      `).run(req.user!.username, now, ch.id);

      logActivity(
        req.user!,
        'APPROVE_CHANGE',
        'pending_change',
        ch.id,
        `اعتماد وتطبيق التعديل على ${ch.file_path}`,
      );
      res.json({ ok: true });
    },
  );

  app.post(
    '/api/pending-changes/:id/reject',
    requireAuth,
    requireRole(['admin', 'reviewer', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const now = new Date().toISOString();
      const info = db
        .prepare(
          "UPDATE pending_changes SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'",
        )
        .run(req.user!.username, now, req.params.id);

      if (info.changes === 0) {
        res.status(404).json({ error: 'التعديل غير موجود أو تمت مراجعته مسبقاً.' });
        return;
      }
      logActivity(req.user!, 'REJECT_CHANGE', 'pending_change', req.params.id, 'رفض التعديل المقترح');
      res.json({ ok: true });
    },
  );

  // ------------------------------------------------------------------
  // 5. AI Team & Providers (4.1 - 5.9)
  // ------------------------------------------------------------------
  app.get('/api/agents', requireAuth, (_req, res) => {
    res.json(listAgents());
  });

  app.post(
    '/api/agents',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const { name, roleTitle, specialty, responsibilities, systemPrompt, providerId, modelName } =
        req.body as {
          name?: string;
          roleTitle?: string;
          specialty?: AgentSpecialty;
          responsibilities?: string[];
          systemPrompt?: string;
          providerId?: string;
          modelName?: string;
        };
      if (!name || !specialty || !providerId) {
        res.status(400).json({ error: 'يرجى تحديد اسم المساعد والتخصص والمزوّد.' });
        return;
      }
      const id = `agent-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO ai_agents (
          id, name, role_title, specialty, responsibilities,
          system_prompt, provider_id, model_name, active, max_retries, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 2, ?)
      `).run(
        id,
        name.trim(),
        (roleTitle || specialty).trim(),
        specialty,
        JSON.stringify(Array.isArray(responsibilities) ? responsibilities : []),
        (systemPrompt || '').trim() || 'مساعد ذكاء اصطناعي متخصص في فريق التطوير.',
        providerId,
        (modelName || '').trim() || 'gemini-2.5-flash',
        now,
      );
      logActivity(req.user!, 'CREATE_AGENT', 'agent', id, `إضافة مساعد: ${name.trim()}`);
      res.status(201).json(listAgents().find((a) => a.id === id));
    },
  );

  app.patch(
    '/api/agents/:id',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const existing = listAgents().find((a) => a.id === req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'المساعد غير موجود.' });
        return;
      }
      const { active, providerId, modelName, systemPrompt } = req.body as {
        active?: boolean;
        providerId?: string;
        modelName?: string;
        systemPrompt?: string;
      };

      db.prepare(`
        UPDATE ai_agents
        SET active = ?, provider_id = ?, model_name = ?, system_prompt = ?
        WHERE id = ?
      `).run(
        typeof active === 'boolean' ? (active ? 1 : 0) : existing.active ? 1 : 0,
        providerId ?? existing.providerId,
        modelName ?? existing.modelName,
        systemPrompt ?? existing.systemPrompt,
        existing.id,
      );
      logActivity(req.user!, 'UPDATE_AGENT', 'agent', existing.id, `تحديث إعدادات ${existing.name}`);
      res.json(listAgents().find((a) => a.id === existing.id));
    },
  );

  app.get('/api/providers', requireAuth, (_req, res) => {
    res.json(listProviders());
  });

  app.post(
    '/api/providers',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const { name, type, baseUrl, defaultModel, availableModels, isFree, apiKey } = req.body as {
        name?: string;
        type?: ProviderType;
        baseUrl?: string;
        defaultModel?: string;
        availableModels?: string[];
        isFree?: boolean;
        apiKey?: string;
      };

      if (!name?.trim() || !defaultModel?.trim()) {
        res.status(400).json({ error: 'يرجى إدخال اسم المزوّد واسم النموذج الافتراضي.' });
        return;
      }

      const provType: ProviderType =
        type === 'ollama' || type === 'openrouter' || type === 'openai' ? type : 'custom';

      let validatedUrl = '';
      try {
        validatedUrl = validateProviderBaseUrl(
          provType,
          baseUrl?.trim() || (provType === 'ollama' ? 'http://localhost:11434' : 'https://api.openai.com/v1'),
        );
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'عنوان الخادم غير صالح.' });
        return;
      }

      const id = `prov-custom-${crypto.randomUUID().slice(0, 8)}`;
      const cleanModel = defaultModel.trim();
      const modelsList = Array.from(
        new Set(
          [cleanModel, ...(Array.isArray(availableModels) ? availableModels : [])]
            .map((m) => String(m).trim())
            .filter(Boolean),
        ),
      );
      const encryptedKey =
        provType !== 'ollama' && typeof apiKey === 'string' && apiKey.trim()
          ? encryptVaultSecret(apiKey.trim())
          : null;

      db.prepare(`
        INSERT INTO ai_providers (
          id, name, type, base_url, default_model, available_models,
          is_free, enabled, status, last_error, last_tested_at, api_key_enc,
          monthly_limit_tokens, used_tokens
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'disconnected', NULL, NULL, ?, NULL, 0)
      `).run(
        id,
        name.trim(),
        provType,
        validatedUrl,
        cleanModel,
        JSON.stringify(modelsList),
        typeof isFree === 'boolean' ? (isFree ? 1 : 0) : 1,
        encryptedKey,
      );

      logActivity(req.user!, 'CREATE_PROVIDER', 'provider', id, `إضافة مزود مخصص: ${name.trim()}`);
      res.status(201).json(listProviders().find((p) => p.id === id));
    },
  );

  app.patch(
    '/api/providers/:id',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(req.params.id) as
        | {
            id: string;
            type: ProviderType;
            base_url: string;
            default_model: string;
            available_models: string;
            enabled: number;
          }
        | undefined;
      if (!row) {
        res.status(404).json({ error: 'المزود غير موجود.' });
        return;
      }

      const { baseUrl, defaultModel, availableModels, enabled, apiKey } = req.body as {
        baseUrl?: string;
        defaultModel?: string;
        availableModels?: string[];
        enabled?: boolean;
        apiKey?: string;
      };

      let nextBaseUrl = row.base_url;
      if (baseUrl !== undefined && baseUrl.trim()) {
        try {
          nextBaseUrl = validateProviderBaseUrl(row.type, baseUrl);
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'عنوان غير صالح.' });
          return;
        }
      }

      const nextDefaultModel = defaultModel?.trim() || row.default_model;
      let nextModels = JSON.parse(row.available_models) as string[];
      if (Array.isArray(availableModels)) {
        nextModels = Array.from(
          new Set(
            [...availableModels, nextDefaultModel].map((m) => String(m).trim()).filter(Boolean),
          ),
        );
      } else if (defaultModel?.trim() && !nextModels.includes(nextDefaultModel)) {
        nextModels = [...nextModels, nextDefaultModel];
      }

      db.prepare(`
        UPDATE ai_providers
        SET base_url = ?, default_model = ?, available_models = ?, enabled = ?
        WHERE id = ?
      `).run(
        nextBaseUrl,
        nextDefaultModel,
        JSON.stringify(nextModels),
        typeof enabled === 'boolean' ? (enabled ? 1 : 0) : row.enabled,
        row.id,
      );

      // Only third-party / custom non-Gemini keys can be stored encrypted in server vault
      if (row.type !== 'gemini' && row.type !== 'ollama' && typeof apiKey === 'string' && apiKey.trim()) {
        db.prepare('UPDATE ai_providers SET api_key_enc = ? WHERE id = ?').run(
          encryptVaultSecret(apiKey.trim()),
          row.id,
        );
      }

      logActivity(req.user!, 'UPDATE_PROVIDER', 'provider', row.id, 'تحديث إعدادات المزود');
      res.json(listProviders().find((p) => p.id === row.id));
    },
  );

  app.delete(
    '/api/providers/:id',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const coreIds = new Set(['prov-gemini', 'prov-openrouter', 'prov-ollama', 'prov-openai']);
      if (coreIds.has(req.params.id)) {
        res.status(400).json({ error: 'لا يمكن حذف المزودات الأساسية، يمكنك تعطيلها فقط.' });
        return;
      }
      db.prepare("UPDATE ai_agents SET provider_id = 'prov-gemini' WHERE provider_id = ?").run(
        req.params.id,
      );
      const info = db.prepare('DELETE FROM ai_providers WHERE id = ?').run(req.params.id);
      if (info.changes === 0) {
        res.status(404).json({ error: 'المزود غير موجود.' });
        return;
      }
      logActivity(req.user!, 'DELETE_PROVIDER', 'provider', req.params.id, 'حذف مزود مخصص');
      res.json({ ok: true });
    },
  );

  app.post('/api/providers/:id/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const updated = await testProviderConnection(req.params.id);
      logActivity(
        req.user!,
        'TEST_PROVIDER',
        'provider',
        req.params.id,
        `اختبار اتصال المزود -> ${updated.status}`,
      );
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر اختبار الاتصال.' });
    }
  });

  app.post(
    '/api/providers/:id/assign-all',
    requireAuth,
    requireRole(['admin', 'developer']),
    (req: AuthenticatedRequest, res) => {
      const prov = listProviders().find((p) => p.id === req.params.id);
      if (!prov) {
        res.status(404).json({ error: 'المزود غير موجود.' });
        return;
      }
      if (!prov.enabled) {
        res.status(400).json({ error: 'فعّل المزوّد أولاً قبل تعيينه للفريق.' });
        return;
      }
      const info = db
        .prepare('UPDATE ai_agents SET provider_id = ?, model_name = ? WHERE active = 1')
        .run(prov.id, prov.defaultModel);
      logActivity(
        req.user!,
        'ASSIGN_PROVIDER_TEAM',
        'provider',
        prov.id,
        `تعيين ${prov.name} (${prov.defaultModel}) لجميع المساعدين النشطين`,
      );
      res.json({ ok: true, updatedCount: info.changes, provider: prov });
    },
  );

  // ------------------------------------------------------------------
  // 6. Decisions, Memory & Agent Chat (8.1 - 9.5, 14.5)
  // ------------------------------------------------------------------
  app.get('/api/decisions', requireAuth, (req, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const rows = projectId
      ? (db
          .prepare('SELECT * FROM decisions WHERE project_id = ? ORDER BY created_at DESC')
          .all(projectId) as Array<Record<string, unknown>>)
      : (db.prepare('SELECT * FROM decisions ORDER BY created_at DESC').all() as Array<
          Record<string, unknown>
        >);

    res.json(
      rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        taskId: r.task_id,
        agentId: r.agent_id,
        title: r.title,
        decisionText: r.decision_text,
        technicalRationale: r.technical_rationale,
        previousDecisionId: r.previous_decision_id,
        changeReason: r.change_reason,
        status: r.status,
        createdAt: r.created_at,
      })),
    );
  });

  app.post(
    '/api/decisions',
    requireAuth,
    requireRole(['admin', 'developer', 'reviewer']),
    (req: AuthenticatedRequest, res) => {
      const { projectId, taskId, title, decisionText, technicalRationale, previousDecisionId, changeReason } =
        req.body as {
          projectId?: string;
          taskId?: string | null;
          title?: string;
          decisionText?: string;
          technicalRationale?: string;
          previousDecisionId?: string | null;
          changeReason?: string | null;
        };

      if (!projectId || !title || !decisionText) {
        res.status(400).json({ error: 'يرجى إدخال عنوان القرار ونصه.' });
        return;
      }

      if (previousDecisionId) {
        db.prepare("UPDATE decisions SET status = 'superseded' WHERE id = ?").run(
          previousDecisionId,
        );
      }

      const id = `dec-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO decisions (
          id, project_id, task_id, agent_id, title, decision_text, technical_rationale,
          previous_decision_id, change_reason, status, created_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 'active', ?)
      `).run(
        id,
        projectId,
        taskId || null,
        title.trim(),
        decisionText.trim(),
        (technicalRationale || '').trim() || 'قرار هندسي موثق',
        previousDecisionId || null,
        changeReason || null,
        now,
      );

      logActivity(req.user!, 'CREATE_DECISION', 'decision', id, `توثيق قرار: ${title.trim()}`);
      res.status(201).json({ id, ok: true });
    },
  );

  app.get('/api/memories', requireAuth, (req, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const rows = projectId
      ? (db
          .prepare('SELECT * FROM memories WHERE project_id = ? ORDER BY created_at DESC')
          .all(projectId) as Array<Record<string, unknown>>)
      : (db.prepare('SELECT * FROM memories ORDER BY created_at DESC').all() as Array<
          Record<string, unknown>
        >);

    res.json(
      rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        taskId: r.task_id,
        agentId: r.agent_id,
        scope: r.scope,
        keyName: r.key_name,
        content: r.content,
        createdAt: r.created_at,
      })),
    );
  });

  app.post('/api/memories', requireAuth, (req: AuthenticatedRequest, res) => {
    const { projectId, scope, keyName, content } = req.body as {
      projectId?: string;
      scope?: 'project' | 'task' | 'agent';
      keyName?: string;
      content?: string;
    };
    if (!projectId || !keyName || !content) {
      res.status(400).json({ error: 'يرجى إدخال عنوان ومحتوى الذاكرة.' });
      return;
    }
    const id = `mem-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO memories (id, project_id, task_id, agent_id, scope, key_name, content, created_at)
      VALUES (?, ?, NULL, NULL, ?, ?, ?, ?)
    `).run(id, projectId, scope ?? 'project', keyName.trim(), content.trim(), now);
    logActivity(req.user!, 'ADD_MEMORY', 'memory', id, `حفظ معلومة في السياق: ${keyName.trim()}`);
    res.status(201).json({ id, ok: true });
  });

  app.get('/api/chat', requireAuth, (req, res) => {
    const projectId = String(req.query.projectId || '');
    const agentId = String(req.query.agentId || '');
    const rows = db
      .prepare(
        'SELECT * FROM chat_messages WHERE project_id = ? AND agent_id = ? ORDER BY created_at ASC',
      )
      .all(projectId, agentId) as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        agentId: r.agent_id,
        role: r.role,
        content: r.content,
        modelUsed: r.model_used,
        tokensUsed: r.tokens_used,
        createdAt: r.created_at,
      })),
    );
  });

  app.post('/api/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { projectId, agentId, message } = req.body as {
      projectId?: string;
      agentId?: string;
      message?: string;
    };
    if (!projectId || !agentId || !message?.trim()) {
      res.status(400).json({ error: 'يرجى اختيار المشروع والمساعد وكتابة الرسالة.' });
      return;
    }

    const agent = listAgents().find((a) => a.id === agentId);
    if (!agent) {
      res.status(404).json({ error: 'المساعد غير موجود.' });
      return;
    }

    const nowUser = new Date().toISOString();
    db.prepare(`
      INSERT INTO chat_messages (id, project_id, agent_id, role, content, model_used, tokens_used, created_at)
      VALUES (?, ?, ?, 'user', ?, NULL, 0, ?)
    `).run(`msg-${crypto.randomUUID()}`, projectId, agentId, message.trim(), nowUser);

    const history = db
      .prepare(
        'SELECT role, content FROM chat_messages WHERE project_id = ? AND agent_id = ? ORDER BY created_at DESC LIMIT 8',
      )
      .all(projectId, agentId) as Array<{ role: 'user' | 'assistant'; content: string }>;

    const projectContext = buildProtectedProjectContext(projectId, null, agentId);
    const systemPrompt = `${agent.systemPrompt}\n\nسياق المشروع الحالي المحمي:\n${projectContext}`;

    try {
      const response = await invokeWithProviderFailover({
        providerId: agent.providerId,
        modelName: agent.modelName,
        systemPrompt,
        messages: [...history].reverse(),
        projectId,
        agentId,
      });

      const nowBot = new Date().toISOString();
      const botMsg = {
        id: `msg-${crypto.randomUUID()}`,
        projectId,
        agentId,
        role: 'assistant' as const,
        content: response.text,
        modelUsed: response.modelUsed,
        tokensUsed: response.totalTokens,
        createdAt: nowBot,
      };

      db.prepare(`
        INSERT INTO chat_messages (id, project_id, agent_id, role, content, model_used, tokens_used, created_at)
        VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)
      `).run(
        botMsg.id,
        projectId,
        agentId,
        botMsg.content,
        botMsg.modelUsed,
        botMsg.tokensUsed,
        botMsg.createdAt,
      );

      res.json(botMsg);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'تعذر الاتصال بنموذج الذكاء الاصطناعي.',
      });
    }
  });

  // ------------------------------------------------------------------
  // 7. Monitoring, Metrics, Settings & Installer Package (12 - 18)
  // ------------------------------------------------------------------
  app.get('/api/monitoring/logs', requireAuth, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM execution_logs ORDER BY started_at DESC LIMIT 100')
      .all() as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        taskId: r.task_id,
        agentId: r.agent_id,
        providerId: r.provider_id,
        modelName: r.model_name,
        operation: r.operation,
        status: r.status,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        durationMs: r.duration_ms,
        errorMessage: r.error_message,
        details: r.details,
      })),
    );
  });

  app.get('/api/monitoring/metrics', requireAuth, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM usage_metrics ORDER BY created_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        taskId: r.task_id,
        agentId: r.agent_id,
        providerId: r.provider_id,
        modelName: r.model_name,
        promptTokens: r.prompt_tokens,
        completionTokens: r.completion_tokens,
        totalTokens: r.total_tokens,
        costUsd: r.cost_usd,
        isFreeTier: Boolean(r.is_free_tier),
        latencyMs: r.latency_ms,
        success: Boolean(r.success),
        createdAt: r.created_at,
      })),
    );
  });

  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json(getPlatformSettings());
  });

  app.patch('/api/settings', requireAuth, requireRole(['admin']), (req: AuthenticatedRequest, res) => {
    const current = getPlatformSettings();
    const body = req.body as Partial<typeof current>;
    let nextFeed = current.updateFeedUrl;
    if (typeof body.updateFeedUrl === 'string') {
      try {
        nextFeed = validateUpdateFeedInput(body.updateFeedUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'رابط التحديث غير صالح.' });
        return;
      }
    }

    db.prepare(`
      UPDATE platform_settings
      SET app_name = ?, default_language = ?, require_human_approval = ?,
          auto_checkpoint_before_edit = ?, max_context_files = ?, max_context_chars_per_file = ?,
          update_feed_url = ?, auto_check_updates = ?
      WHERE id = 1
    `).run(
      body.appName?.trim() || current.appName,
      body.defaultLanguage === 'en' ? 'en' : 'ar',
      typeof body.requireHumanApproval === 'boolean'
        ? body.requireHumanApproval
          ? 1
          : 0
        : current.requireHumanApproval
          ? 1
          : 0,
      typeof body.autoCheckpointBeforeEdit === 'boolean'
        ? body.autoCheckpointBeforeEdit
          ? 1
          : 0
        : current.autoCheckpointBeforeEdit
          ? 1
          : 0,
      Number(body.maxContextFiles) || current.maxContextFiles,
      Number(body.maxContextCharsPerFile) || current.maxContextCharsPerFile,
      nextFeed,
      typeof body.autoCheckUpdates === 'boolean'
        ? body.autoCheckUpdates
          ? 1
          : 0
        : current.autoCheckUpdates
          ? 1
          : 0,
    );
    logActivity(req.user!, 'UPDATE_SETTINGS', 'settings', '1', 'تحديث الإعدادات العامة للمنصة');
    res.json(getPlatformSettings());
  });

  app.post('/api/updates/check', requireAuth, async (req, res) => {
    const { feedUrl } = (req.body || {}) as { feedUrl?: string };
    const result = await checkForRemoteUpdates(feedUrl);
    res.json(result);
  });

  app.post(
    '/api/database/backup',
    requireAuth,
    requireRole(['admin']),
    (req: AuthenticatedRequest, res) => {
      const backup = createDatabaseBackup();
      logActivity(req.user!, 'BACKUP_DATABASE', 'database', null, `نسخ احتياطي: ${backup.fileName}`);
      res.json({ ok: true, fileName: backup.fileName });
    },
  );

  app.get('/api/database/integrity', requireAuth, requireRole(['admin']), (_req, res) => {
    res.json(checkDatabaseIntegrity());
  });

  app.get('/api/package/download', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const buffer = await buildInstallableZipBuffer();
      logActivity(
        req.user!,
        'DOWNLOAD_PACKAGE',
        'package',
        null,
        'تنزيل حزمة التثبيت المضغوطة لسطح المكتب (ZIP)',
      );
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="AITeam-Desktop-Package.zip"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذر إنشاء الحزمة المضغوطة.',
      });
    }
  });

  // ------------------------------------------------------------------
  // Vite / Static Frontend Serving
  // ------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const baseAppDir = process.env.AITEAM_APP_DIR || process.cwd();
    const distPath = path.resolve(baseAppDir, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AITeam server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AITeam server:', err);
  process.exit(1);
});
