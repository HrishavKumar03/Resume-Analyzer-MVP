import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-utils";
import { APP_CONFIG } from "@/lib/config";
import {
  appEnqueueResumeRecord,
  appGetBatch,
  appRecordAuditEvent,
  appSavePrivateObject,
  requireAppAuth,
} from "@/lib/data-service";
import { RepoError } from "@/lib/repo";
import { validateUploadedFile } from "@/lib/storage";
import { triggerBackgroundQueueWorker } from "@/lib/worker";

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

    const formData = await req.formData();
    const rawFiles = formData.getAll("files");
    const files = rawFiles.filter((f): f is File => f instanceof File);

    if (files.length === 0) {
      throw new RepoError(400, "No resume files provided in upload request.");
    }
    if (files.length > APP_CONFIG.maxBatchFiles) {
      throw new RepoError(
        400,
        `Too many files (${files.length}). Maximum ${APP_CONFIG.maxBatchFiles} files per batch.`
      );
    }

    const uploaded: Array<{ id: string; filename: string; contentHash: string }> =
      [];
    const duplicates: Array<{ id: string; filename: string; contentHash: string }> =
      [];
    const rejected: Array<{ filename: string; error: string }> = [];

    for (let idx = 0; idx < files.length; idx += 1) {
      const file = files[idx];
      const arrayBuf = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const validation = await validateUploadedFile(
        file.name,
        file.type,
        buffer
      );

      if (!validation.valid || !validation.mimeType || !validation.contentHash) {
        rejected.push({
          filename: file.name,
          error: validation.error || "Invalid resume file.",
        });
        continue;
      }

      const storageKey = await appSavePrivateObject(
        ctx,
        batch.id,
        validation.contentHash,
        file.name,
        buffer,
        validation.mimeType
      );

      const baseLabel = path
        .basename(file.name, path.extname(file.name))
        .replace(/[-_]+/g, " ")
        .trim();
      const displayLabel = baseLabel || `Candidate ${idx + 1}`;

      const enqueued = await appEnqueueResumeRecord(ctx, {
        workspaceId: ctx.session.workspace.id,
        batch,
        displayLabel,
        originalFilename: file.name,
        mimeType: validation.mimeType,
        byteSize: buffer.byteLength,
        contentHash: validation.contentHash,
        storageKey,
      });

      if (enqueued.duplicate) {
        duplicates.push({
          id: enqueued.resume.id,
          filename: file.name,
          contentHash: validation.contentHash,
        });
      } else {
        uploaded.push({
          id: enqueued.resume.id,
          filename: file.name,
          contentHash: validation.contentHash,
        });
      }
    }

    await appRecordAuditEvent(ctx, "batch.files_uploaded", "batch", batch.id, {
      uploaded_count: uploaded.length,
      duplicate_count: duplicates.length,
      rejected_count: rejected.length,
    });

    if (uploaded.length > 0) {
      triggerBackgroundQueueWorker();
    }

    return NextResponse.json(
      {
        batchId: batch.id,
        uploaded,
        duplicates,
        rejected,
      },
      { status: uploaded.length > 0 ? 202 : 200 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
