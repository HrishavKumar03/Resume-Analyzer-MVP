import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-utils";
import {
  appGetBatch,
  appRetryFailedTasks,
  requireAppAuth,
} from "@/lib/data-service";
import { RepoError } from "@/lib/repo";
import { triggerBackgroundQueueWorker } from "@/lib/worker";

const RetrySchema = z
  .object({
    resumeId: z.string().optional(),
  })
  .optional();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ batchId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req, { requiredRole: "recruiter" });
    const { batchId } = await context.params;
    const batch = await appGetBatch(ctx, batchId);
    if (!batch) {
      throw new RepoError(404, "Batch not found in workspace.");
    }

    let resumeId: string | undefined;
    try {
      const json = await req.json();
      const parsed = RetrySchema.parse(json);
      resumeId = parsed?.resumeId;
    } catch {
      // empty body allowed
    }

    const result = await appRetryFailedTasks(ctx, batch.id, resumeId);
    if (result.retriedCount > 0) {
      triggerBackgroundQueueWorker();
    }

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
