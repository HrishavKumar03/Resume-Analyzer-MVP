import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-utils";
import { appUpsertHumanReview, requireAppAuth } from "@/lib/data-service";

const UpsertReviewSchema = z.object({
  decision: z.enum(["shortlist", "hold", "needs_follow_up"]),
  reason: z.string().min(1).max(2000),
  approved_for_export: z.boolean().default(true),
});

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ resumeId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req);
    const { resumeId } = await context.params;
    const body = UpsertReviewSchema.parse(await req.json());
    const review = await appUpsertHumanReview(ctx, resumeId, body);
    return NextResponse.json({ review });
  } catch (err) {
    return handleApiError(err);
  }
}
