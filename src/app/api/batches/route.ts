import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-utils";
import {
  appCreateBatch,
  appListBatches,
  requireAppAuth,
} from "@/lib/data-service";

const CreateBatchSchema = z.object({
  jobId: z.string().min(1),
  name: z.string().min(1).max(120),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAppAuth(req);
    const batches = await appListBatches(ctx);
    return NextResponse.json({ batches });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAppAuth(req, { requiredRole: "recruiter" });
    const body = CreateBatchSchema.parse(await req.json());
    const batch = await appCreateBatch(ctx, body.jobId, body.name);
    return NextResponse.json({ batch }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
