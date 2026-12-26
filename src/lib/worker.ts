import os from "node:os";
import { extractEvidenceForResume } from "./ai";
import {
  APP_CONFIG,
  resolveActiveAIProvider,
  resolveActiveDataBackend,
} from "./config";
import { generateId, getDb } from "./db";
import { DocumentParseError, parseResumeBuffer } from "./parser";
import { getJobWithCriteria, recordAuditEvent } from "./repo";
import { readPrivateObject } from "./storage";
import { drainSupabaseQueue } from "./supabase/worker";
import type {
  ProcessingTask,
  ResumePage,
  ResumeRecord,
} from "./types";

function mapTaskRow(r: Record<string, unknown>): ProcessingTask {
  return {
    id: String(r.id),
    workspace_id: String(r.workspace_id),
    batch_id: String(r.batch_id),
    resume_id: String(r.resume_id),
    rubric_version: Number(r.rubric_version),
    task_status: r.task_status as ProcessingTask["task_status"],
    attempts: Number(r.attempts),
    max_attempts: Number(r.max_attempts),
    lease_owner: r.lease_owner ? String(r.lease_owner) : null,
    lease_expires_at: r.lease_expires_at ? String(r.lease_expires_at) : null,
    next_run_at: String(r.next_run_at),
    last_error: r.last_error ? String(r.last_error) : null,
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

/**
 * Atomically claims the next queued task or expired lease from SQLite.
 */
export function claimNextTask(
  workerId: string,
  leaseSeconds = APP_CONFIG.leaseDurationSeconds
): ProcessingTask | null {
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseUntilIso = new Date(
    now.getTime() + leaseSeconds * 1000
  ).toISOString();

  db.exec("BEGIN IMMEDIATE");
  try {
    const candidate = db
      .prepare(
        `SELECT * FROM processing_tasks
         WHERE (task_status = 'queued' AND next_run_at <= ?)
            OR (task_status = 'leased' AND lease_expires_at < ?)
         ORDER BY created_at ASC
         LIMIT 1`
      )
      .get(nowIso, nowIso) as Record<string, unknown> | undefined;

    if (!candidate) {
      db.exec("COMMIT");
      return null;
    }

    const updated = db
      .prepare(
        `UPDATE processing_tasks
         SET task_status = 'leased',
             attempts = attempts + 1,
             lease_owner = ?,
             lease_expires_at = ?,
             updated_at = ?
         WHERE id = ?
           AND (
             (task_status = 'queued' AND next_run_at <= ?)
             OR (task_status = 'leased' AND lease_expires_at < ?)
           )`
      )
      .run(
        workerId,
        leaseUntilIso,
        nowIso,
        String(candidate.id),
        nowIso,
        nowIso
      );

    if (updated.changes === 0) {
      db.exec("COMMIT");
      return null;
    }

    const claimed = db
      .prepare("SELECT * FROM processing_tasks WHERE id = ?")
      .get(String(candidate.id)) as Record<string, unknown>;
    db.exec("COMMIT");
    return mapTaskRow(claimed);
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function estimateCostUsd(
  ocrPages: number,
  inputTokens: number,
  outputTokens: number,
  includeStorage: boolean
): number {
  const r = APP_CONFIG.costRates;
  const total =
    ocrPages * r.ocrPerPageUsd +
    (inputTokens / 1000) * r.inputPer1kTokensUsd +
    (outputTokens / 1000) * r.outputPer1kTokensUsd +
    (includeStorage ? r.storagePerFileUsd : 0);
  return Number(total.toFixed(6));
}

function tryReuseWorkspaceCache(
  resume: ResumeRecord,
  expectedModelPrefix: string
): boolean {
  const db = getDb();
  const cachedResume = db
    .prepare(
      `SELECT id, page_count, needs_ocr, ocr_pages
       FROM resumes
       WHERE workspace_id = ?
         AND content_hash = ?
         AND rubric_version = ?
         AND file_status = 'ready'
         AND deleted_at IS NULL
         AND id != ?
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .get(
      resume.workspace_id,
      resume.content_hash,
      resume.rubric_version,
      resume.id
    ) as
    | {
        id: string;
        page_count: number;
        needs_ocr: number;
        ocr_pages: number;
      }
    | undefined;

  if (!cachedResume) return false;

  const cachedPages = db
    .prepare(
      "SELECT * FROM resume_pages WHERE workspace_id = ? AND resume_id = ? ORDER BY page_number ASC"
    )
    .all(resume.workspace_id, cachedResume.id) as Array<
    Record<string, unknown>
  >;
  const cachedEvidence = db
    .prepare(
      `SELECT * FROM evidence_items
       WHERE workspace_id = ? AND resume_id = ? AND rubric_version = ?`
    )
    .all(resume.workspace_id, cachedResume.id, resume.rubric_version) as Array<
    Record<string, unknown>
  >;

  if (cachedPages.length === 0 || cachedEvidence.length === 0) {
    return false;
  }

  // Verify model compatibility if live LLM was configured vs deterministic
  const firstModel = String(cachedEvidence[0].model_version || "");
  if (expectedModelPrefix !== "deterministic" && firstModel.startsWith("deterministic")) {
    return false;
  }

  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "DELETE FROM resume_pages WHERE workspace_id = ? AND resume_id = ?"
    ).run(resume.workspace_id, resume.id);

    const insertPage = db.prepare(
      `INSERT INTO resume_pages (id, workspace_id, resume_id, page_number, section_label, extracted_text, ocr_used, ocr_confidence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of cachedPages) {
      insertPage.run(
        generateId(),
        resume.workspace_id,
        resume.id,
        Number(p.page_number),
        String(p.section_label),
        String(p.extracted_text),
        Number(p.ocr_used),
        p.ocr_confidence !== null && p.ocr_confidence !== undefined
          ? Number(p.ocr_confidence)
          : null,
        now
      );
    }

    const upsertEv = db.prepare(
      `INSERT INTO evidence_items (
         id, workspace_id, resume_id, job_id, rubric_version, criterion_key,
         ai_status, effective_status, page_or_section, quote, quote_verified,
         verification_reason, reviewer_note, reviewed_by, reviewed_at, model_version,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)
       ON CONFLICT(workspace_id, resume_id, rubric_version, criterion_key)
       DO UPDATE SET
         ai_status = excluded.ai_status,
         effective_status = excluded.effective_status,
         page_or_section = excluded.page_or_section,
         quote = excluded.quote,
         quote_verified = excluded.quote_verified,
         verification_reason = excluded.verification_reason,
         model_version = excluded.model_version,
         updated_at = excluded.updated_at`
    );

    for (const ev of cachedEvidence) {
      upsertEv.run(
        generateId(),
        resume.workspace_id,
        resume.id,
        resume.job_id,
        resume.rubric_version,
        String(ev.criterion_key),
        String(ev.ai_status),
        String(ev.ai_status), // Fresh resume starts with ai_status (no human edits yet)
        ev.page_or_section ? String(ev.page_or_section) : null,
        ev.quote ? String(ev.quote) : null,
        Number(ev.quote_verified),
        ev.verification_reason ? String(ev.verification_reason) : null,
        String(ev.model_version),
        now,
        now
      );
    }

    db.prepare(
      `UPDATE resumes
       SET file_status = 'ready',
           page_count = ?,
           needs_ocr = ?,
           ocr_pages = ?,
           cached_from_resume_id = ?,
           error_message = NULL,
           updated_at = ?
       WHERE workspace_id = ? AND id = ?`
    ).run(
      cachedResume.page_count,
      cachedResume.needs_ocr,
      cachedResume.ocr_pages,
      cachedResume.id,
      now,
      resume.workspace_id,
      resume.id
    );

    db.prepare(
      `INSERT INTO usage_logs (id, workspace_id, batch_id, resume_id, rubric_version, model_version, ocr_pages, input_tokens, output_tokens, estimated_cost_usd, cache_hit, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 1, 5, ?)`
    ).run(
      generateId(),
      resume.workspace_id,
      resume.batch_id,
      resume.id,
      resume.rubric_version,
      `${firstModel}:cached`,
      APP_CONFIG.costRates.storagePerFileUsd,
      now
    );

    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export async function processSingleTask(task: ProcessingTask): Promise<void> {
  const startMs = Date.now();
  const db = getDb();

  const row = db
    .prepare(
      "SELECT * FROM resumes WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL"
    )
    .get(task.workspace_id, task.resume_id) as
    | Record<string, unknown>
    | undefined;

  if (!row) {
    db.prepare(
      "UPDATE processing_tasks SET task_status = 'completed', updated_at = ? WHERE id = ?"
    ).run(new Date().toISOString(), task.id);
    return;
  }

  const resume: ResumeRecord = {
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
    file_status: row.file_status as ResumeRecord["file_status"],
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

  try {
    const provider = resolveActiveAIProvider();

    // 1. Check workspace cache by (workspace_id, content_hash, rubric_version)
    if (tryReuseWorkspaceCache(resume, provider)) {
      db.prepare(
        `UPDATE processing_tasks
         SET task_status = 'completed', lease_owner = NULL, lease_expires_at = NULL, last_error = NULL, updated_at = ?
         WHERE id = ?`
      ).run(new Date().toISOString(), task.id);
      return;
    }

    // 2. Parse file & run OCR fallback if needed
    db.prepare(
      "UPDATE resumes SET file_status = 'parsing', updated_at = ? WHERE workspace_id = ? AND id = ?"
    ).run(new Date().toISOString(), resume.workspace_id, resume.id);

    const buffer = readPrivateObject(resume.storage_key);
    const parsed = await parseResumeBuffer(buffer, resume.mime_type);

    const parseNow = new Date().toISOString();
    const persistedPages: ResumePage[] = [];

    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        "DELETE FROM resume_pages WHERE workspace_id = ? AND resume_id = ?"
      ).run(resume.workspace_id, resume.id);

      const insertPage = db.prepare(
        `INSERT INTO resume_pages (id, workspace_id, resume_id, page_number, section_label, extracted_text, ocr_used, ocr_confidence, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const p of parsed.pages) {
        const pageId = generateId();
        insertPage.run(
          pageId,
          resume.workspace_id,
          resume.id,
          p.pageNumber,
          p.sectionLabel,
          p.extractedText,
          p.ocrUsed ? 1 : 0,
          p.ocrConfidence,
          parseNow
        );
        persistedPages.push({
          id: pageId,
          workspace_id: resume.workspace_id,
          resume_id: resume.id,
          page_number: p.pageNumber,
          section_label: p.sectionLabel,
          extracted_text: p.extractedText,
          ocr_used: p.ocrUsed,
          ocr_confidence: p.ocrConfidence,
          created_at: parseNow,
        });
      }

      db.prepare(
        `UPDATE resumes
         SET file_status = 'extracting',
             page_count = ?,
             needs_ocr = ?,
             ocr_pages = ?,
             updated_at = ?
         WHERE workspace_id = ? AND id = ?`
      ).run(
        parsed.pageCount,
        parsed.needsOcr ? 1 : 0,
        parsed.ocrPages,
        parseNow,
        resume.workspace_id,
        resume.id
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    // 3. Run AI structured extraction + strict quote verification (AI has zero DB access)
    const jobBundle = getJobWithCriteria(
      resume.workspace_id,
      resume.job_id,
      resume.rubric_version
    );
    if (!jobBundle) {
      throw new DocumentParseError(
        `Approved job rubric v${resume.rubric_version} not found.`,
        true
      );
    }

    const extraction = await extractEvidenceForResume({
      resumeId: resume.id,
      criteria: jobBundle.criteria,
      pages: persistedPages,
    });

    const doneNow = new Date().toISOString();
    const durationMs = Math.max(1, Date.now() - startMs);
    const totalCost = estimateCostUsd(
      parsed.ocrPages,
      extraction.inputTokens,
      extraction.outputTokens,
      true
    );

    db.exec("BEGIN IMMEDIATE");
    try {
      const upsertEv = db.prepare(
        `INSERT INTO evidence_items (
           id, workspace_id, resume_id, job_id, rubric_version, criterion_key,
           ai_status, effective_status, page_or_section, quote, quote_verified,
           verification_reason, reviewer_note, reviewed_by, reviewed_at, model_version,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)
         ON CONFLICT(workspace_id, resume_id, rubric_version, criterion_key)
         DO UPDATE SET
           ai_status = excluded.ai_status,
           effective_status = CASE
             WHEN evidence_items.reviewed_by IS NOT NULL THEN evidence_items.effective_status
             ELSE excluded.effective_status
           END,
           page_or_section = excluded.page_or_section,
           quote = excluded.quote,
           quote_verified = excluded.quote_verified,
           verification_reason = excluded.verification_reason,
           model_version = excluded.model_version,
           updated_at = excluded.updated_at`
      );

      for (const item of extraction.items) {
        upsertEv.run(
          generateId(),
          resume.workspace_id,
          resume.id,
          resume.job_id,
          resume.rubric_version,
          item.criterion_key,
          item.ai_status,
          item.effective_status,
          item.page_or_section,
          item.quote,
          item.quote_verified ? 1 : 0,
          item.verification_reason,
          extraction.modelVersion,
          doneNow,
          doneNow
        );
      }

      db.prepare(
        `INSERT INTO usage_logs (
           id, workspace_id, batch_id, resume_id, rubric_version, model_version,
           ocr_pages, input_tokens, output_tokens, estimated_cost_usd, cache_hit, duration_ms, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(
        generateId(),
        resume.workspace_id,
        resume.batch_id,
        resume.id,
        resume.rubric_version,
        extraction.modelVersion,
        parsed.ocrPages,
        extraction.inputTokens,
        extraction.outputTokens,
        totalCost,
        durationMs,
        doneNow
      );

      const hasUnreadableScan =
        parsed.needsOcr &&
        persistedPages.every(
          (p) => p.extracted_text.trim().length < 15 || p.extracted_text.startsWith("[OCR_FAILED")
        );

      db.prepare(
        `UPDATE resumes
         SET file_status = ?, error_message = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ?`
      ).run(
        hasUnreadableScan ? "needs_ocr" : "ready",
        hasUnreadableScan
          ? "Scanned document produced insufficient legible text for automatic extraction; manual review or higher-DPI scan needed."
          : null,
        doneNow,
        resume.workspace_id,
        resume.id
      );

      db.prepare(
        `UPDATE processing_tasks
         SET task_status = 'completed', lease_owner = NULL, lease_expires_at = NULL, last_error = NULL, updated_at = ?
         WHERE id = ?`
      ).run(doneNow, task.id);

      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isFatalParse = err instanceof DocumentParseError && err.fatal;
    const now = new Date();
    const nowIso = now.toISOString();
    const shouldFailPermanently =
      isFatalParse || task.attempts >= task.max_attempts;

    if (shouldFailPermanently) {
      db.prepare(
        `UPDATE processing_tasks
         SET task_status = 'failed', lease_owner = NULL, lease_expires_at = NULL, last_error = ?, updated_at = ?
         WHERE id = ?`
      ).run(message, nowIso, task.id);

      db.prepare(
        `UPDATE resumes
         SET file_status = 'failed', error_message = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ?`
      ).run(message, nowIso, task.workspace_id, task.resume_id);

      recordAuditEvent(
        task.workspace_id,
        "system:worker",
        "resume.processing_failed",
        "resume",
        task.resume_id,
        { attempts: task.attempts, fatal: isFatalParse }
      );
    } else {
      const backoffMs = Math.min(15000, task.attempts * 2000);
      const nextRunIso = new Date(now.getTime() + backoffMs).toISOString();

      db.prepare(
        `UPDATE processing_tasks
         SET task_status = 'queued', lease_owner = NULL, lease_expires_at = NULL,
             next_run_at = ?, last_error = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextRunIso, message, nowIso, task.id);

      db.prepare(
        `UPDATE resumes
         SET file_status = 'queued', error_message = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ?`
      ).run(`Retrying (${task.attempts}/${task.max_attempts}): ${message}`, nowIso, task.workspace_id, task.resume_id);
    }
  }
}

export async function drainQueue(options?: {
  workerId?: string;
  concurrency?: number;
  maxTasks?: number;
}): Promise<{ processed: number }> {
  if (resolveActiveDataBackend() === "supabase") {
    return drainSupabaseQueue(options);
  }

  const workerId =
    options?.workerId || `worker-${os.hostname()}-${process.pid}`;
  const concurrency = options?.concurrency ?? APP_CONFIG.workerConcurrency;
  const maxTasks = options?.maxTasks ?? 500;

  let processed = 0;

  async function workerLoop() {
    while (processed < maxTasks) {
      const task = claimNextTask(workerId);
      if (!task) break;
      processed += 1;
      await processSingleTask(task);
    }
  }

  const workers = Array.from({ length: concurrency }, () => workerLoop());
  await Promise.all(workers);
  return { processed };
}

const globalWorkerState = globalThis as unknown as {
  __resumeWorkerRunning?: Promise<void> | null;
  __resumeWorkerPending?: boolean;
};

/**
 * Triggers the in-process background worker without blocking the HTTP response.
 * Coalesces triggers so multiple uploads or retries safely drain all queued items.
 */
export function triggerBackgroundQueueWorker(): void {
  globalWorkerState.__resumeWorkerPending = true;
  if (globalWorkerState.__resumeWorkerRunning) {
    return;
  }

  globalWorkerState.__resumeWorkerRunning = (async () => {
    try {
      while (globalWorkerState.__resumeWorkerPending) {
        globalWorkerState.__resumeWorkerPending = false;
        await drainQueue();
      }
    } finally {
      globalWorkerState.__resumeWorkerRunning = null;
    }
  })();
}
