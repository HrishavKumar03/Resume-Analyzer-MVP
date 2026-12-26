import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  buildFiftyFictionalSpecs,
  createCorruptPdfBuffer,
  generateSingleFictionalResume,
} from "@/fixtures/fictionalResumes";
import { handleApiError } from "@/lib/api-utils";
import {
  appEnqueueResumeRecord,
  appGetBatch,
  appRecordAuditEvent,
  appSavePrivateObject,
  requireAppAuth,
} from "@/lib/data-service";
import { RepoError } from "@/lib/repo";
import { ALLOWED_MIME_TYPES, computeSha256 } from "@/lib/storage";
import { triggerBackgroundQueueWorker } from "@/lib/worker";

const SeedSchema = z
  .object({
    count: z.number().int().min(1).max(50).default(50),
    includeCorruptSample: z.boolean().default(false),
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

    let body: { count: number; includeCorruptSample: boolean } = {
      count: 50,
      includeCorruptSample: false,
    };
    try {
      const json = await req.json();
      const parsed = SeedSchema.parse(json);
      if (parsed) body = parsed;
    } catch {
      // allow empty POST body with defaults
    }

    const specs = buildFiftyFictionalSpecs().slice(0, body.count);
    let queued = 0;
    let duplicates = 0;

    for (let i = 0; i < specs.length; i += 1) {
      const spec = specs[i];
      if (body.includeCorruptSample && i === specs.length - 1) {
        const corruptBuf = createCorruptPdfBuffer();
        const hash = computeSha256(corruptBuf);
        const key = await appSavePrivateObject(
          ctx,
          batch.id,
          hash,
          "demo-corrupt-scan.pdf",
          corruptBuf,
          ALLOWED_MIME_TYPES.pdf
        );
        const res = await appEnqueueResumeRecord(ctx, {
          workspaceId: ctx.session.workspace.id,
          batch,
          displayLabel: `Demo ${String(i + 1).padStart(2, "0")} (Corrupt)`,
          originalFilename: "demo-corrupt-scan.pdf",
          mimeType: ALLOWED_MIME_TYPES.pdf,
          byteSize: corruptBuf.byteLength,
          contentHash: hash,
          storageKey: key,
        });
        if (res.duplicate) duplicates += 1;
        else queued += 1;
        continue;
      }

      const generated = await generateSingleFictionalResume(spec);
      const hash = computeSha256(generated.buffer);
      const key = await appSavePrivateObject(
        ctx,
        batch.id,
        hash,
        generated.filename,
        generated.buffer,
        generated.mimeType
      );
      const res = await appEnqueueResumeRecord(ctx, {
        workspaceId: ctx.session.workspace.id,
        batch,
        displayLabel: spec.displayLabel,
        originalFilename: generated.filename,
        mimeType: generated.mimeType,
        byteSize: generated.buffer.byteLength,
        contentHash: hash,
        storageKey: key,
      });
      if (res.duplicate) duplicates += 1;
      else queued += 1;
    }

    await appRecordAuditEvent(
      ctx,
      "batch.fictional_fixtures_seeded",
      "batch",
      batch.id,
      { requested_count: body.count, queued, duplicates }
    );

    if (queued > 0) {
      triggerBackgroundQueueWorker();
    }

    return NextResponse.json(
      { batchId: batch.id, queued, duplicates },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
