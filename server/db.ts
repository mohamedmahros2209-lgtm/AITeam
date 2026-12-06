import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_EXCLUDED_PATTERNS } from '../src/shared/security';

export const BASE_STORAGE_DIR = path.resolve(process.env.AITEAM_DATA_DIR || process.cwd());
const DATA_DIR = path.resolve(BASE_STORAGE_DIR, 'data');
export const WORKSPACES_DIR = path.resolve(BASE_STORAGE_DIR, 'workspaces');
const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(WORKSPACES_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'aiteam.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

const VAULT_KEY = crypto
  .createHash('sha256')
  .update(process.env.AITEAM_SESSION_SECRET || 'aiteam-local-vault-key-derivation')
  .digest();

export function encryptVaultSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptVaultSecret(payload: string | null | undefined): string {
  if (!payload) return '';
  try {
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (!ivHex || !tagHex || !dataHex) return '';
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      VAULT_KEY,
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'developer', 'reviewer')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
      workspace_path TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('created', 'imported')),
      git_enabled INTEGER NOT NULL DEFAULT 1,
      excluded_patterns TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      git_commit_hash TEXT,
      file_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS snapshot_files (
      id TEXT PRIMARY KEY,
      snapshot_id TEXT NOT NULL,
      file_path TEXT NOT NULL,
      content TEXT NOT NULL,
      FOREIGN KEY (snapshot_id) REFERENCES project_snapshots(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('gemini', 'openrouter', 'ollama', 'openai', 'custom')),
      base_url TEXT NOT NULL,
      default_model TEXT NOT NULL,
      available_models TEXT NOT NULL,
      is_free INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'disconnected',
      last_error TEXT,
      last_tested_at TEXT,
      api_key_enc TEXT,
      monthly_limit_tokens INTEGER,
      used_tokens INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ai_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role_title TEXT NOT NULL,
      specialty TEXT NOT NULL CHECK (specialty IN ('analyst', 'coder', 'reviewer', 'tester', 'architect')),
      responsibilities TEXT NOT NULL,
      system_prompt TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model_name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      max_retries INTEGER NOT NULL DEFAULT 2,
      created_at TEXT NOT NULL,
      FOREIGN KEY (provider_id) REFERENCES ai_providers(id)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      parent_task_id TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
      status TEXT NOT NULL CHECK (status IN ('new', 'in_progress', 'completed', 'failed', 'paused')),
      assigned_agent_id TEXT,
      target_files TEXT NOT NULL,
      expected_output TEXT NOT NULL,
      dependency_ids TEXT NOT NULL,
      pipeline_mode TEXT NOT NULL DEFAULT 'sequential' CHECK (pipeline_mode IN ('single', 'sequential')),
      result_summary TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_handoffs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      from_agent_id TEXT,
      to_agent_id TEXT NOT NULL,
      step_order INTEGER NOT NULL,
      handoff_payload TEXT NOT NULL,
      context_snapshot TEXT NOT NULL,
      validated INTEGER NOT NULL DEFAULT 1,
      validation_notes TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pending_changes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      task_id TEXT,
      agent_id TEXT,
      file_path TEXT NOT NULL,
      change_type TEXT NOT NULL CHECK (change_type IN ('create', 'modify', 'delete')),
      old_content TEXT NOT NULL,
      new_content TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS decisions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      task_id TEXT,
      agent_id TEXT,
      title TEXT NOT NULL,
      decision_text TEXT NOT NULL,
      technical_rationale TEXT NOT NULL,
      previous_decision_id TEXT,
      change_reason TEXT,
      status TEXT NOT NULL CHECK (status IN ('active', 'superseded')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      task_id TEXT,
      agent_id TEXT,
      scope TEXT NOT NULL CHECK (scope IN ('project', 'task', 'agent')),
      key_name TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS execution_logs (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      task_id TEXT,
      agent_id TEXT,
      provider_id TEXT,
      model_name TEXT,
      operation TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('started', 'success', 'failed')),
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_ms INTEGER,
      error_message TEXT,
      details TEXT
    );

    CREATE TABLE IF NOT EXISTS usage_metrics (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      task_id TEXT,
      agent_id TEXT,
      provider_id TEXT NOT NULL,
      model_name TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL,
      completion_tokens INTEGER NOT NULL,
      total_tokens INTEGER NOT NULL,
      cost_usd REAL NOT NULL,
      is_free_tier INTEGER NOT NULL DEFAULT 1,
      latency_ms INTEGER NOT NULL,
      success INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      username TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      model_used TEXT,
      tokens_used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      app_name TEXT NOT NULL,
      app_version TEXT NOT NULL,
      default_language TEXT NOT NULL,
      require_human_approval INTEGER NOT NULL DEFAULT 1,
      auto_checkpoint_before_edit INTEGER NOT NULL DEFAULT 1,
      default_excluded_patterns TEXT NOT NULL,
      max_context_files INTEGER NOT NULL DEFAULT 12,
      max_context_chars_per_file INTEGER NOT NULL DEFAULT 4000,
      update_feed_url TEXT NOT NULL DEFAULT '',
      auto_check_updates INTEGER NOT NULL DEFAULT 1
    );
  `);

  // Safe migration for existing SQLite databases created prior to v1.0.1
  const cols = db.prepare('PRAGMA table_info(platform_settings)').all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('update_feed_url')) {
    db.exec("ALTER TABLE platform_settings ADD COLUMN update_feed_url TEXT NOT NULL DEFAULT '';");
  }
  if (!colNames.has('auto_check_updates')) {
    db.exec('ALTER TABLE platform_settings ADD COLUMN auto_check_updates INTEGER NOT NULL DEFAULT 1;');
  }

  const projCols = db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
  if (!projCols.some((c) => c.name === 'status')) {
    db.exec("ALTER TABLE projects ADD COLUMN status TEXT NOT NULL DEFAULT 'in_progress';");
  }

  const provTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_providers'")
    .get() as { sql?: string } | undefined;
  if (provTableMeta?.sql && !provTableMeta.sql.includes("'custom'")) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE ai_providers_migrated (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('gemini', 'openrouter', 'ollama', 'openai', 'custom')),
        base_url TEXT NOT NULL,
        default_model TEXT NOT NULL,
        available_models TEXT NOT NULL,
        is_free INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'disconnected',
        last_error TEXT,
        last_tested_at TEXT,
        api_key_enc TEXT,
        monthly_limit_tokens INTEGER,
        used_tokens INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO ai_providers_migrated SELECT * FROM ai_providers;
      DROP TABLE ai_providers;
      ALTER TABLE ai_providers_migrated RENAME TO ai_providers;
      PRAGMA foreign_keys = ON;
    `);
  }

  seedInitialData();
  db.prepare('UPDATE platform_settings SET app_version = ? WHERE id = 1').run('1.1.2');

  // Ensure existing installations get reliable GA Gemini models & migrate away from overloaded gemini-4-hydrogen default
  const gemRow = db
    .prepare("SELECT default_model, available_models FROM ai_providers WHERE id = 'prov-gemini'")
    .get() as { default_model: string; available_models: string } | undefined;
  if (gemRow) {
    let models: string[] = [];
    try {
      models = JSON.parse(gemRow.available_models) as string[];
    } catch {
      models = [];
    }
    const mergedModels = Array.from(
      new Set([
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-4-hydrogen',
        ...models,
      ]),
    );
    const nextDefault =
      gemRow.default_model === 'gemini-4-hydrogen' ? 'gemini-2.5-flash' : gemRow.default_model;
    db.prepare(
      "UPDATE ai_providers SET default_model = ?, available_models = ? WHERE id = 'prov-gemini'",
    ).run(nextDefault, JSON.stringify(mergedModels));
    db.prepare(
      "UPDATE ai_agents SET model_name = 'gemini-2.5-flash' WHERE provider_id = 'prov-gemini' AND model_name = 'gemini-4-hydrogen'",
    ).run();
  }
}

function seedInitialData(): void {
  const now = new Date().toISOString();

  // Settings
  const settingsRow = db.prepare('SELECT id FROM platform_settings WHERE id = 1').get();
  if (!settingsRow) {
    db.prepare(`
      INSERT INTO platform_settings (
        id, app_name, app_version, default_language,
        require_human_approval, auto_checkpoint_before_edit,
        default_excluded_patterns, max_context_files, max_context_chars_per_file,
        update_feed_url, auto_check_updates
      ) VALUES (1, ?, ?, ?, 1, 1, ?, 12, 4000, ?, 1)
    `).run(
      'AITeam',
      '1.1.2',
      'ar',
      JSON.stringify(DEFAULT_EXCLUDED_PATTERNS),
      process.env.AITEAM_UPDATE_FEED_URL || '',
    );
  }

  // Providers
  const provCount = db.prepare('SELECT COUNT(*) as c FROM ai_providers').get() as { c: number };
  if (provCount.c === 0) {
    const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
    const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY);
    const hasOpenAI = Boolean(process.env.OPENAI_API_KEY);
    const ollamaUrl = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';

    const insertProv = db.prepare(`
      INSERT INTO ai_providers (
        id, name, type, base_url, default_model, available_models,
        is_free, enabled, status, last_error, last_tested_at, api_key_enc,
        monthly_limit_tokens, used_tokens
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertProv.run(
      'prov-gemini',
      'Google Gemini',
      'gemini',
      'https://generativelanguage.googleapis.com',
      'gemini-2.5-flash',
      JSON.stringify([
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-4-hydrogen',
      ]),
      1,
      1,
      hasGemini ? 'connected' : 'disconnected',
      hasGemini ? null : 'متغير البيئة GEMINI_API_KEY غير مهيأ بعد',
      now,
      null,
      1000000,
      0,
    );

    insertProv.run(
      'prov-openrouter',
      'OpenRouter Free',
      'openrouter',
      'https://openrouter.ai/api/v1',
      'qwen/qwen-2.5-coder-32b-instruct:free',
      JSON.stringify([
        'qwen/qwen-2.5-coder-32b-instruct:free',
        'meta-llama/llama-3.3-70b-instruct:free',
        'deepseek/deepseek-r1:free',
        'google/gemma-3-27b-it:free',
      ]),
      1,
      1,
      hasOpenRouter ? 'connected' : 'disconnected',
      hasOpenRouter ? null : 'أضف مفتاح OpenRouter لتفعيل النماذج المجانية المتعددة',
      now,
      null,
      500000,
      0,
    );

    insertProv.run(
      'prov-ollama',
      'Ollama المحلي',
      'ollama',
      ollamaUrl,
      'qwen2.5-coder:7b',
      JSON.stringify(['qwen2.5-coder:7b', 'llama3.2:3b', 'deepseek-coder-v2:lite', 'mistral:7b']),
      1,
      1,
      'disconnected',
      'يعمل عند تشغيل خادم Ollama على الجهاز المحلي',
      now,
      null,
      null,
      0,
    );

    insertProv.run(
      'prov-openai',
      'OpenAI',
      'openai',
      'https://api.openai.com/v1',
      'gpt-4o-mini',
      JSON.stringify(['gpt-4o-mini', 'gpt-4o']),
      0,
      hasOpenAI ? 1 : 0,
      hasOpenAI ? 'connected' : 'disconnected',
      hasOpenAI ? null : 'مزود مدفوع اختياري — غير مفعّل افتراضياً',
      now,
      null,
      null,
      0,
    );
  }

  // AI Team Agents
  const agentCount = db.prepare('SELECT COUNT(*) as c FROM ai_agents').get() as { c: number };
  if (agentCount.c === 0) {
    const insertAgent = db.prepare(`
      INSERT INTO ai_agents (
        id, name, role_title, specialty, responsibilities,
        system_prompt, provider_id, model_name, active, max_retries, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 2, ?)
    `);

    insertAgent.run(
      'agent-analyst',
      'محلل المتطلبات',
      'Requirements & Scope Analyst',
      'analyst',
      JSON.stringify(['تحليل المتطلبات', 'تقسيم المهام الفرعية', 'تحديد معايير القبول']),
      'أنت محلل متطلبات برمجية خبير. مهمتك تحويل الطلبات إلى مواصفات واضحة، تحديد الملفات المتأثرة، واقتراح خطة تنفيذ دقيقة بدون غموض.',
      'prov-gemini',
      'gemini-2.5-flash',
      now,
    );

    insertAgent.run(
      'agent-architect',
      'مصمم قواعد البيانات والمعمارية',
      'Database & System Architect',
      'architect',
      JSON.stringify(['تصميم الجداول والعلاقات', 'تحديد المعمارية', 'تسجيل القرارات الفنية']),
      'أنت مهندس معماري ومصمم قواعد بيانات. مهمتك تصميم هياكل البيانات والعلاقات والواجهات البرمجية القابلة للتوسعة وتوثيق المبررات الفنية.',
      'prov-gemini',
      'gemini-2.5-flash',
      now,
    );

    insertAgent.run(
      'agent-coder',
      'مهندس البرمجيات',
      'Lead Software Developer',
      'coder',
      JSON.stringify(['كتابة الكود', 'تعديل الملفات البرمجية', 'تطبيق الميزات']),
      'أنت مهندس برمجيات محترف تكتب كود TypeScript نظيفاً وآمناً ومتوافقاً مع سياق المشروع ومعاييره.',
      'prov-gemini',
      'gemini-2.5-flash',
      now,
    );

    insertAgent.run(
      'agent-reviewer',
      'مراجع الكود والأمان',
      'Code & Security Reviewer',
      'reviewer',
      JSON.stringify(['مراجعة الجودة', 'فحص الأمان والصلاحيات', 'اعتماد التسليم']),
      'أنت مراجع كود وأمان برمجي. تفحص التعديلات المقترحة لاكتشاف الثغرات والأخطاء المنطقية وتحسين وضوح الكود.',
      'prov-gemini',
      'gemini-2.5-flash',
      now,
    );

    insertAgent.run(
      'agent-tester',
      'مهندس الاختبارات',
      'QA & Test Automation Engineer',
      'tester',
      JSON.stringify(['كتابة اختبارات الوحدات', 'اختبار التكامل', 'التحقق من الحالات الحدية']),
      'أنت مهندس ضمان جودة واختبارات. تصمم اختبارات دقيقة للتحقق من سلامة كل وظيفة واكتشاف الأعطال قبل الاعتماد.',
      'prov-gemini',
      'gemini-2.5-flash',
      now,
    );
  }

  // Seed Starter Project + Files + Snapshot + Tasks + Decisions + Memory
  const projCount = db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number };
  if (projCount.c === 0) {
    const projectId = 'proj-starter';
    const wsPath = path.join(WORKSPACES_DIR, projectId);
    fs.mkdirSync(path.join(wsPath, 'src'), { recursive: true });
    fs.mkdirSync(path.join(wsPath, 'tests'), { recursive: true });

    const readmeContent = `# مشروع بوابة الفوترة الذكية\n\nمشروع برمجي تجريبي داخل منصة AITeam لاختبار توزيع المهام، تسليم السياق بين المساعدين، ومراجعة التعديلات.\n`;
    const serviceContent = `export interface InvoiceItem {\n  title: string;\n  quantity: number;\n  unitPrice: number;\n}\n\nexport function calculateInvoiceTotal(items: InvoiceItem[]): number {\n  return items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);\n}\n`;
    const testContent = `import assert from 'node:assert/strict';\nimport { calculateInvoiceTotal } from '../src/invoiceService';\n\nconst total = calculateInvoiceTotal([{ title: 'خدمة استضافة', quantity: 2, unitPrice: 50 }]);\nassert.equal(total, 100);\n`;

    fs.writeFileSync(path.join(wsPath, 'README.md'), readmeContent, 'utf8');
    fs.writeFileSync(path.join(wsPath, 'src/invoiceService.ts'), serviceContent, 'utf8');
    fs.writeFileSync(path.join(wsPath, 'tests/invoiceService.test.ts'), testContent, 'utf8');

    db.prepare(`
      INSERT INTO projects (
        id, name, description, workspace_path, source_type, git_enabled, excluded_patterns, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'created', 1, ?, ?, ?)
    `).run(
      projectId,
      'بوابة الفوترة الذكية',
      'مشروع نموذجي لإدارة الفواتير والضرائب، مهيأ لاختبار فريق الوكلاء ومراجعة الفروقات.',
      wsPath,
      JSON.stringify(DEFAULT_EXCLUDED_PATTERNS),
      now,
      now,
    );

    const snapId = 'snap-initial';
    db.prepare(`
      INSERT INTO project_snapshots (
        id, project_id, label, description, git_commit_hash, file_count, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, 3, 'system', ?)
    `).run(
      snapId,
      projectId,
      'v0.1 — نقطة الحفظ التأسيسية',
      'حفظ أولي لملفات المشروع قبل بدء تعديلات فريق الذكاء الاصطناعي.',
      null,
      now,
    );

    const insertSnapFile = db.prepare(`
      INSERT INTO snapshot_files (id, snapshot_id, file_path, content) VALUES (?, ?, ?, ?)
    `);
    insertSnapFile.run('sf-1', snapId, 'README.md', readmeContent);
    insertSnapFile.run('sf-2', snapId, 'src/invoiceService.ts', serviceContent);
    insertSnapFile.run('sf-3', snapId, 'tests/invoiceService.test.ts', testContent);

    const insertTask = db.prepare(`
      INSERT INTO tasks (
        id, project_id, parent_task_id, title, description, priority, status,
        assigned_agent_id, target_files, expected_output, dependency_ids,
        pipeline_mode, result_summary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertTask.run(
      'task-1',
      projectId,
      null,
      'تحليل متطلبات حساب الضريبة والخصومات',
      'تحديد قواعد حساب ضريبة القيمة المضافة 15% والخصم التجاري في خدمة الفواتير.',
      'high',
      'completed',
      'agent-analyst',
      JSON.stringify(['README.md', 'src/invoiceService.ts']),
      'وثيقة قواعد الحساب والمحددات الحدية',
      JSON.stringify([]),
      'single',
      'تم تحديد معادلة الخصم قبل الضريبة وتوثيق الحالات الحدية للقيم السالبة.',
      now,
      now,
    );

    insertTask.run(
      'task-2',
      projectId,
      null,
      'تطوير دالة حساب الضريبة في invoiceService.ts',
      'إضافة دعم نسبة الضريبة والخصم والتحقق من صحة المدخلات داخل src/invoiceService.ts مع مراجعة الكود.',
      'high',
      'new',
      'agent-coder',
      JSON.stringify(['src/invoiceService.ts', 'tests/invoiceService.test.ts']),
      'تعديل مقترح جاهز للمراجعة البشرية + اختبارات محدثة',
      JSON.stringify(['task-1']),
      'sequential',
      null,
      now,
      now,
    );

    insertTask.run(
      'task-3',
      projectId,
      null,
      'مراجعة أمان واعتماد تغييرات الفوترة',
      'تدقيق معالجة الأخطاء والتحقق من عدم قبول كميات أو أسعار سالبة.',
      'medium',
      'new',
      'agent-reviewer',
      JSON.stringify(['src/invoiceService.ts']),
      'تقرير مراجعة واعتماد نهائي',
      JSON.stringify(['task-2']),
      'single',
      null,
      now,
      now,
    );

    db.prepare(`
      INSERT INTO decisions (
        id, project_id, task_id, agent_id, title, decision_text, technical_rationale,
        previous_decision_id, change_reason, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'active', ?)
    `).run(
      'dec-1',
      projectId,
      'task-1',
      'agent-architect',
      'تطبيق الخصم قبل احتساب الضريبة',
      'يتم طرح قيمة الخصم من المجموع الفرعي أولاً ثم تطبيق ضريبة القيمة المضافة بنسبة 15%.',
      'يتوافق مع المعايير المحاسبية المعمول بها ويمنع تضخيم الضريبة قبل الخصم التجاري.',
      now,
    );

    db.prepare(`
      INSERT INTO memories (
        id, project_id, task_id, agent_id, scope, key_name, content, created_at
      ) VALUES (?, ?, ?, ?, 'project', ?, ?, ?)
    `).run(
      'mem-1',
      projectId,
      'task-1',
      'agent-analyst',
      'قواعد العمل الأساسية',
      'العملة الافتراضية SAR، وضريبة القيمة المضافة 15%، ويجب رفض أي كمية أو سعر سالب.',
      now,
    );
  }
}

export function createDatabaseBackup(): { backupPath: string; fileName: string } {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `aiteam-backup-${stamp}.db`;
  const backupPath = path.join(BACKUPS_DIR, fileName);
  fs.copyFileSync(DB_PATH, backupPath);
  return { backupPath, fileName };
}

export function checkDatabaseIntegrity(): { ok: boolean; result: string } {
  const row = db.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
  return {
    ok: row.integrity_check === 'ok',
    result: row.integrity_check,
  };
}
