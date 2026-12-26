import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { getDbPath, getStorageRoot } from "./config";

interface DbHolder {
  dbPath: string;
  db: DatabaseSync;
}

const globalForDb = globalThis as unknown as {
  __resumeAnalyzerDb?: DbHolder;
};

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  retention_days INTEGER NOT NULL DEFAULT 30,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_members (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('recruiter', 'reviewer')),
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'reviewing', 'completed')),
  current_rubric_version INTEGER NOT NULL DEFAULT 1,
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_criteria (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  criterion_key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('must_have', 'preferred')),
  keywords_json TEXT NOT NULL DEFAULT '[]',
  is_approved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (job_id, rubric_version, criterion_key)
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  name TEXT NOT NULL,
  max_files INTEGER NOT NULL DEFAULT 50,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resumes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  display_label TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  file_status TEXT NOT NULL CHECK (file_status IN ('queued', 'parsing', 'ocr', 'extracting', 'ready', 'failed', 'needs_ocr')),
  needs_ocr INTEGER NOT NULL DEFAULT 0,
  ocr_pages INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 0,
  cached_from_resume_id TEXT,
  error_message TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, batch_id, content_hash, rubric_version)
);

CREATE TABLE IF NOT EXISTS resume_pages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  section_label TEXT NOT NULL,
  extracted_text TEXT NOT NULL,
  ocr_used INTEGER NOT NULL DEFAULT 0,
  ocr_confidence REAL,
  created_at TEXT NOT NULL,
  UNIQUE (resume_id, page_number)
);

CREATE TABLE IF NOT EXISTS processing_tasks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  task_status TEXT NOT NULL CHECK (task_status IN ('queued', 'leased', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_owner TEXT,
  lease_expires_at TEXT,
  next_run_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, resume_id, rubric_version)
);

CREATE TABLE IF NOT EXISTS evidence_items (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  criterion_key TEXT NOT NULL,
  ai_status TEXT NOT NULL CHECK (ai_status IN ('found', 'not_found', 'unclear')),
  effective_status TEXT NOT NULL CHECK (effective_status IN ('found', 'not_found', 'unclear')),
  page_or_section TEXT,
  quote TEXT,
  quote_verified INTEGER NOT NULL DEFAULT 0,
  verification_reason TEXT,
  reviewer_note TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  model_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, resume_id, rubric_version, criterion_key)
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  reviewer_id TEXT NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('shortlist', 'hold', 'needs_follow_up')),
  reason TEXT NOT NULL,
  approved_for_export INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, resume_id, rubric_version)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  model_version TEXT NOT NULL,
  ocr_pages INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resumes_workspace_batch ON resumes(workspace_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_resumes_cache ON resumes(workspace_id, content_hash, rubric_version);
CREATE INDEX IF NOT EXISTS idx_tasks_queue ON processing_tasks(task_status, next_run_at, lease_expires_at);
CREATE INDEX IF NOT EXISTS idx_evidence_resume ON evidence_items(workspace_id, resume_id, rubric_version);
CREATE INDEX IF NOT EXISTS idx_audit_workspace ON audit_events(workspace_id, created_at DESC);
`;

export const DEFAULT_SUPPORT_ENGINEER_DESCRIPTION = `Support Engineer (Staging Fictional Rubric)
We are hiring a Support Engineer to investigate customer incidents, write diagnostic SQL queries, manage escalations in Jira Service Management / Zendesk, maintain customer-facing runbooks and technical documentation, and partner with engineering teams.

Required / Preferred Criteria:
- SQL troubleshooting: Writing SQL queries to investigate production data or support tickets.
- Ticketing experience: Managing customer support queues using Jira Service Management, Zendesk, Intercom, or Freshdesk.
- Technical documentation: Authoring knowledge base articles, troubleshooting runbooks, or API documentation.
- 2 years support work: At least 2 years of verifiable technical or customer support experience.`;

export const DEFAULT_SUPPORT_ENGINEER_CRITERIA = [
  {
    criterion_key: "sql_troubleshooting",
    label: "SQL troubleshooting",
    description: "Evidence of writing SQL queries to investigate support tickets or debug data issues.",
    priority: "must_have" as const,
    keywords: [
      "sql",
      "postgresql",
      "postgres",
      "mysql",
      "sqlite",
      "select query",
      "sql queries",
      "database queries",
      "join",
      "troubleshoot",
    ],
  },
  {
    criterion_key: "ticketing_experience",
    label: "Ticketing experience",
    description: "Handling customer or technical support tickets in systems such as Jira Service Management, Zendesk, or Freshdesk.",
    priority: "must_have" as const,
    keywords: [
      "jira",
      "jira service management",
      "zendesk",
      "freshdesk",
      "intercom",
      "servicenow",
      "ticketing",
      "support tickets",
      "sla",
      "escalation",
    ],
  },
  {
    criterion_key: "technical_documentation",
    label: "Technical documentation",
    description: "Creating runbooks, troubleshooting guides, KB articles, or technical documentation.",
    priority: "preferred" as const,
    keywords: [
      "documentation",
      "knowledge base",
      "kb articles",
      "runbook",
      "runbooks",
      "sop",
      "technical guide",
      "api docs",
      "confluence",
      "playbook",
    ],
  },
  {
    criterion_key: "two_years_support_work",
    label: "2 years support work",
    description: "Verifiable 2+ years in technical, application, or customer support roles (dates must not be ambiguous).",
    priority: "must_have" as const,
    keywords: [
      "years",
      "support engineer",
      "technical support",
      "application support",
      "customer support",
      "helpdesk",
      "tier 2",
      "l2 support",
    ],
  },
];

function seedInitialData(db: DatabaseSync): void {
  const existing = db.prepare("SELECT COUNT(*) AS count FROM workspaces").get() as {
    count: number;
  };
  if (existing.count > 0) return;

  const now = new Date().toISOString();

  // Workspaces (Account A & Account B for multi-tenant isolation)
  const insertWorkspace = db.prepare(
    "INSERT INTO workspaces (id, name, slug, retention_days, created_at) VALUES (?, ?, ?, ?, ?)"
  );
  insertWorkspace.run("ws-alpha", "Northstar Consultancy (Workspace A)", "northstar-alpha", 30, now);
  insertWorkspace.run("ws-beta", "Summit Staffing (Workspace B)", "summit-beta", 30, now);

  // Demo staging users (fictional personas)
  const insertUser = db.prepare(
    "INSERT INTO users (id, email, full_name, created_at) VALUES (?, ?, ?, ?)"
  );
  insertUser.run("user-a-recruiter", "elena@northstar.demo", "Elena Vance (Recruiter A)", now);
  insertUser.run("user-a-reviewer", "marcus@northstar.demo", "Marcus Reed (Reviewer A)", now);
  insertUser.run("user-b-recruiter", "priya@summit.demo", "Priya Nair (Recruiter B)", now);

  // Workspace memberships
  const insertMember = db.prepare(
    "INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)"
  );
  insertMember.run("mem-a-1", "ws-alpha", "user-a-recruiter", "recruiter", now);
  insertMember.run("mem-a-2", "ws-alpha", "user-a-reviewer", "reviewer", now);
  insertMember.run("mem-b-1", "ws-beta", "user-b-recruiter", "recruiter", now);

  // Seed default Support Engineer job in Workspace A
  const insertJob = db.prepare(
    `INSERT INTO jobs (id, workspace_id, title, description, status, current_rubric_version, approved_by, approved_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertJob.run(
    "job-alpha-support",
    "ws-alpha",
    "Support Engineer",
    DEFAULT_SUPPORT_ENGINEER_DESCRIPTION,
    "approved",
    1,
    "user-a-recruiter",
    now,
    now,
    now
  );

  const insertCriterion = db.prepare(
    `INSERT INTO job_criteria (id, workspace_id, job_id, rubric_version, criterion_key, label, description, priority, keywords_json, is_approved, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const c of DEFAULT_SUPPORT_ENGINEER_CRITERIA) {
    insertCriterion.run(
      `crit-alpha-v1-${c.criterion_key}`,
      "ws-alpha",
      "job-alpha-support",
      1,
      c.criterion_key,
      c.label,
      c.description,
      c.priority,
      JSON.stringify(c.keywords),
      1,
      now
    );
  }

  // Seed distinct job in Workspace B to demonstrate isolation
  insertJob.run(
    "job-beta-platform",
    "ws-beta",
    "Platform Operations Analyst",
    "Platform Operations Analyst reviewing Kubernetes monitoring, incident response, and Python automation scripts.",
    "approved",
    1,
    "user-b-recruiter",
    now,
    now,
    now
  );
  insertCriterion.run(
    "crit-beta-v1-k8s",
    "ws-beta",
    "job-beta-platform",
    1,
    "kubernetes_ops",
    "Kubernetes operations",
    "Operating Kubernetes clusters, pods, and Helm deployments.",
    "must_have",
    JSON.stringify(["kubernetes", "k8s", "helm", "kubectl"]),
    1,
    now
  );
  insertCriterion.run(
    "crit-beta-v1-python",
    "ws-beta",
    "job-beta-platform",
    1,
    "python_automation",
    "Python automation",
    "Writing Python automation scripts for monitoring and runbooks.",
    "preferred",
    JSON.stringify(["python", "automation", "pytest", "script"]),
    1,
    now
  );

  // Record initial rubric approval audit events
  const insertAudit = db.prepare(
    `INSERT INTO audit_events (id, workspace_id, actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertAudit.run(
    crypto.randomUUID(),
    "ws-alpha",
    "user-a-recruiter",
    "rubric.approved",
    "job",
    "job-alpha-support",
    JSON.stringify({ rubric_version: 1, criteria_count: DEFAULT_SUPPORT_ENGINEER_CRITERIA.length }),
    now
  );
  insertAudit.run(
    crypto.randomUUID(),
    "ws-beta",
    "user-b-recruiter",
    "rubric.approved",
    "job",
    "job-beta-platform",
    JSON.stringify({ rubric_version: 1, criteria_count: 2 }),
    now
  );
}

export function getDb(): DatabaseSync {
  const dbPath = getDbPath();
  if (globalForDb.__resumeAnalyzerDb && globalForDb.__resumeAnalyzerDb.dbPath === dbPath) {
    return globalForDb.__resumeAnalyzerDb.db;
  }
  if (globalForDb.__resumeAnalyzerDb) {
    try {
      globalForDb.__resumeAnalyzerDb.db.close();
    } catch {
      // ignore close errors on path switch
    }
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(getStorageRoot(), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_SQL);
  seedInitialData(db);

  globalForDb.__resumeAnalyzerDb = { dbPath, db };
  return db;
}

export function closeDb(): void {
  if (globalForDb.__resumeAnalyzerDb) {
    try {
      globalForDb.__resumeAnalyzerDb.db.close();
    } catch {
      // ignore
    }
    globalForDb.__resumeAnalyzerDb = undefined;
  }
}

export function generateId(): string {
  return crypto.randomUUID();
}
