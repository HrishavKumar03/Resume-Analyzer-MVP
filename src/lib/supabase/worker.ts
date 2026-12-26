import os from "node:os";
import { extractEvidenceForResume } from "../ai";
import { APP_CONFIG, resolveActiveAIProvider } from "../config";
import { DocumentParseError, parseResumeBuffer } from "../parser";
import type {
  CriterionPriority,
  JobCriterion,
  ProcessingTask,
  ResumePage,
  ResumeRecord,
} from "../types";
import { createSupabaseServiceClient } from "./clients";
import { readSupabasePrivateObjectAsWorker } from "./storage";

function estimateCostUsd(
  ocrPages: number,
  inputTokens: number,
  outputTokens: number,
  includeStorage: boolean
): number {
  const r = APP_CONFIG.costRates;
  return Number(
    (
      ocrPages * r.ocrPerPageUsd +
      (inputTokens / 1000) * r.inputPer1kTokensUsd +
      (outputTokens / 1000) * r.outputPer1kTokensUsd +
      (includeStorage ? r.storagePerFileUsd : 0)
    ).toFixed(6)
  );
}

async function claimNextSupabaseTask(
  workerId: string
): Promise<ProcessingTask | null> {
  const sb = createSupabaseServiceClient();
  const { data, error } = await sb.rpc("claim_next_resume_task", {
    p_worker_id: workerId,
    p_lease_seconds: APP_CONFIG.leaseDurationSeconds,
  });

  if (error) {
    throw new Error(`claim_next_resume_task failed: ${error.message}`);
  }
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) return null;
  const t = rows[0] as Record<string, unknown>;
  return {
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
}

async function tryReuseSupabaseCache(
  resume: ResumeRecord,
  expectedModelPrefix: string
): Promise<boolean> {
  const sb = createSupabaseServiceClient();
  const { data: cached } = await sb
    .from("resumes")
    .select("id, page_count, needs_ocr, ocr_pages")
    .eq("workspace_id", resume.workspace_id)
    .eq("content_hash", resume.content_hash)
    .eq("rubric_version", resume.rubric_version)
    .eq("file_status", "ready")
    .is("deleted_at", null)
    .neq("id", resume.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!cached) return false;

  const [{ data: pages }, { data: evidence }] = await Promise.all([
    sb
      .from("resume_pages")
      .select("*")
      .eq("workspace_id", resume.workspace_id)
      .eq("resume_id", String(cached.id))
      .order("page_number", { ascending: true }),
    sb
      .from("evidence_items")
      .select("*")
      .eq("workspace_id", resume.workspace_id)
      .eq("resume_id", String(cached.id))
      .eq("rubric_version", resume.rubric_version),
  ]);

  if (!pages?.length || !evidence?.length) return false;
  const firstModel = String(evidence[0].model_version || "");
  if (
    expectedModelPrefix !== "deterministic" &&
    firstModel.startsWith("deterministic")
  ) {
    return false;
  }

  await sb
    .from("resume_pages")
    .delete()
    .eq("workspace_id", resume.workspace_id)
    .eq("resume_id", resume.id);

  await sb.from("resume_pages").insert(
    pages.map((p) => ({
      workspace_id: resume.workspace_id,
      resume_id: resume.id,
      page_number: p.page_number,
      section_label: p.section_label,
      extracted_text: p.extracted_text,
      ocr_used: p.ocr_used,
      ocr_confidence: p.ocr_confidence,
    }))
  );

  await sb.from("evidence_items").upsert(
    evidence.map((ev) => ({
      workspace_id: resume.workspace_id,
      resume_id: resume.id,
      job_id: resume.job_id,
      rubric_version: resume.rubric_version,
      criterion_key: ev.criterion_key,
      ai_status: ev.ai_status,
      effective_status: ev.ai_status,
      page_or_section: ev.page_or_section,
      quote: ev.quote,
      quote_verified: ev.quote_verified,
      verification_reason: ev.verification_reason,
      model_version: ev.model_version,
    })),
    { onConflict: "workspace_id,resume_id,rubric_version,criterion_key" }
  );

  await sb
    .from("resumes")
    .update({
      file_status: "ready",
      page_count: cached.page_count,
      needs_ocr: cached.needs_ocr,
      ocr_pages: cached.ocr_pages,
      cached_from_resume_id: String(cached.id),
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq("workspace_id", resume.workspace_id)
    .eq("id", resume.id);

  await sb.from("usage_logs").insert({
    workspace_id: resume.workspace_id,
    batch_id: resume.batch_id,
    resume_id: resume.id,
    rubric_version: resume.rubric_version,
    model_version: `${firstModel}:cached`,
    ocr_pages: 0,
    input_tokens: 0,
    output_tokens: 0,
    estimated_cost_usd: APP_CONFIG.costRates.storagePerFileUsd,
    cache_hit: true,
    duration_ms: 5,
  });

  return true;
}

export async function processSingleSupabaseTask(
  task: ProcessingTask
): Promise<void> {
  const startMs = Date.now();
  const sb = createSupabaseServiceClient();

  const { data: resumeRow } = await sb
    .from("resumes")
    .select("*")
    .eq("workspace_id", task.workspace_id)
    .eq("id", task.resume_id)
    .is("deleted_at", null)
    .maybeSingle();

  if (!resumeRow) {
    await sb
      .from("processing_tasks")
      .update({ task_status: "completed", updated_at: new Date().toISOString() })
      .eq("id", task.id);
    return;
  }

  const resume = resumeRow as unknown as ResumeRecord;

  try {
    const provider = resolveActiveAIProvider();
    if (await tryReuseSupabaseCache(resume, provider)) {
      await sb
        .from("processing_tasks")
        .update({
          task_status: "completed",
          lease_owner: null,
          lease_expires_at: null,
          last_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", task.id);
      return;
    }

    await sb
      .from("resumes")
      .update({ file_status: "parsing", updated_at: new Date().toISOString() })
      .eq("workspace_id", resume.workspace_id)
      .eq("id", resume.id);

    const buffer = await readSupabasePrivateObjectAsWorker(resume.storage_key);
    const parsed = await parseResumeBuffer(buffer, resume.mime_type);

    await sb
      .from("resume_pages")
      .delete()
      .eq("workspace_id", resume.workspace_id)
      .eq("resume_id", resume.id);

    const { data: insertedPages, error: pagesErr } = await sb
      .from("resume_pages")
      .insert(
        parsed.pages.map((p) => ({
          workspace_id: resume.workspace_id,
          resume_id: resume.id,
          page_number: p.pageNumber,
          section_label: p.sectionLabel,
          extracted_text: p.extractedText,
          ocr_used: p.ocrUsed,
          ocr_confidence: p.ocrConfidence,
        }))
      )
      .select("*");

    if (pagesErr) throw new Error(pagesErr.message);

    const persistedPages: ResumePage[] = (insertedPages || []).map((p) => ({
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

    await sb
      .from("resumes")
      .update({
        file_status: "extracting",
        page_count: parsed.pageCount,
        needs_ocr: parsed.needsOcr,
        ocr_pages: parsed.ocrPages,
        updated_at: new Date().toISOString(),
      })
      .eq("workspace_id", resume.workspace_id)
      .eq("id", resume.id);

    const { data: critRows } = await sb
      .from("job_criteria")
      .select("*")
      .eq("workspace_id", resume.workspace_id)
      .eq("job_id", resume.job_id)
      .eq("rubric_version", resume.rubric_version);

    if (!critRows || critRows.length === 0) {
      throw new DocumentParseError(
        `Approved rubric v${resume.rubric_version} criteria not found.`,
        true
      );
    }

    const criteria: JobCriterion[] = critRows.map((c) => ({
      id: String(c.id),
      workspace_id: String(c.workspace_id),
      job_id: String(c.job_id),
      rubric_version: Number(c.rubric_version),
      criterion_key: String(c.criterion_key),
      label: String(c.label),
      description: String(c.description),
      priority: c.priority as CriterionPriority,
      keywords: Array.isArray(c.keywords_json)
        ? c.keywords_json.map(String)
        : [],
      is_approved: Boolean(c.is_approved),
      created_at: String(c.created_at),
    }));

    const extraction = await extractEvidenceForResume({
      resumeId: resume.id,
      criteria,
      pages: persistedPages,
    });

    const durationMs = Math.max(1, Date.now() - startMs);
    const totalCost = estimateCostUsd(
      parsed.ocrPages,
      extraction.inputTokens,
      extraction.outputTokens,
      true
    );

    await sb.from("evidence_items").upsert(
      extraction.items.map((item) => ({
        workspace_id: resume.workspace_id,
        resume_id: resume.id,
        job_id: resume.job_id,
        rubric_version: resume.rubric_version,
        criterion_key: item.criterion_key,
        ai_status: item.ai_status,
        effective_status: item.effective_status,
        page_or_section: item.page_or_section,
        quote: item.quote,
        quote_verified: item.quote_verified,
        verification_reason: item.verification_reason,
        model_version: extraction.modelVersion,
      })),
      { onConflict: "workspace_id,resume_id,rubric_version,criterion_key" }
    );

    await sb.from("usage_logs").insert({
      workspace_id: resume.workspace_id,
      batch_id: resume.batch_id,
      resume_id: resume.id,
      rubric_version: resume.rubric_version,
      model_version: extraction.modelVersion,
      ocr_pages: parsed.ocrPages,
      input_tokens: extraction.inputTokens,
      output_tokens: extraction.outputTokens,
      estimated_cost_usd: totalCost,
      cache_hit: false,
      duration_ms: durationMs,
    });

    const hasUnreadableScan =
      parsed.needsOcr &&
      persistedPages.every(
        (p) =>
          p.extracted_text.trim().length < 15 ||
          p.extracted_text.startsWith("[OCR_FAILED")
      );

    await sb
      .from("resumes")
      .update({
        file_status: hasUnreadableScan ? "needs_ocr" : "ready",
        error_message: hasUnreadableScan
          ? "Scanned document produced insufficient legible text; manual review needed."
          : null,
        updated_at: new Date().toISOString(),
      })
      .eq("workspace_id", resume.workspace_id)
      .eq("id", resume.id);

    await sb
      .from("processing_tasks")
      .update({
        task_status: "completed",
        lease_owner: null,
        lease_expires_at: null,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", task.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isFatalParse = err instanceof DocumentParseError && err.fatal;
    const now = new Date();
    const shouldFail = isFatalParse || task.attempts >= task.max_attempts;

    if (shouldFail) {
      await sb
        .from("processing_tasks")
        .update({
          task_status: "failed",
          lease_owner: null,
          lease_expires_at: null,
          last_error: message,
          updated_at: now.toISOString(),
        })
        .eq("id", task.id);

      await sb
        .from("resumes")
        .update({
          file_status: "failed",
          error_message: message,
          updated_at: now.toISOString(),
        })
        .eq("workspace_id", task.workspace_id)
        .eq("id", task.resume_id);
    } else {
      const nextRunIso = new Date(
        now.getTime() + Math.min(15000, task.attempts * 2000)
      ).toISOString();

      await sb
        .from("processing_tasks")
        .update({
          task_status: "queued",
          lease_owner: null,
          lease_expires_at: null,
          next_run_at: nextRunIso,
          last_error: message,
          updated_at: now.toISOString(),
        })
        .eq("id", task.id);

      await sb
        .from("resumes")
        .update({
          file_status: "queued",
          error_message: `Retrying (${task.attempts}/${task.max_attempts}): ${message}`,
          updated_at: now.toISOString(),
        })
        .eq("workspace_id", task.workspace_id)
        .eq("id", task.resume_id);
    }
  }
}

export async function drainSupabaseQueue(options?: {
  workerId?: string;
  concurrency?: number;
  maxTasks?: number;
}): Promise<{ processed: number }> {
  const workerId =
    options?.workerId || `sb-worker-${os.hostname()}-${process.pid}`;
  const concurrency = options?.concurrency ?? APP_CONFIG.workerConcurrency;
  const maxTasks = options?.maxTasks ?? 500;
  let processed = 0;

  async function loop() {
    while (processed < maxTasks) {
      const task = await claimNextSupabaseTask(workerId);
      if (!task) break;
      processed += 1;
      await processSingleSupabaseTask(task);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => loop()));
  return { processed };
}
