import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-utils";
import { appUpdateEvidenceByHuman, requireAppAuth } from "@/lib/data-service";

const PatchEvidenceSchema = z.object({
  criterion_key: z.string().min(1),
  effective_status: z.enum(["found", "not_found", "unclear"]).optional(),
  reviewer_note: z.string().max(2000).nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ resumeId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req);
    const { resumeId } = await context.params;
    const body = PatchEvidenceSchema.parse(await req.json());
    const updated = await appUpdateEvidenceByHuman(
      ctx,
      resumeId,
      body.criterion_key,
      {
        effective_status: body.effective_status,
        reviewer_note: body.reviewer_note,
      }
    );
    return NextResponse.json({ evidence: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
