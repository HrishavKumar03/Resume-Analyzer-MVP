import { APP_CONFIG } from "./config";
import { generateId, getDb } from "./db";
import {
  escapeCsvCell,
  sanitizeAuditMetadata,
  validateCriteriaAgainstProtectedAttributes,
} from "./security";
import { deletePrivateObject } from "./storage";
import type {
  AuditEvent,
  Batch,
  BatchCostSummary,
  BatchProgressSummary,
  CriterionPriority,
  EvidenceItem,
  EvidenceStatus,
  FileStatus,
  Job,
  JobCriterion,
  ProcessingTask,
  ResumePage,
  ResumeRecord,
  ReviewDecision,
  ReviewRecord,
  UsageLog,
} from "./types";

export class RepoError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function mapJobRow(row: Record<string, unknown>): Job {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    title: String(row.title),
    description: String(row.description),
    status: row.status as Job["status"],
    current_rubric_version: Number(row.current_rubric_version),
    approved_by: row.approved_by ? String(row.approved_by) : null,
    approved_at: row.approved_at ? String(row.approved_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapCriterionRow(row: Record<string, unknown>): JobCriterion {
  let keywords: string[] = [];
  try {
    keywords = JSON.parse(String(row.keywords_json || "[]")) as string[];
  } catch {
    keywords = [];
  }
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    job_id: String(row.job_id),
    rubric_version: Number(row.rubric_version),
    criterion_key: String(row.criterion_key),
    label: String(row.label),
    description: String(row.description),
    priority: row.priority as CriterionPriority,
    keywords,
    is_approved: Boolean(row.is_approved),
    created_at: String(row.created_at),
  };
}

function mapResumeRow(row: Record<string, unknown>): ResumeRecord {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    batch_id: String(row.batch_id),
    job_id: String(row.job_id),
    rubric_version: Number(row.rubric_version),
    display_label: String(row.display_label),
    original_filename: String(row.original_filename),
    mime_type: String(row.mime_type),
    byte_size: Number(row.byte_size),
    content_hash: String(row.content_hash),
    storage_key: String(row.storage_key),
    file_status: row.file_status as FileStatus,
    needs_ocr: Boolean(row.needs_ocr),
    ocr_pages: Number(row.ocr_pages),
    page_count: Number(row.page_count),
    cached_from_resume_id: row.cached_from_resume_id
      ? String(row.cached_from_resume_id)
      : null,
    error_message: row.error_message ? String(row.error_message) : null,
    deleted_at: row.deleted_at ? String(row.deleted_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapEvidenceRow(row: Record<string, unknown>): EvidenceItem {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    resume_id: String(row.resume_id),
    job_id: String(row.job_id),
    rubric_version: Number(row.rubric_version),
    criterion_key: String(row.criterion_key),
    ai_status: row.ai_status as EvidenceStatus,
    effective_status: row.effective_status as EvidenceStatus,
    page_or_section: row.page_or_section ? String(row.page_or_section) : null,
    quote: row.quote ? String(row.quote) : null,
    quote_verified: Boolean(row.quote_verified),
    verification_reason: row.verification_reason
      ? String(row.verification_reason)
      : null,
    reviewer_note: row.reviewer_note ? String(row.reviewer_note) : null,
    reviewed_by: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewed_at: row.reviewed_at ? String(row.reviewed_at) : null,
    model_version: String(row.model_version),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function recordAuditEvent(
  workspaceId: string,
  actorUserId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown> = {}
): void {
  const db = getDb();
  const safeMeta = sanitizeAuditMetadata(metadata);
  db.prepare(
    `INSERT INTO audit_events (id, workspace_id, actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateId(),
    workspaceId,
    actorUserId,
    action,
    entityType,
    entityId,
    JSON.stringify(safeMeta),
    new Date().toISOString()
  );
}

export function listJobs(workspaceId: string): Job[] {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT * FROM jobs WHERE workspace_id = ? ORDER BY updated_at DESC"
    )
    .all(workspaceId) as Array<Record<string, unknown>>;
  return rows.map(mapJobRow);
}

export function getJobWithCriteria(
  workspaceId: string,
  jobId?: string,
  rubricVersion?: number
): { job: Job; criteria: JobCriterion[] } | null {
  const db = getDb();
  const row = jobId
    ? (db
        .prepare("SELECT * FROM jobs WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, jobId) as Record<string, unknown> | undefined)
    : (db
        .prepare(
          "SELECT * FROM jobs WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 1"
        )
        .get(workspaceId) as Record<string, unknown> | undefined);

  if (!row) return null;
  const job = mapJobRow(row);
  const version = rubricVersion ?? job.current_rubric_version;
  const criteriaRows = db
    .prepare(
      `SELECT * FROM job_criteria
       WHERE workspace_id = ? AND job_id = ? AND rubric_version = ?
       ORDER BY priority ASC, created_at ASC`
    )
    .all(workspaceId, job.id, version) as Array<Record<string, unknown>>;

  return {
    job,
    criteria: criteriaRows.map(mapCriterionRow),
  };
}

export interface UpsertJobInput {
  jobId?: string;
  title: string;
  description: string;
  approve: boolean;
  criteria: Array<{
    criterion_key: string;
    label: string;
    description: string;
    priority: CriterionPriority;
    keywords?: string[];
  }>;
}

export function upsertJobAndCriteria(
  workspaceId: string,
  actorUserId: string,
  input: UpsertJobInput
): { job: Job; criteria: JobCriterion[] } {
  if (!input.title.trim() || !input.description.trim()) {
    throw new RepoError(400, "Job title and job description are required.");
  }
  if (!input.criteria.length) {
    throw new RepoError(400, "At least one evaluation criterion is required.");
  }

  const normalizedCriteria = input.criteria.map((c) => {
    const cleanKey = c.criterion_key
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
    return {
      criterion_key: cleanKey || "criterion",
      label: c.label.trim(),
      description: c.description.trim(),
      priority: c.priority,
      keywords: (c.keywords || [])
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean),
    };
  });

  const keySet = new Set<string>();
  for (const c of normalizedCriteria) {
    if (!c.label) {
      throw new RepoError(400, "Every criterion must have a non-empty label.");
    }
    if (keySet.has(c.criterion_key)) {
      throw new RepoError(
        400,
        `Duplicate criterion key '${c.criterion_key}'. Keys must be unique.`
      );
    }
    keySet.add(c.criterion_key);
  }

  const safetyViolations =
    validateCriteriaAgainstProtectedAttributes(normalizedCriteria);
  if (safetyViolations.length > 0) {
    throw new RepoError(
      400,
      `Criteria rejected by privacy gate: protected or sensitive attribute detected (${safetyViolations
        .map((v) => `${v.label}: ${v.matchedTerm}`)
        .join("; ")}).`,
      { safetyViolations }
    );
  }

  const db = getDb();
  const now = new Date().toISOString();

  const jobRow = input.jobId
    ? (db
        .prepare("SELECT * FROM jobs WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, input.jobId) as Record<string, unknown> | undefined)
    : undefined;

  if (input.jobId && !jobRow) {
    throw new RepoError(404, "Job not found in this workspace.");
  }

  let jobId: string;
  let nextVersion = 1;

  if (!jobRow) {
    jobId = generateId();
    db.prepare(
      `INSERT INTO jobs (id, workspace_id, title, description, status, current_rubric_version, approved_by, approved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      jobId,
      workspaceId,
      input.title.trim(),
      input.description.trim(),
      input.approve ? "approved" : "draft",
      1,
      input.approve ? actorUserId : null,
      input.approve ? now : null,
      now,
      now
    );
  } else {
    jobId = String(jobRow.id);
    const currentVersion = Number(jobRow.current_rubric_version);
    const existingBatches = db
      .prepare(
        "SELECT COUNT(*) AS count FROM batches WHERE workspace_id = ? AND job_id = ? AND rubric_version = ?"
      )
      .get(workspaceId, jobId, currentVersion) as { count: number };

    // Immutable rubric versioning: if batches already exist on the current version,
    // increment rubric_version so historical review matrices stay pinned to their rubric.
    nextVersion =
      existingBatches.count > 0 ? currentVersion + 1 : currentVersion;

    if (nextVersion === currentVersion) {
      db.prepare(
        "DELETE FROM job_criteria WHERE workspace_id = ? AND job_id = ? AND rubric_version = ?"
      ).run(workspaceId, jobId, nextVersion);
    }

    db.prepare(
      `UPDATE jobs
       SET title = ?, description = ?, status = ?, current_rubric_version = ?,
           approved_by = ?, approved_at = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`
    ).run(
      input.title.trim(),
      input.description.trim(),
      input.approve ? "approved" : "draft",
      nextVersion,
      input.approve ? actorUserId : null,
      input.approve ? now : null,
      now,
      workspaceId,
      jobId
    );
  }

  const insertCriterion = db.prepare(
    `INSERT INTO job_criteria (id, workspace_id, job_id, rubric_version, criterion_key, label, description, priority, keywords_json, is_approved, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const c of normalizedCriteria) {
    const autoKeywords =
      c.keywords.length > 0
        ? c.keywords
        : c.label
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 3);
    insertCriterion.run(
      generateId(),
      workspaceId,
      jobId,
      nextVersion,
      c.criterion_key,
      c.label,
      c.description || c.label,
      c.priority,
      JSON.stringify(autoKeywords),
      input.approve ? 1 : 0,
      now
    );
  }

  recordAuditEvent(
    workspaceId,
    actorUserId,
    input.approve ? "rubric.approved" : "rubric.saved_draft",
    "job",
    jobId,
    { rubric_version: nextVersion, criteria_count: normalizedCriteria.length }
  );

  const result = getJobWithCriteria(workspaceId, jobId, nextVersion);
  if (!result) {
    throw new RepoError(500, "Failed to reload saved job rubric.");
  }
  return result;
}

export function listBatches(workspaceId: string): Batch[] {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT * FROM batches WHERE workspace_id = ? ORDER BY created_at DESC"
    )
    .all(workspaceId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    workspace_id: String(r.workspace_id),
    job_id: String(r.job_id),
    rubric_version: Number(r.rubric_version),
    name: String(r.name),
    max_files: Number(r.max_files),
    created_by: String(r.created_by),
    created_at: String(r.created_at),
  }));
}

export function getBatch(workspaceId: string, batchId: string): Batch | null {
  const db = getDb();
  const r = db
    .prepare("SELECT * FROM batches WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, batchId) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    workspace_id: String(r.workspace_id),
    job_id: String(r.job_id),
    rubric_version: Number(r.rubric_version),
    name: String(r.name),
    max_files: Number(r.max_files),
    created_by: String(r.created_by),
    created_at: String(r.created_at),
  };
}

export function createBatch(
  workspaceId: string,
  jobId: string,
  name: string,
  actorUserId: string
): Batch {
  const jobBundle = getJobWithCriteria(workspaceId, jobId);
  if (!jobBundle) {
    throw new RepoError(404, "Job not found in workspace.");
  }
  if (jobBundle.job.status === "draft" || jobBundle.criteria.some((c) => !c.is_approved)) {
    throw new RepoError(
      400,
      "Job rubric must be approved by HR before uploading a resume batch."
    );
  }

  const batch: Batch = {
    id: generateId(),
    workspace_id: workspaceId,
    job_id: jobBundle.job.id,
    rubric_version: jobBundle.job.current_rubric_version,
    name: name.trim() || `Batch ${new Date().toISOString().slice(0, 10)}`,
    max_files: APP_CONFIG.maxBatchFiles,
    created_by: actorUserId,
    created_at: new Date().toISOString(),
  };

  const db = getDb();
  db.prepare(
    `INSERT INTO batches (id, workspace_id, job_id, rubric_version, name, max_files, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    batch.id,
    batch.workspace_id,
    batch.job_id,
    batch.rubric_version,
    batch.name,
    batch.max_files,
    batch.created_by,
    batch.created_at
  );

  recordAuditEvent(workspaceId, actorUserId, "batch.created", "batch", batch.id, {
    job_id: batch.job_id,
    rubric_version: batch.rubric_version,
  });

  return batch;
}

export interface EnqueueResumeResult {
  resume: ResumeRecord;
  duplicate: boolean;
}

export function enqueueResumeRecord(params: {
  workspaceId: string;
  batch: Batch;
  displayLabel: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  contentHash: string;
  storageKey: string;
  initialError?: string | null;
}): EnqueueResumeResult {
  const db = getDb();
  const { workspaceId, batch } = params;

  const existing = db
    .prepare(
      `SELECT * FROM resumes
       WHERE workspace_id = ? AND batch_id = ? AND content_hash = ? AND rubric_version = ?`
    )
    .get(
      workspaceId,
      batch.id,
      params.contentHash,
      batch.rubric_version
    ) as Record<string, unknown> | undefined;

  if (existing) {
    return {
      resume: mapResumeRow(existing),
      duplicate: true,
    };
  }

  const countRow = db
    .prepare(
      "SELECT COUNT(*) AS count FROM resumes WHERE workspace_id = ? AND batch_id = ?"
    )
    .get(workspaceId, batch.id) as { count: number };

  if (countRow.count >= batch.max_files) {
    throw new RepoError(
      400,
      `Batch limit reached: maximum ${batch.max_files} files per batch.`
    );
  }

  const now = new Date().toISOString();
  const resumeId = generateId();
  const initialStatus: FileStatus = params.initialError ? "failed" : "queued";

  db.prepare(
    `INSERT INTO resumes (
       id, workspace_id, batch_id, job_id, rubric_version,
       display_label, original_filename, mime_type, byte_size, content_hash,
       storage_key, file_status, needs_ocr, ocr_pages, page_count,
       cached_from_resume_id, error_message, deleted_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, NULL, ?, NULL, ?, ?)`
  ).run(
    resumeId,
    workspaceId,
    batch.id,
    batch.job_id,
    batch.rubric_version,
    params.displayLabel,
    params.originalFilename,
    params.mimeType,
    params.byteSize,
    params.contentHash,
    params.storageKey,
    initialStatus,
    params.initialError || null,
    now,
    now
  );

  if (!params.initialError) {
    db.prepare(
      `INSERT INTO processing_tasks (
         id, workspace_id, batch_id, resume_id, rubric_version,
         task_status, attempts, max_attempts, lease_owner, lease_expires_at,
         next_run_at, last_error, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, NULL, NULL, ?, NULL, ?, ?)`
    ).run(
      generateId(),
      workspaceId,
      batch.id,
      resumeId,
      batch.rubric_version,
      APP_CONFIG.maxTaskAttempts,
      now,
      now,
      now
    );
  }

  const created = db
    .prepare("SELECT * FROM resumes WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, resumeId) as Record<string, unknown>;

  return {
    resume: mapResumeRow(created),
    duplicate: false,
  };
}

export function getBatchProgress(
  workspaceId: string,
  batchId: string
): BatchProgressSummary {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT file_status, needs_ocr, cached_from_resume_id
       FROM resumes
       WHERE workspace_id = ? AND batch_id = ? AND deleted_at IS NULL`
    )
    .all(workspaceId, batchId) as Array<{
    file_status: FileStatus;
    needs_ocr: number;
    cached_from_resume_id: string | null;
  }>;

  const summary: BatchProgressSummary = {
    total: rows.length,
    ready: 0,
    queued: 0,
    processing: 0,
    failed: 0,
    needs_ocr: 0,
    cached_hits: 0,
  };

  for (const r of rows) {
    if (r.file_status === "ready") summary.ready += 1;
    else if (r.file_status === "queued") summary.queued += 1;
    else if (
      r.file_status === "parsing" ||
      r.file_status === "ocr" ||
      r.file_status === "extracting"
    ) {
      summary.processing += 1;
    } else if (r.file_status === "failed") {
      summary.failed += 1;
    } else if (r.file_status === "needs_ocr") {
      summary.needs_ocr += 1;
    }

    if (r.cached_from_resume_id) {
      summary.cached_hits += 1;
    }
  }

  return summary;
}

export function getBatchCostSummary(
  workspaceId: string,
  batchId: string
): BatchCostSummary {
  const db = getDb();
  const logs = db
    .prepare(
      "SELECT * FROM usage_logs WHERE workspace_id = ? AND batch_id = ?"
    )
    .all(workspaceId, batchId) as Array<{
    ocr_pages: number;
    input_tokens: number;
    output_tokens: number;
    estimated_cost_usd: number;
    cache_hit: number;
    duration_ms: number;
  }>;

  const rates = APP_CONFIG.costRates;
  let ocrPages = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheHits = 0;
  let totalCost = 0;
  let totalDuration = 0;

  for (const l of logs) {
    ocrPages += l.ocr_pages;
    inputTokens += l.input_tokens;
    outputTokens += l.output_tokens;
    if (l.cache_hit) cacheHits += 1;
    totalCost += Number(l.estimated_cost_usd);
    totalDuration += l.duration_ms;
  }

  const ocrCost = ocrPages * rates.ocrPerPageUsd;
  const tokenCost =
    (inputTokens / 1000) * rates.inputPer1kTokensUsd +
    (outputTokens / 1000) * rates.outputPer1kTokensUsd;
  const storageCost = logs.length * rates.storagePerFileUsd;

  return {
    total_files: logs.length,
    ocr_pages: ocrPages,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cache_hits: cacheHits,
    ocr_cost_usd: Number(ocrCost.toFixed(6)),
    token_cost_usd: Number(tokenCost.toFixed(6)),
    storage_cost_usd: Number(storageCost.toFixed(6)),
    total_cost_usd: Number(totalCost.toFixed(6)),
    avg_duration_ms:
      logs.length > 0 ? Math.round(totalDuration / logs.length) : 0,
  };
}

export function getBatchMatrixData(workspaceId: string, batchId: string) {
  const batch = getBatch(workspaceId, batchId);
  if (!batch) {
    throw new RepoError(404, "Batch not found in workspace.");
  }

  const jobBundle = getJobWithCriteria(
    workspaceId,
    batch.job_id,
    batch.rubric_version
  );
  if (!jobBundle) {
    throw new RepoError(404, "Job rubric not found for batch.");
  }

  const db = getDb();
  const resumeRows = db
    .prepare(
      `SELECT * FROM resumes
       WHERE workspace_id = ? AND batch_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC, display_label ASC`
    )
    .all(workspaceId, batchId) as Array<Record<string, unknown>>;
  const resumes = resumeRows.map(mapResumeRow);

  const evidenceRows = db
    .prepare(
      `SELECT e.* FROM evidence_items e
       JOIN resumes r ON r.id = e.resume_id
       WHERE e.workspace_id = ? AND r.batch_id = ? AND e.rubric_version = ?`
    )
    .all(workspaceId, batchId, batch.rubric_version) as Array<
    Record<string, unknown>
  >;

  const evidenceByResume: Record<string, Record<string, EvidenceItem>> = {};
  for (const row of evidenceRows) {
    const item = mapEvidenceRow(row);
    if (!evidenceByResume[item.resume_id]) {
      evidenceByResume[item.resume_id] = {};
    }
    evidenceByResume[item.resume_id][item.criterion_key] = item;
  }

  const reviewRows = db
    .prepare(
      `SELECT rv.*, u.full_name AS reviewer_name
       FROM reviews rv
       JOIN resumes r ON r.id = rv.resume_id
       JOIN users u ON u.id = rv.reviewer_id
       WHERE rv.workspace_id = ? AND r.batch_id = ? AND rv.rubric_version = ?`
    )
    .all(workspaceId, batchId, batch.rubric_version) as Array<
    Record<string, unknown>
  >;

  const reviewsByResume: Record<
    string,
    ReviewRecord & { reviewer_name: string }
  > = {};
  for (const r of reviewRows) {
    const rec: ReviewRecord & { reviewer_name: string } = {
      id: String(r.id),
      workspace_id: String(r.workspace_id),
      resume_id: String(r.resume_id),
      job_id: String(r.job_id),
      rubric_version: Number(r.rubric_version),
      reviewer_id: String(r.reviewer_id),
      decision: r.decision as ReviewDecision,
      reason: String(r.reason),
      approved_for_export: Boolean(r.approved_for_export),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
      reviewer_name: String(r.reviewer_name),
    };
    reviewsByResume[rec.resume_id] = rec;
  }

  const taskRows = db
    .prepare(
      "SELECT * FROM processing_tasks WHERE workspace_id = ? AND batch_id = ?"
    )
    .all(workspaceId, batchId) as Array<Record<string, unknown>>;
  const tasksByResume: Record<string, ProcessingTask> = {};
  for (const t of taskRows) {
    const task: ProcessingTask = {
      id: String(t.id),
      workspace_id: String(t.workspace_id),
      batch_id: String(t.batch_id),
      resume_id: String(t.resume_id),
      rubric_version: Number(t.rubric_version),
      task_status: t.task_status as ProcessingTask["task_status"],
      attempts: Number(t.attempts),
      max_attempts: Number(t.max_attempts),
      lease_owner: t.lease_owner ? String(t.lease_owner) : null,
      lease_expires_at: t.lease_expires_at ? String(t.lease_expires_at) : null,
      next_run_at: String(t.next_run_at),
      last_error: t.last_error ? String(t.last_error) : null,
      created_at: String(t.created_at),
      updated_at: String(t.updated_at),
    };
    tasksByResume[task.resume_id] = task;
  }

  return {
    batch,
    job: jobBundle.job,
    criteria: jobBundle.criteria,
    resumes,
    evidenceByResume,
    reviewsByResume,
    tasksByResume,
    progress: getBatchProgress(workspaceId, batchId),
    costSummary: getBatchCostSummary(workspaceId, batchId),
  };
}

export function getResumeDetail(workspaceId: string, resumeId: string) {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT * FROM resumes WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL"
    )
    .get(workspaceId, resumeId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new RepoError(404, "Resume not found in workspace.");
  }

  const resume = mapResumeRow(row);
  const pageRows = db
    .prepare(
      "SELECT * FROM resume_pages WHERE workspace_id = ? AND resume_id = ? ORDER BY page_number ASC"
    )
    .all(workspaceId, resumeId) as Array<Record<string, unknown>>;

  const pages: ResumePage[] = pageRows.map((p) => ({
    id: String(p.id),
    workspace_id: String(p.workspace_id),
    resume_id: String(p.resume_id),
    page_number: Number(p.page_number),
    section_label: String(p.section_label),
    extracted_text: String(p.extracted_text),
    ocr_used: Boolean(p.ocr_used),
    ocr_confidence:
      p.ocr_confidence === null || p.ocr_confidence === undefined
        ? null
        : Number(p.ocr_confidence),
    created_at: String(p.created_at),
  }));

  const evidenceRows = db
    .prepare(
      `SELECT * FROM evidence_items
       WHERE workspace_id = ? AND resume_id = ? AND rubric_version = ?`
    )
    .all(workspaceId, resumeId, resume.rubric_version) as Array<
    Record<string, unknown>
  >;

  const reviewRow = db
    .prepare(
      `SELECT * FROM reviews
       WHERE workspace_id = ? AND resume_id = ? AND rubric_version = ?`
    )
    .get(workspaceId, resumeId, resume.rubric_version) as
    | Record<string, unknown>
    | undefined;

  const jobBundle = getJobWithCriteria(
    workspaceId,
    resume.job_id,
    resume.rubric_version
  );

  return {
    resume,
    criteria: jobBundle?.criteria ?? [],
    pages,
    evidence: evidenceRows.map(mapEvidenceRow),
    review: reviewRow
      ? ({
          id: String(reviewRow.id),
          workspace_id: String(reviewRow.workspace_id),
          resume_id: String(reviewRow.resume_id),
          job_id: String(reviewRow.job_id),
          rubric_version: Number(reviewRow.rubric_version),
          reviewer_id: String(reviewRow.reviewer_id),
          decision: reviewRow.decision as ReviewDecision,
          reason: String(reviewRow.reason),
          approved_for_export: Boolean(reviewRow.approved_for_export),
          created_at: String(reviewRow.created_at),
          updated_at: String(reviewRow.updated_at),
        } satisfies ReviewRecord)
      : null,
  };
}

export function updateEvidenceByHuman(
  workspaceId: string,
  resumeId: string,
  criterionKey: string,
  actorUserId: string,
  patch: {
    effective_status?: EvidenceStatus;
    reviewer_note?: string | null;
  }
): EvidenceItem {
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT e.* FROM evidence_items e
       JOIN resumes r ON r.id = e.resume_id
       WHERE e.workspace_id = ? AND e.resume_id = ? AND e.criterion_key = ?
         AND r.deleted_at IS NULL
       ORDER BY e.rubric_version DESC LIMIT 1`
    )
    .get(workspaceId, resumeId, criterionKey) as
    | Record<string, unknown>
    | undefined;

  if (!existing) {
    throw new RepoError(
      404,
      "Evidence item not found for this resume and criterion in workspace."
    );
  }

  const now = new Date().toISOString();
  const nextStatus = patch.effective_status ?? (existing.effective_status as EvidenceStatus);
  const nextNote =
    patch.reviewer_note !== undefined
      ? patch.reviewer_note
      : existing.reviewer_note
        ? String(existing.reviewer_note)
        : null;

  db.prepare(
    `UPDATE evidence_items
     SET effective_status = ?, reviewer_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
     WHERE workspace_id = ? AND id = ?`
  ).run(
    nextStatus,
    nextNote,
    actorUserId,
    now,
    now,
    workspaceId,
    String(existing.id)
  );

  recordAuditEvent(
    workspaceId,
    actorUserId,
    "evidence.human_updated",
    "evidence_item",
    String(existing.id),
    {
      resume_id: resumeId,
      criterion_key: criterionKey,
      ai_status: existing.ai_status,
      effective_status: nextStatus,
      has_note: Boolean(nextNote),
    }
  );

  const updated = db
    .prepare("SELECT * FROM evidence_items WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, String(existing.id)) as Record<string, unknown>;
  return mapEvidenceRow(updated);
}

export function upsertHumanReview(
  workspaceId: string,
  resumeId: string,
  actorUserId: string,
  input: {
    decision: ReviewDecision;
    reason: string;
    approved_for_export?: boolean;
  }
): ReviewRecord {
  if (!input.reason.trim()) {
    throw new RepoError(
      400,
      "A human review reason is required when recording a hiring decision."
    );
  }

  const db = getDb();
  const resumeRow = db
    .prepare(
      "SELECT * FROM resumes WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL"
    )
    .get(workspaceId, resumeId) as Record<string, unknown> | undefined;

  if (!resumeRow) {
    throw new RepoError(404, "Resume not found in workspace.");
  }
  const resume = mapResumeRow(resumeRow);
  const now = new Date().toISOString();
  const approvedForExport = input.approved_for_export ?? true;

  const existing = db
    .prepare(
      `SELECT id FROM reviews
       WHERE workspace_id = ? AND resume_id = ? AND rubric_version = ?`
    )
    .get(workspaceId, resumeId, resume.rubric_version) as
    | { id: string }
    | undefined;

  const reviewId = existing?.id ?? generateId();
  if (existing) {
    db.prepare(
      `UPDATE reviews
       SET reviewer_id = ?, decision = ?, reason = ?, approved_for_export = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`
    ).run(
      actorUserId,
      input.decision,
      input.reason.trim(),
      approvedForExport ? 1 : 0,
      now,
      workspaceId,
      reviewId
    );
  } else {
    db.prepare(
      `INSERT INTO reviews (id, workspace_id, resume_id, job_id, rubric_version, reviewer_id, decision, reason, approved_for_export, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      reviewId,
      workspaceId,
      resumeId,
      resume.job_id,
      resume.rubric_version,
      actorUserId,
      input.decision,
      input.reason.trim(),
      approvedForExport ? 1 : 0,
      now,
      now
    );
  }

  recordAuditEvent(
    workspaceId,
    actorUserId,
    "review.decision_recorded",
    "review",
    reviewId,
    {
      resume_id: resumeId,
      decision: input.decision,
      approved_for_export: approvedForExport,
      rubric_version: resume.rubric_version,
    }
  );

  const saved = db
    .prepare("SELECT * FROM reviews WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, reviewId) as Record<string, unknown>;

  return {
    id: String(saved.id),
    workspace_id: String(saved.workspace_id),
    resume_id: String(saved.resume_id),
    job_id: String(saved.job_id),
    rubric_version: Number(saved.rubric_version),
    reviewer_id: String(saved.reviewer_id),
    decision: saved.decision as ReviewDecision,
    reason: String(saved.reason),
    approved_for_export: Boolean(saved.approved_for_export),
    created_at: String(saved.created_at),
    updated_at: String(saved.updated_at),
  };
}

export function retryFailedTasks(
  workspaceId: string,
  batchId: string,
  actorUserId: string,
  onlyResumeId?: string
): { retriedCount: number } {
  const db = getDb();
  const now = new Date().toISOString();

  const failedResumes = onlyResumeId
    ? (db
        .prepare(
          `SELECT id FROM resumes
           WHERE workspace_id = ? AND batch_id = ? AND id = ? AND deleted_at IS NULL
             AND file_status IN ('failed', 'needs_ocr')`
        )
        .all(workspaceId, batchId, onlyResumeId) as Array<{ id: string }>)
    : (db
        .prepare(
          `SELECT id FROM resumes
           WHERE workspace_id = ? AND batch_id = ? AND deleted_at IS NULL
             AND file_status IN ('failed', 'needs_ocr')`
        )
        .all(workspaceId, batchId) as Array<{ id: string }>);

  let retriedCount = 0;
  for (const r of failedResumes) {
    // Only retry if task exists (i.e. valid container that failed during parse/OCR/AI)
    const task = db
      .prepare(
        "SELECT id FROM processing_tasks WHERE workspace_id = ? AND resume_id = ?"
      )
      .get(workspaceId, r.id) as { id: string } | undefined;
    if (!task) continue;

    db.prepare(
      `UPDATE processing_tasks
       SET task_status = 'queued', attempts = 0, lease_owner = NULL, lease_expires_at = NULL,
           next_run_at = ?, last_error = NULL, updated_at = ?
       WHERE workspace_id = ? AND id = ?`
    ).run(now, now, workspaceId, task.id);

    db.prepare(
      `UPDATE resumes
       SET file_status = 'queued', error_message = NULL, updated_at = ?
       WHERE workspace_id = ? AND id = ?`
    ).run(now, workspaceId, r.id);

    retriedCount += 1;
  }

  recordAuditEvent(
    workspaceId,
    actorUserId,
    "batch.retry_failed",
    "batch",
    batchId,
    { retried_count: retriedCount, resume_id: onlyResumeId || null }
  );

  return { retriedCount };
}

/**
 * Deletes original private file and all derived pages, tasks, evidence, and reviews
 * together per the Security & Privacy Gates.
 */
export function deleteResumeAndDerivedData(
  workspaceId: string,
  resumeId: string,
  actorUserId: string
): { deleted: boolean; fileDeleted: boolean } {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM resumes WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, resumeId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new RepoError(404, "Resume not found in workspace.");
  }
  const resume = mapResumeRow(row);
  const fileDeleted = deletePrivateObject(resume.storage_key);

  db.prepare("DELETE FROM resumes WHERE workspace_id = ? AND id = ?").run(
    workspaceId,
    resumeId
  );

  recordAuditEvent(
    workspaceId,
    actorUserId,
    "resume.deleted",
    "resume",
    resumeId,
    {
      batch_id: resume.batch_id,
      file_deleted: fileDeleted,
      content_hash_prefix: resume.content_hash.slice(0, 12),
    }
  );

  return { deleted: true, fileDeleted };
}

export function listAuditEvents(workspaceId: string, limit = 50): AuditEvent[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM audit_events
       WHERE workspace_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(workspaceId, limit) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(String(r.metadata_json || "{}")) as Record<
        string,
        unknown
      >;
    } catch {
      metadata = {};
    }
    return {
      id: String(r.id),
      workspace_id: String(r.workspace_id),
      actor_user_id: String(r.actor_user_id),
      action: String(r.action),
      entity_type: String(r.entity_type),
      entity_id: String(r.entity_id),
      metadata,
      created_at: String(r.created_at),
    };
  });
}

/**
 * Exports ONLY human-approved review notes & decisions for the batch (Page 2:
 * "Export only approved review notes").
 */
export function exportApprovedReviewsCsv(
  workspaceId: string,
  batchId: string,
  actorUserId: string
): { csv: string; rowCount: number } {
  const data = getBatchMatrixData(workspaceId, batchId);
  const db = getDb();

  const headers = [
    "Candidate Label",
    "File Name",
    "Decision",
    "Human Reason",
    "Reviewer",
    "Updated At",
    ...data.criteria.map((c) => `${c.label} (Effective)`),
    "Human Reviewer Notes",
  ];

  const rows: string[][] = [];

  for (const resume of data.resumes) {
    const review = data.reviewsByResume[resume.id];
    if (!review || !review.approved_for_export) {
      continue;
    }

    const evMap = data.evidenceByResume[resume.id] || {};
    const criteriaCols = data.criteria.map((c) => {
      const ev = evMap[c.criterion_key];
      if (!ev) return "Not evaluated";
      const label =
        ev.effective_status === "found"
          ? "Found"
          : ev.effective_status === "not_found"
            ? "Not found"
            : "Needs review";
      const cite = ev.page_or_section ? ` (${ev.page_or_section})` : "";
      return `${label}${cite}`;
    });

    const notes = data.criteria
      .map((c) => {
        const ev = evMap[c.criterion_key];
        if (!ev?.reviewer_note) return null;
        return `${c.label}: ${ev.reviewer_note}`;
      })
      .filter(Boolean)
      .join(" | ");

    rows.push([
      resume.display_label,
      resume.original_filename,
      review.decision,
      review.reason,
      review.reviewer_name,
      review.updated_at,
      ...criteriaCols,
      notes,
    ]);
  }

  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ];

  recordAuditEvent(
    workspaceId,
    actorUserId,
    "batch.csv_exported",
    "batch",
    batchId,
    { approved_row_count: rows.length }
  );

  // Also ensure db isn't unused if needed
  void db;
  return { csv: lines.join("\r\n"), rowCount: rows.length };
}

export function listUsageLogsForBatch(
  workspaceId: string,
  batchId: string
): UsageLog[] {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT * FROM usage_logs WHERE workspace_id = ? AND batch_id = ? ORDER BY created_at ASC"
    )
    .all(workspaceId, batchId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    workspace_id: String(r.workspace_id),
    batch_id: String(r.batch_id),
    resume_id: String(r.resume_id),
    rubric_version: Number(r.rubric_version),
    model_version: String(r.model_version),
    ocr_pages: Number(r.ocr_pages),
    input_tokens: Number(r.input_tokens),
    output_tokens: Number(r.output_tokens),
    estimated_cost_usd: Number(r.estimated_cost_usd),
    cache_hit: Boolean(r.cache_hit),
    duration_ms: Number(r.duration_ms),
    created_at: String(r.created_at),
  }));
}
