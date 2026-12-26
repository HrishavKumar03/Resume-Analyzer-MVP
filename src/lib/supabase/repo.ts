import { APP_CONFIG } from "../config";
import { RepoError } from "../repo";
import {
  escapeCsvCell,
  sanitizeAuditMetadata,
  validateCriteriaAgainstProtectedAttributes,
} from "../security";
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
} from "../types";
import { createSupabaseUserClient } from "./clients";
import { deleteSupabasePrivateObject } from "./storage";

function mapJob(row: Record<string, unknown>): Job {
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

function mapCriterion(row: Record<string, unknown>): JobCriterion {
  const rawKeywords = Array.isArray(row.keywords_json)
    ? row.keywords_json
    : [];
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    job_id: String(row.job_id),
    rubric_version: Number(row.rubric_version),
    criterion_key: String(row.criterion_key),
    label: String(row.label),
    description: String(row.description),
    priority: row.priority as CriterionPriority,
    keywords: rawKeywords.map((k) => String(k)),
    is_approved: Boolean(row.is_approved),
    created_at: String(row.created_at),
  };
}

function mapResume(row: Record<string, unknown>): ResumeRecord {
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

function mapEvidence(row: Record<string, unknown>): EvidenceItem {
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

export async function sbRecordAuditEvent(
  accessToken: string,
  workspaceId: string,
  actorUserId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  const client = createSupabaseUserClient(accessToken);
  await client.from("audit_events").insert({
    workspace_id: workspaceId,
    actor_user_id: actorUserId,
    action,
    entity_type: entityType,
    entity_id: entityId,
    metadata_json: sanitizeAuditMetadata(metadata),
  });
}

export async function sbListJobs(
  accessToken: string,
  workspaceId: string
): Promise<Job[]> {
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("jobs")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false });

  if (error) throw new RepoError(500, error.message);
  return (data || []).map((r) => mapJob(r as Record<string, unknown>));
}

export async function sbGetJobWithCriteria(
  accessToken: string,
  workspaceId: string,
  jobId?: string,
  rubricVersion?: number
): Promise<{ job: Job; criteria: JobCriterion[] } | null> {
  const client = createSupabaseUserClient(accessToken);
  let query = client
    .from("jobs")
    .select("*")
    .eq("workspace_id", workspaceId);

  query = jobId
    ? query.eq("id", jobId)
    : query.order("updated_at", { ascending: false }).limit(1);

  const { data: rows, error } = await query;
  if (error) throw new RepoError(500, error.message);
  if (!rows || rows.length === 0) return null;

  const job = mapJob(rows[0] as Record<string, unknown>);
  const version = rubricVersion ?? job.current_rubric_version;

  const { data: critRows, error: critErr } = await client
    .from("job_criteria")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("job_id", job.id)
    .eq("rubric_version", version)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  if (critErr) throw new RepoError(500, critErr.message);

  return {
    job,
    criteria: (critRows || []).map((c) =>
      mapCriterion(c as Record<string, unknown>)
    ),
  };
}

export async function sbUpsertJobAndCriteria(
  accessToken: string,
  workspaceId: string,
  actorUserId: string,
  input: {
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
): Promise<{ job: Job; criteria: JobCriterion[] }> {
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

  const client = createSupabaseUserClient(accessToken);
  const now = new Date().toISOString();
  let jobId = input.jobId || "";
  let nextVersion = 1;

  if (input.jobId) {
    const { data: existingJob, error } = await client
      .from("jobs")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("id", input.jobId)
      .maybeSingle();

    if (error) throw new RepoError(500, error.message);
    if (!existingJob) {
      throw new RepoError(404, "Job not found in this workspace.");
    }

    const currentVersion = Number(existingJob.current_rubric_version);
    const { count } = await client
      .from("batches")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("job_id", input.jobId)
      .eq("rubric_version", currentVersion);

    nextVersion = (count || 0) > 0 ? currentVersion + 1 : currentVersion;
    if (nextVersion === currentVersion) {
      await client
        .from("job_criteria")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("job_id", input.jobId)
        .eq("rubric_version", nextVersion);
    }

    const { error: updErr } = await client
      .from("jobs")
      .update({
        title: input.title.trim(),
        description: input.description.trim(),
        status: input.approve ? "approved" : "draft",
        current_rubric_version: nextVersion,
        approved_by: input.approve ? actorUserId : null,
        approved_at: input.approve ? now : null,
        updated_at: now,
      })
      .eq("workspace_id", workspaceId)
      .eq("id", input.jobId);

    if (updErr) throw new RepoError(500, updErr.message);
    jobId = input.jobId;
  } else {
    const { data: inserted, error: insErr } = await client
      .from("jobs")
      .insert({
        workspace_id: workspaceId,
        title: input.title.trim(),
        description: input.description.trim(),
        status: input.approve ? "approved" : "draft",
        current_rubric_version: 1,
        approved_by: input.approve ? actorUserId : null,
        approved_at: input.approve ? now : null,
      })
      .select("*")
      .single();

    if (insErr || !inserted) {
      throw new RepoError(500, insErr?.message || "Failed to insert job.");
    }
    jobId = String(inserted.id);
  }

  const critPayload = normalizedCriteria.map((c) => {
    const autoKeywords =
      c.keywords.length > 0
        ? c.keywords
        : c.label
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 3);
    return {
      workspace_id: workspaceId,
      job_id: jobId,
      rubric_version: nextVersion,
      criterion_key: c.criterion_key,
      label: c.label,
      description: c.description || c.label,
      priority: c.priority,
      keywords_json: autoKeywords,
      is_approved: input.approve,
    };
  });

  const { error: critInsErr } = await client
    .from("job_criteria")
    .insert(critPayload);
  if (critInsErr) throw new RepoError(500, critInsErr.message);

  await sbRecordAuditEvent(
    accessToken,
    workspaceId,
    actorUserId,
    input.approve ? "rubric.approved" : "rubric.saved_draft",
    "job",
    jobId,
    { rubric_version: nextVersion, criteria_count: critPayload.length }
  );

  const reloaded = await sbGetJobWithCriteria(
    accessToken,
    workspaceId,
    jobId,
    nextVersion
  );
  if (!reloaded) throw new RepoError(500, "Failed to reload saved rubric.");
  return reloaded;
}

export async function sbListBatches(
  accessToken: string,
  workspaceId: string
): Promise<Batch[]> {
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("batches")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });

  if (error) throw new RepoError(500, error.message);
  return (data || []).map((r) => ({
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

export async function sbGetBatch(
  accessToken: string,
  workspaceId: string,
  batchId: string
): Promise<Batch | null> {
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("batches")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", batchId)
    .maybeSingle();

  if (error) throw new RepoError(500, error.message);
  if (!data) return null;
  return {
    id: String(data.id),
    workspace_id: String(data.workspace_id),
    job_id: String(data.job_id),
    rubric_version: Number(data.rubric_version),
    name: String(data.name),
    max_files: Number(data.max_files),
    created_by: String(data.created_by),
    created_at: String(data.created_at),
  };
}

export async function sbCreateBatch(
  accessToken: string,
  workspaceId: string,
  jobId: string,
  name: string,
  actorUserId: string
): Promise<Batch> {
  const bundle = await sbGetJobWithCriteria(accessToken, workspaceId, jobId);
  if (!bundle) throw new RepoError(404, "Job not found in workspace.");
  if (
    bundle.job.status === "draft" ||
    bundle.criteria.some((c) => !c.is_approved)
  ) {
    throw new RepoError(
      400,
      "Job rubric must be approved by HR before uploading a resume batch."
    );
  }

  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("batches")
    .insert({
      workspace_id: workspaceId,
      job_id: bundle.job.id,
      rubric_version: bundle.job.current_rubric_version,
      name: name.trim() || `Batch ${new Date().toISOString().slice(0, 10)}`,
      max_files: APP_CONFIG.maxBatchFiles,
      created_by: actorUserId,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new RepoError(500, error?.message || "Failed to create batch.");
  }

  await sbRecordAuditEvent(
    accessToken,
    workspaceId,
    actorUserId,
    "batch.created",
    "batch",
    String(data.id),
    { job_id: bundle.job.id, rubric_version: bundle.job.current_rubric_version }
  );

  return {
    id: String(data.id),
    workspace_id: String(data.workspace_id),
    job_id: String(data.job_id),
    rubric_version: Number(data.rubric_version),
    name: String(data.name),
    max_files: Number(data.max_files),
    created_by: String(data.created_by),
    created_at: String(data.created_at),
  };
}

export async function sbEnqueueResumeRecord(
  accessToken: string,
  params: {
    workspaceId: string;
    batch: Batch;
    displayLabel: string;
    originalFilename: string;
    mimeType: string;
    byteSize: number;
    contentHash: string;
    storageKey: string;
    initialError?: string | null;
  }
): Promise<{ resume: ResumeRecord; duplicate: boolean }> {
  const client = createSupabaseUserClient(accessToken);
  const { workspaceId, batch } = params;

  const { data: existing } = await client
    .from("resumes")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("batch_id", batch.id)
    .eq("content_hash", params.contentHash)
    .eq("rubric_version", batch.rubric_version)
    .maybeSingle();

  if (existing) {
    return {
      resume: mapResume(existing as Record<string, unknown>),
      duplicate: true,
    };
  }

  const { count } = await client
    .from("resumes")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("batch_id", batch.id);

  if ((count || 0) >= batch.max_files) {
    throw new RepoError(
      400,
      `Batch limit reached: maximum ${batch.max_files} files per batch.`
    );
  }

  const initialStatus: FileStatus = params.initialError ? "failed" : "queued";
  const { data: inserted, error } = await client
    .from("resumes")
    .insert({
      workspace_id: workspaceId,
      batch_id: batch.id,
      job_id: batch.job_id,
      rubric_version: batch.rubric_version,
      display_label: params.displayLabel,
      original_filename: params.originalFilename,
      mime_type: params.mimeType,
      byte_size: params.byteSize,
      content_hash: params.contentHash,
      storage_key: params.storageKey,
      file_status: initialStatus,
      error_message: params.initialError || null,
    })
    .select("*")
    .single();

  if (error || !inserted) {
    throw new RepoError(500, error?.message || "Failed to enqueue resume.");
  }

  const resume = mapResume(inserted as Record<string, unknown>);
  if (!params.initialError) {
    await client.from("processing_tasks").insert({
      workspace_id: workspaceId,
      batch_id: batch.id,
      resume_id: resume.id,
      rubric_version: batch.rubric_version,
      task_status: "queued",
      max_attempts: APP_CONFIG.maxTaskAttempts,
    });
  }

  return { resume, duplicate: false };
}

export async function sbGetBatchProgress(
  accessToken: string,
  workspaceId: string,
  batchId: string
): Promise<BatchProgressSummary> {
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("resumes")
    .select("file_status, cached_from_resume_id")
    .eq("workspace_id", workspaceId)
    .eq("batch_id", batchId)
    .is("deleted_at", null);

  if (error) throw new RepoError(500, error.message);

  const summary: BatchProgressSummary = {
    total: (data || []).length,
    ready: 0,
    queued: 0,
    processing: 0,
    failed: 0,
    needs_ocr: 0,
    cached_hits: 0,
  };

  for (const r of data || []) {
    const st = String(r.file_status) as FileStatus;
    if (st === "ready") summary.ready += 1;
    else if (st === "queued") summary.queued += 1;
    else if (st === "parsing" || st === "ocr" || st === "extracting") {
      summary.processing += 1;
    } else if (st === "failed") summary.failed += 1;
    else if (st === "needs_ocr") summary.needs_ocr += 1;
    if (r.cached_from_resume_id) summary.cached_hits += 1;
  }

  return summary;
}

export async function sbGetBatchCostSummary(
  accessToken: string,
  workspaceId: string,
  batchId: string
): Promise<BatchCostSummary> {
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("usage_logs")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("batch_id", batchId);

  if (error) throw new RepoError(500, error.message);

  const rates = APP_CONFIG.costRates;
  const logs = data || [];
  let ocrPages = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheHits = 0;
  let totalCost = 0;
  let totalDuration = 0;

  for (const l of logs) {
    ocrPages += Number(l.ocr_pages || 0);
    inputTokens += Number(l.input_tokens || 0);
    outputTokens += Number(l.output_tokens || 0);
    if (l.cache_hit) cacheHits += 1;
    totalCost += Number(l.estimated_cost_usd || 0);
    totalDuration += Number(l.duration_ms || 0);
  }

  return {
    total_files: logs.length,
    ocr_pages: ocrPages,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cache_hits: cacheHits,
    ocr_cost_usd: Number((ocrPages * rates.ocrPerPageUsd).toFixed(6)),
    token_cost_usd: Number(
      (
        (inputTokens / 1000) * rates.inputPer1kTokensUsd +
        (outputTokens / 1000) * rates.outputPer1kTokensUsd
      ).toFixed(6)
    ),
    storage_cost_usd: Number(
      (logs.length * rates.storagePerFileUsd).toFixed(6)
    ),
    total_cost_usd: Number(totalCost.toFixed(6)),
    avg_duration_ms:
      logs.length > 0 ? Math.round(totalDuration / logs.length) : 0,
  };
}

export async function sbGetBatchMatrixData(
  accessToken: string,
  workspaceId: string,
  batchId: string
) {
  const batch = await sbGetBatch(accessToken, workspaceId, batchId);
  if (!batch) throw new RepoError(404, "Batch not found in workspace.");

  const jobBundle = await sbGetJobWithCriteria(
    accessToken,
    workspaceId,
    batch.job_id,
    batch.rubric_version
  );
  if (!jobBundle) throw new RepoError(404, "Job rubric not found for batch.");

  const client = createSupabaseUserClient(accessToken);

  const [resumesRes, tasksRes, progress, costSummary] = await Promise.all([
    client
      .from("resumes")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("batch_id", batchId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true }),
    client
      .from("processing_tasks")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("batch_id", batchId),
    sbGetBatchProgress(accessToken, workspaceId, batchId),
    sbGetBatchCostSummary(accessToken, workspaceId, batchId),
  ]);

  if (resumesRes.error) throw new RepoError(500, resumesRes.error.message);
  if (tasksRes.error) throw new RepoError(500, tasksRes.error.message);

  const resumes = (resumesRes.data || []).map((r) =>
    mapResume(r as Record<string, unknown>)
  );
  const resumeIds = resumes.map((r) => r.id);

  const evidenceByResume: Record<string, Record<string, EvidenceItem>> = {};
  const reviewsByResume: Record<
    string,
    ReviewRecord & { reviewer_name: string }
  > = {};

  if (resumeIds.length > 0) {
    const [evRes, revRes, profRes] = await Promise.all([
      client
        .from("evidence_items")
        .select("*")
        .eq("workspace_id", workspaceId)
        .eq("rubric_version", batch.rubric_version)
        .in("resume_id", resumeIds),
      client
        .from("reviews")
        .select("*")
        .eq("workspace_id", workspaceId)
        .eq("rubric_version", batch.rubric_version)
        .in("resume_id", resumeIds),
      client.from("profiles").select("id, full_name"),
    ]);

    const nameMap = new Map<string, string>();
    for (const p of profRes.data || []) {
      nameMap.set(String(p.id), String(p.full_name));
    }

    for (const row of evRes.data || []) {
      const item = mapEvidence(row as Record<string, unknown>);
      if (!evidenceByResume[item.resume_id]) {
        evidenceByResume[item.resume_id] = {};
      }
      evidenceByResume[item.resume_id][item.criterion_key] = item;
    }

    for (const r of revRes.data || []) {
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
        reviewer_name: nameMap.get(String(r.reviewer_id)) || "Reviewer",
      };
      reviewsByResume[rec.resume_id] = rec;
    }
  }

  const tasksByResume: Record<string, ProcessingTask> = {};
  for (const t of tasksRes.data || []) {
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
    progress,
    costSummary,
  };
}

export async function sbGetResumeDetail(
  accessToken: string,
  workspaceId: string,
  resumeId: string
) {
  const client = createSupabaseUserClient(accessToken);
  const { data: row, error } = await client
    .from("resumes")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", resumeId)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) throw new RepoError(500, error.message);
  if (!row) throw new RepoError(404, "Resume not found in workspace.");

  const resume = mapResume(row as Record<string, unknown>);
  const [pagesRes, evRes, revRes, jobBundle] = await Promise.all([
    client
      .from("resume_pages")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("resume_id", resumeId)
      .order("page_number", { ascending: true }),
    client
      .from("evidence_items")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("resume_id", resumeId)
      .eq("rubric_version", resume.rubric_version),
    client
      .from("reviews")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("resume_id", resumeId)
      .eq("rubric_version", resume.rubric_version)
      .maybeSingle(),
    sbGetJobWithCriteria(
      accessToken,
      workspaceId,
      resume.job_id,
      resume.rubric_version
    ),
  ]);

  const pages: ResumePage[] = (pagesRes.data || []).map((p) => ({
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

  return {
    resume,
    criteria: jobBundle?.criteria ?? [],
    pages,
    evidence: (evRes.data || []).map((e) =>
      mapEvidence(e as Record<string, unknown>)
    ),
    review: revRes.data
      ? ({
          id: String(revRes.data.id),
          workspace_id: String(revRes.data.workspace_id),
          resume_id: String(revRes.data.resume_id),
          job_id: String(revRes.data.job_id),
          rubric_version: Number(revRes.data.rubric_version),
          reviewer_id: String(revRes.data.reviewer_id),
          decision: revRes.data.decision as ReviewDecision,
          reason: String(revRes.data.reason),
          approved_for_export: Boolean(revRes.data.approved_for_export),
          created_at: String(revRes.data.created_at),
          updated_at: String(revRes.data.updated_at),
        } satisfies ReviewRecord)
      : null,
  };
}

export async function sbUpdateEvidenceByHuman(
  accessToken: string,
  workspaceId: string,
  resumeId: string,
  criterionKey: string,
  actorUserId: string,
  patch: { effective_status?: EvidenceStatus; reviewer_note?: string | null }
): Promise<EvidenceItem> {
  const client = createSupabaseUserClient(accessToken);
  const { data: existing, error } = await client
    .from("evidence_items")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("resume_id", resumeId)
    .eq("criterion_key", criterionKey)
    .order("rubric_version", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new RepoError(500, error.message);
  if (!existing) {
    throw new RepoError(
      404,
      "Evidence item not found for this resume and criterion in workspace."
    );
  }

  const now = new Date().toISOString();
  const nextStatus =
    patch.effective_status ?? (existing.effective_status as EvidenceStatus);
  const nextNote =
    patch.reviewer_note !== undefined
      ? patch.reviewer_note
      : existing.reviewer_note
        ? String(existing.reviewer_note)
        : null;

  const { data: updated, error: updErr } = await client
    .from("evidence_items")
    .update({
      effective_status: nextStatus,
      reviewer_note: nextNote,
      reviewed_by: actorUserId,
      reviewed_at: now,
      updated_at: now,
    })
    .eq("workspace_id", workspaceId)
    .eq("id", String(existing.id))
    .select("*")
    .single();

  if (updErr || !updated) {
    throw new RepoError(500, updErr?.message || "Failed to update evidence.");
  }

  await sbRecordAuditEvent(
    accessToken,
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

  return mapEvidence(updated as Record<string, unknown>);
}

export async function sbUpsertHumanReview(
  accessToken: string,
  workspaceId: string,
  resumeId: string,
  actorUserId: string,
  input: {
    decision: ReviewDecision;
    reason: string;
    approved_for_export?: boolean;
  }
): Promise<ReviewRecord> {
  if (!input.reason.trim()) {
    throw new RepoError(
      400,
      "A human review reason is required when recording a hiring decision."
    );
  }

  const client = createSupabaseUserClient(accessToken);
  const { data: resumeRow, error } = await client
    .from("resumes")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", resumeId)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) throw new RepoError(500, error.message);
  if (!resumeRow) throw new RepoError(404, "Resume not found in workspace.");

  const now = new Date().toISOString();
  const approvedForExport = input.approved_for_export ?? true;

  const { data: saved, error: upsErr } = await client
    .from("reviews")
    .upsert(
      {
        workspace_id: workspaceId,
        resume_id: resumeId,
        job_id: String(resumeRow.job_id),
        rubric_version: Number(resumeRow.rubric_version),
        reviewer_id: actorUserId,
        decision: input.decision,
        reason: input.reason.trim(),
        approved_for_export: approvedForExport,
        updated_at: now,
      },
      { onConflict: "workspace_id,resume_id,rubric_version" }
    )
    .select("*")
    .single();

  if (upsErr || !saved) {
    throw new RepoError(500, upsErr?.message || "Failed to save review.");
  }

  await sbRecordAuditEvent(
    accessToken,
    workspaceId,
    actorUserId,
    "review.decision_recorded",
    "review",
    String(saved.id),
    {
      resume_id: resumeId,
      decision: input.decision,
      approved_for_export: approvedForExport,
      rubric_version: Number(resumeRow.rubric_version),
    }
  );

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

export async function sbRetryFailedTasks(
  accessToken: string,
  workspaceId: string,
  batchId: string,
  actorUserId: string,
  onlyResumeId?: string
): Promise<{ retriedCount: number }> {
  const client = createSupabaseUserClient(accessToken);
  let query = client
    .from("resumes")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("batch_id", batchId)
    .is("deleted_at", null)
    .in("file_status", ["failed", "needs_ocr"]);

  if (onlyResumeId) {
    query = query.eq("id", onlyResumeId);
  }

  const { data: failedResumes, error } = await query;
  if (error) throw new RepoError(500, error.message);

  const ids = (failedResumes || []).map((r) => String(r.id));
  if (ids.length === 0) return { retriedCount: 0 };

  const now = new Date().toISOString();
  await client
    .from("processing_tasks")
    .update({
      task_status: "queued",
      attempts: 0,
      lease_owner: null,
      lease_expires_at: null,
      next_run_at: now,
      last_error: null,
      updated_at: now,
    })
    .eq("workspace_id", workspaceId)
    .in("resume_id", ids);

  await client
    .from("resumes")
    .update({
      file_status: "queued",
      error_message: null,
      updated_at: now,
    })
    .eq("workspace_id", workspaceId)
    .in("id", ids);

  await sbRecordAuditEvent(
    accessToken,
    workspaceId,
    actorUserId,
    "batch.retry_failed",
    "batch",
    batchId,
    { retried_count: ids.length, resume_id: onlyResumeId || null }
  );

  return { retriedCount: ids.length };
}

export async function sbDeleteResumeAndDerivedData(
  accessToken: string,
  workspaceId: string,
  resumeId: string,
  actorUserId: string
): Promise<{ deleted: boolean; fileDeleted: boolean }> {
  const client = createSupabaseUserClient(accessToken);
  const { data: resumeRow, error } = await client
    .from("resumes")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", resumeId)
    .maybeSingle();

  if (error) throw new RepoError(500, error.message);
  if (!resumeRow) throw new RepoError(404, "Resume not found in workspace.");

  const fileDeleted = await deleteSupabasePrivateObject(
    accessToken,
    String(resumeRow.storage_key)
  );

  const { error: delErr } = await client
    .from("resumes")
    .delete()
    .eq("workspace_id", workspaceId)
    .eq("id", resumeId);

  if (delErr) throw new RepoError(500, delErr.message);

  await sbRecordAuditEvent(
    accessToken,
    workspaceId,
    actorUserId,
    "resume.deleted",
    "resume",
    resumeId,
    {
      batch_id: resumeRow.batch_id,
      file_deleted: fileDeleted,
      content_hash_prefix: String(resumeRow.content_hash).slice(0, 12),
    }
  );

  return { deleted: true, fileDeleted };
}

export async function sbListAuditEvents(
  accessToken: string,
  workspaceId: string,
  limit = 50
): Promise<AuditEvent[]> {
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("audit_events")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw new RepoError(500, error.message);
  return (data || []).map((r) => ({
    id: String(r.id),
    workspace_id: String(r.workspace_id),
    actor_user_id: String(r.actor_user_id),
    action: String(r.action),
    entity_type: String(r.entity_type),
    entity_id: String(r.entity_id),
    metadata: (r.metadata_json || {}) as Record<string, unknown>,
    created_at: String(r.created_at),
  }));
}

export async function sbExportApprovedReviewsCsv(
  accessToken: string,
  workspaceId: string,
  batchId: string,
  actorUserId: string
): Promise<{ csv: string; rowCount: number }> {
  const data = await sbGetBatchMatrixData(accessToken, workspaceId, batchId);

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
    if (!review || !review.approved_for_export) continue;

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

  await sbRecordAuditEvent(
    accessToken,
    workspaceId,
    actorUserId,
    "batch.csv_exported",
    "batch",
    batchId,
    { approved_row_count: rows.length }
  );

  return { csv: lines.join("\r\n"), rowCount: rows.length };
}

export async function sbListUsageLogsForBatch(
  accessToken: string,
  workspaceId: string,
  batchId: string
): Promise<UsageLog[]> {
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client
    .from("usage_logs")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("batch_id", batchId)
    .order("created_at", { ascending: true });

  if (error) throw new RepoError(500, error.message);
  return (data || []).map((r) => ({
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
