import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, WORKSPACES_DIR } from './db';
import {
  isExcludedPath,
  resolveConfinedPath,
  sanitizeRelativePath,
} from '../src/shared/security';
import type { Project, ProjectFileEntry } from '../src/shared/types';

export const WORKSPACES_ROOT = WORKSPACES_DIR;

export function getProjectById(projectId: string): Project | null {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as
    | {
        id: string;
        name: string;
        description: string;
        status?: 'in_progress' | 'completed';
        workspace_path: string;
        source_type: 'created' | 'imported';
        git_enabled: number;
        excluded_patterns: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status === 'completed' ? 'completed' : 'in_progress',
    workspacePath: row.workspace_path,
    sourceType: row.source_type,
    gitEnabled: Boolean(row.git_enabled),
    excludedPatterns: JSON.parse(row.excluded_patterns) as string[],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function deleteProjectWorkspace(project: Project): void {
  const resolvedRoot = path.resolve(WORKSPACES_ROOT);
  const resolvedProj = path.resolve(project.workspacePath);
  if (resolvedProj.startsWith(resolvedRoot + path.sep) && fs.existsSync(resolvedProj)) {
    fs.rmSync(resolvedProj, { recursive: true, force: true });
  }
}

export function listWorkspaceFiles(project: Project): ProjectFileEntry[] {
  const baseDir = path.resolve(project.workspacePath);
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
    return [];
  }

  const results: ProjectFileEntry[] = [];

  function walk(currentDir: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(currentDir, entry.name);
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (isExcludedPath(rel, project.excludedPatterns)) {
        continue;
      }
      const stat = fs.statSync(full);
      if (entry.isDirectory()) {
        results.push({
          path: rel,
          name: entry.name,
          size: 0,
          isDirectory: true,
          updatedAt: stat.mtime.toISOString(),
        });
        walk(full);
      } else {
        results.push({
          path: rel,
          name: entry.name,
          size: stat.size,
          isDirectory: false,
          updatedAt: stat.mtime.toISOString(),
        });
      }
    }
  }

  walk(baseDir);
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export function readWorkspaceFile(project: Project, relativePath: string): string {
  const safeRel = sanitizeRelativePath(relativePath);
  if (!safeRel) {
    throw new Error('مسار الملف غير صالح.');
  }
  if (isExcludedPath(safeRel, project.excludedPatterns)) {
    throw new Error(`تم حظر الوصول إلى الملف (${safeRel}) وفق قواعد استبعاد الملفات الحساسة.`);
  }
  const fullPath = resolveConfinedPath(project.workspacePath, safeRel);
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw new Error('الملف غير موجود داخل مساحة عمل المشروع.');
  }
  return fs.readFileSync(fullPath, 'utf8');
}

export function writeWorkspaceFile(
  project: Project,
  relativePath: string,
  content: string,
): void {
  const safeRel = sanitizeRelativePath(relativePath);
  if (!safeRel) {
    throw new Error('مسار الملف غير صالح.');
  }
  if (isExcludedPath(safeRel, project.excludedPatterns)) {
    throw new Error(`تم حظر تعديل الملف (${safeRel}) وفق قواعد استبعاد الملفات الحساسة.`);
  }
  const fullPath = resolveConfinedPath(project.workspacePath, safeRel);
  if (!fullPath) {
    throw new Error('المسار خارج نطاق مساحة عمل المشروع.');
  }
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    project.id,
  );
}

export function deleteWorkspaceFile(project: Project, relativePath: string): void {
  const safeRel = sanitizeRelativePath(relativePath);
  if (!safeRel) {
    throw new Error('مسار الملف غير صالح.');
  }
  if (isExcludedPath(safeRel, project.excludedPatterns)) {
    throw new Error(`تم حظر حذف الملف (${safeRel}) وفق قواعد استبعاد الملفات الحساسة.`);
  }
  const fullPath = resolveConfinedPath(project.workspacePath, safeRel);
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw new Error('الملف غير موجود.');
  }
  fs.rmSync(fullPath, { recursive: true, force: true });
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    project.id,
  );
}

function tryGitCommit(project: Project, message: string): string | null {
  if (!project.gitEnabled) return null;
  try {
    const cwd = path.resolve(project.workspacePath);
    if (!fs.existsSync(path.join(cwd, '.git'))) {
      execFileSync('git', ['init'], { cwd, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'AITeam'], { cwd, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'aiteam@local'], { cwd, stdio: 'ignore' });
    }
    execFileSync('git', ['add', '-A'], { cwd, stdio: 'ignore' });
    execFileSync('git', ['commit', '--allow-empty', '-m', message], { cwd, stdio: 'ignore' });
    const hash = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd,
      encoding: 'utf8',
    }).trim();
    return hash || null;
  } catch {
    return null;
  }
}

export function createProjectSnapshot(
  project: Project,
  label: string,
  description: string,
  createdBy: string,
): { id: string; fileCount: number; gitCommitHash: string | null } {
  const files = listWorkspaceFiles(project).filter((f) => !f.isDirectory);
  const snapshotId = `snap-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const gitHash = tryGitCommit(project, label);

  db.prepare(`
    INSERT INTO project_snapshots (
      id, project_id, label, description, git_commit_hash, file_count, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(snapshotId, project.id, label, description, gitHash, files.length, createdBy, now);

  const insertFile = db.prepare(`
    INSERT INTO snapshot_files (id, snapshot_id, file_path, content) VALUES (?, ?, ?, ?)
  `);

  for (const file of files) {
    try {
      const content = readWorkspaceFile(project, file.path);
      insertFile.run(`sf-${crypto.randomUUID()}`, snapshotId, file.path, content);
    } catch {
      // Skip binary or unreadable entries gracefully
    }
  }

  return { id: snapshotId, fileCount: files.length, gitCommitHash: gitHash };
}

export function restoreProjectSnapshot(project: Project, snapshotId: string): number {
  const snap = db
    .prepare('SELECT id FROM project_snapshots WHERE id = ? AND project_id = ?')
    .get(snapshotId, project.id) as { id: string } | undefined;
  if (!snap) {
    throw new Error('نقطة الحفظ المطلوبة غير موجودة.');
  }

  const savedFiles = db
    .prepare('SELECT file_path, content FROM snapshot_files WHERE snapshot_id = ?')
    .all(snapshotId) as Array<{ file_path: string; content: string }>;

  // Clear current non-excluded files before restoring
  const currentEntries = listWorkspaceFiles(project);
  for (const entry of currentEntries) {
    if (!entry.isDirectory) {
      const fullPath = resolveConfinedPath(project.workspacePath, entry.path);
      if (fullPath && fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }
  }

  let restoredCount = 0;
  for (const f of savedFiles) {
    writeWorkspaceFile(project, f.file_path, f.content);
    restoredCount++;
  }

  tryGitCommit(project, `Restore checkpoint ${snapshotId}`);
  return restoredCount;
}
