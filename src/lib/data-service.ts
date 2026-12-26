import { NextRequest } from "next/server";
import {
  getServerSession,
  requireWorkspaceAuth,
} from "./auth";
import { resolveActiveDataBackend } from "./config";
import {
  createBatch as localCreateBatch,
  deleteResumeAndDerivedData as localDeleteResumeAndDerivedData,
  enqueueResumeRecord as localEnqueueResumeRecord,
  exportApprovedReviewsCsv as localExportApprovedReviewsCsv,
  getBatch as localGetBatch,
  getBatchCostSummary as localGetBatchCostSummary,
  getBatchMatrixData as localGetBatchMatrixData,
  getBatchProgress as localGetBatchProgress,
  getJobWithCriteria as localGetJobWithCriteria,
  getResumeDetail as localGetResumeDetail,
  listAuditEvents as localListAuditEvents,
  listBatches as localListBatches,
  listJobs as localListJobs,
  listUsageLogsForBatch as localListUsageLogsForBatch,
  retryFailedTasks as localRetryFailedTasks,
  updateEvidenceByHuman as localUpdateEvidenceByHuman,
  upsertHumanReview as localUpsertHumanReview,
  upsertJobAndCriteria as localUpsertJobAndCriteria,
  type UpsertJobInput,
} from "./repo";
import {
  readPrivateObject as localReadPrivateObject,
  savePrivateObject as localSavePrivateObject,
} from "./storage";
import {
  getSupabaseServerSession,
  requireSupabaseRequestAuth,
  type SupabaseWorkspaceOption,
} from "./supabase/auth";
import {
  sbCreateBatch,
  sbDeleteResumeAndDerivedData,
  sbEnqueueResumeRecord,
  sbExportApprovedReviewsCsv,
  sbGetBatch,
  sbGetBatchCostSummary,
  sbGetBatchMatrixData,
  sbGetBatchProgress,
  sbGetJobWithCriteria,
  sbGetResumeDetail,
  sbListAuditEvents,
  sbListBatches,
  sbListJobs,
  sbListUsageLogsForBatch,
  sbRecordAuditEvent,
  sbRetryFailedTasks,
  sbUpdateEvidenceByHuman,
  sbUpsertHumanReview,
  sbUpsertJobAndCriteria,
} from "./supabase/repo";
import {
  readSupabasePrivateObjectAsUser,
  saveSupabasePrivateObject,
} from "./supabase/storage";
import type {
  EvidenceStatus,
  ReviewDecision,
  Role,
  SessionContext,
} from "./types";

export interface AppAuthContext {
  backend: "local" | "supabase";
  session: SessionContext;
  accessToken?: string;
  supabaseWorkspaces?: SupabaseWorkspaceOption[];
}

export async function requireAppAuth(
  req: NextRequest,
  options?: { requiredRole?: Role }
): Promise<AppAuthContext> {
  const backend = resolveActiveDataBackend();
  if (backend === "supabase") {
    const sbSession = await requireSupabaseRequestAuth(req, options);
    return {
      backend: "supabase",
      session: {
        user: sbSession.user,
        workspace: sbSession.workspace,
        role: sbSession.role,
      },
      accessToken: sbSession.accessToken,
      supabaseWorkspaces: sbSession.workspaces,
    };
  }

  const localSession = requireWorkspaceAuth(req, options);
  return {
    backend: "local",
    session: localSession,
  };
}

export async function getAppServerAuth(): Promise<AppAuthContext | null> {
  const backend = resolveActiveDataBackend();
  if (backend === "supabase") {
    const sbSession = await getSupabaseServerSession();
    if (!sbSession) return null;
    return {
      backend: "supabase",
      session: {
        user: sbSession.user,
        workspace: sbSession.workspace,
        role: sbSession.role,
      },
      accessToken: sbSession.accessToken,
      supabaseWorkspaces: sbSession.workspaces,
    };
  }

  const localSession = await getServerSession();
  return {
    backend: "local",
    session: localSession,
  };
}

export async function appListJobs(ctx: AppAuthContext) {
  if (ctx.backend === "supabase") {
    return sbListJobs(ctx.accessToken!, ctx.session.workspace.id);
  }
  return localListJobs(ctx.session.workspace.id);
}

export async function appGetJobWithCriteria(
  ctx: AppAuthContext,
  jobId?: string,
  rubricVersion?: number
) {
  if (ctx.backend === "supabase") {
    return sbGetJobWithCriteria(
      ctx.accessToken!,
      ctx.session.workspace.id,
      jobId,
      rubricVersion
    );
  }
  return localGetJobWithCriteria(ctx.session.workspace.id, jobId, rubricVersion);
}

export async function appUpsertJobAndCriteria(
  ctx: AppAuthContext,
  input: UpsertJobInput
) {
  if (ctx.backend === "supabase") {
    return sbUpsertJobAndCriteria(
      ctx.accessToken!,
      ctx.session.workspace.id,
      ctx.session.user.id,
      input
    );
  }
  return localUpsertJobAndCriteria(
    ctx.session.workspace.id,
    ctx.session.user.id,
    input
  );
}

export async function appListBatches(ctx: AppAuthContext) {
  if (ctx.backend === "supabase") {
    const batches = await sbListBatches(
      ctx.accessToken!,
      ctx.session.workspace.id
    );
    return Promise.all(
      batches.map(async (batch) => ({
        ...batch,
        progress: await sbGetBatchProgress(
          ctx.accessToken!,
          ctx.session.workspace.id,
          batch.id
        ),
        costSummary: await sbGetBatchCostSummary(
          ctx.accessToken!,
          ctx.session.workspace.id,
          batch.id
        ),
      }))
    );
  }
  return localListBatches(ctx.session.workspace.id).map((batch) => ({
    ...batch,
    progress: localGetBatchProgress(ctx.session.workspace.id, batch.id),
    costSummary: localGetBatchCostSummary(ctx.session.workspace.id, batch.id),
  }));
}

export async function appGetBatch(ctx: AppAuthContext, batchId: string) {
  if (ctx.backend === "supabase") {
    return sbGetBatch(ctx.accessToken!, ctx.session.workspace.id, batchId);
  }
  return localGetBatch(ctx.session.workspace.id, batchId);
}

export async function appCreateBatch(
  ctx: AppAuthContext,
  jobId: string,
  name: string
) {
  if (ctx.backend === "supabase") {
    return sbCreateBatch(
      ctx.accessToken!,
      ctx.session.workspace.id,
      jobId,
      name,
      ctx.session.user.id
    );
  }
  return localCreateBatch(
    ctx.session.workspace.id,
    jobId,
    name,
    ctx.session.user.id
  );
}

export async function appSavePrivateObject(
  ctx: AppAuthContext,
  batchId: string,
  contentHash: string,
  filename: string,
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  if (ctx.backend === "supabase") {
    return saveSupabasePrivateObject(
      ctx.accessToken!,
      ctx.session.workspace.id,
      batchId,
      contentHash,
      filename,
      buffer,
      mimeType
    );
  }
  return localSavePrivateObject(
    ctx.session.workspace.id,
    batchId,
    contentHash,
    filename,
    buffer
  );
}

export async function appReadPrivateObject(
  ctx: AppAuthContext,
  storageKey: string
): Promise<Buffer> {
  if (ctx.backend === "supabase") {
    return readSupabasePrivateObjectAsUser(ctx.accessToken!, storageKey);
  }
  return localReadPrivateObject(storageKey);
}

export async function appEnqueueResumeRecord(
  ctx: AppAuthContext,
  params: Parameters<typeof localEnqueueResumeRecord>[0]
) {
  if (ctx.backend === "supabase") {
    return sbEnqueueResumeRecord(ctx.accessToken!, params);
  }
  return localEnqueueResumeRecord(params);
}

export async function appRecordAuditEvent(
  ctx: AppAuthContext,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown> = {}
) {
  if (ctx.backend === "supabase") {
    return sbRecordAuditEvent(
      ctx.accessToken!,
      ctx.session.workspace.id,
      ctx.session.user.id,
      action,
      entityType,
      entityId,
      metadata
    );
  }
  const { recordAuditEvent } = await import("./repo");
  recordAuditEvent(
    ctx.session.workspace.id,
    ctx.session.user.id,
    action,
    entityType,
    entityId,
    metadata
  );
}

export async function appGetBatchMatrixData(
  ctx: AppAuthContext,
  batchId: string
) {
  if (ctx.backend === "supabase") {
    return sbGetBatchMatrixData(
      ctx.accessToken!,
      ctx.session.workspace.id,
      batchId
    );
  }
  return localGetBatchMatrixData(ctx.session.workspace.id, batchId);
}

export async function appListAuditEvents(ctx: AppAuthContext, limit = 50) {
  if (ctx.backend === "supabase") {
    return sbListAuditEvents(ctx.accessToken!, ctx.session.workspace.id, limit);
  }
  return localListAuditEvents(ctx.session.workspace.id, limit);
}

export async function appListUsageLogsForBatch(
  ctx: AppAuthContext,
  batchId: string
) {
  if (ctx.backend === "supabase") {
    return sbListUsageLogsForBatch(
      ctx.accessToken!,
      ctx.session.workspace.id,
      batchId
    );
  }
  return localListUsageLogsForBatch(ctx.session.workspace.id, batchId);
}

export async function appGetResumeDetail(
  ctx: AppAuthContext,
  resumeId: string
) {
  if (ctx.backend === "supabase") {
    return sbGetResumeDetail(
      ctx.accessToken!,
      ctx.session.workspace.id,
      resumeId
    );
  }
  return localGetResumeDetail(ctx.session.workspace.id, resumeId);
}

export async function appUpdateEvidenceByHuman(
  ctx: AppAuthContext,
  resumeId: string,
  criterionKey: string,
  patch: { effective_status?: EvidenceStatus; reviewer_note?: string | null }
) {
  if (ctx.backend === "supabase") {
    return sbUpdateEvidenceByHuman(
      ctx.accessToken!,
      ctx.session.workspace.id,
      resumeId,
      criterionKey,
      ctx.session.user.id,
      patch
    );
  }
  return localUpdateEvidenceByHuman(
    ctx.session.workspace.id,
    resumeId,
    criterionKey,
    ctx.session.user.id,
    patch
  );
}

export async function appUpsertHumanReview(
  ctx: AppAuthContext,
  resumeId: string,
  input: {
    decision: ReviewDecision;
    reason: string;
    approved_for_export?: boolean;
  }
) {
  if (ctx.backend === "supabase") {
    return sbUpsertHumanReview(
      ctx.accessToken!,
      ctx.session.workspace.id,
      resumeId,
      ctx.session.user.id,
      input
    );
  }
  return localUpsertHumanReview(
    ctx.session.workspace.id,
    resumeId,
    ctx.session.user.id,
    input
  );
}

export async function appRetryFailedTasks(
  ctx: AppAuthContext,
  batchId: string,
  onlyResumeId?: string
) {
  if (ctx.backend === "supabase") {
    return sbRetryFailedTasks(
      ctx.accessToken!,
      ctx.session.workspace.id,
      batchId,
      ctx.session.user.id,
      onlyResumeId
    );
  }
  return localRetryFailedTasks(
    ctx.session.workspace.id,
    batchId,
    ctx.session.user.id,
    onlyResumeId
  );
}

export async function appDeleteResumeAndDerivedData(
  ctx: AppAuthContext,
  resumeId: string
) {
  if (ctx.backend === "supabase") {
    return sbDeleteResumeAndDerivedData(
      ctx.accessToken!,
      ctx.session.workspace.id,
      resumeId,
      ctx.session.user.id
    );
  }
  return localDeleteResumeAndDerivedData(
    ctx.session.workspace.id,
    resumeId,
    ctx.session.user.id
  );
}

export async function appExportApprovedReviewsCsv(
  ctx: AppAuthContext,
  batchId: string
) {
  if (ctx.backend === "supabase") {
    return sbExportApprovedReviewsCsv(
      ctx.accessToken!,
      ctx.session.workspace.id,
      batchId,
      ctx.session.user.id
    );
  }
  return localExportApprovedReviewsCsv(
    ctx.session.workspace.id,
    batchId,
    ctx.session.user.id
  );
}
