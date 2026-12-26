import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-utils";
import { createSignedFileToken } from "@/lib/auth";
import {
  appGetBatchMatrixData,
  appListAuditEvents,
  appListUsageLogsForBatch,
  requireAppAuth,
} from "@/lib/data-service";
import { triggerBackgroundQueueWorker } from "@/lib/worker";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ batchId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req);
    const { batchId } = await context.params;
    const matrix = await appGetBatchMatrixData(ctx, batchId);
    if (matrix.progress.queued > 0) {
      triggerBackgroundQueueWorker();
    }
    const auditEvents = await appListAuditEvents(ctx, 40);
    const usageLogs = await appListUsageLogsForBatch(ctx, batchId);

    const signedUrls: Record<string, string> = {};
    for (const resume of matrix.resumes) {
      const { token, exp } = createSignedFileToken(
        ctx.session.workspace.id,
        resume.id,
        ctx.session.user.id
      );
      signedUrls[resume.id] =
        `/api/files/${encodeURIComponent(resume.id)}?token=${encodeURIComponent(token)}&exp=${exp}`;
    }

    return NextResponse.json({
      ...matrix,
      signedUrls,
      auditEvents,
      usageLogs,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
