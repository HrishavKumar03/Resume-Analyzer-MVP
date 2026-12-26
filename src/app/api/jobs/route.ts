import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-utils";
import {
  appGetJobWithCriteria,
  appListAuditEvents,
  appListJobs,
  appUpsertJobAndCriteria,
  requireAppAuth,
} from "@/lib/data-service";

const SaveJobSchema = z.object({
  jobId: z.string().optional(),
  title: z.string().min(1),
  description: z.string().min(1),
  approve: z.boolean().default(false),
  criteria: z
    .array(
      z.object({
        criterion_key: z.string().min(1),
        label: z.string().min(1),
        description: z.string().default(""),
        priority: z.enum(["must_have", "preferred"]).default("must_have"),
        keywords: z.array(z.string()).optional(),
      })
    )
    .min(1),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAppAuth(req);
    const jobId = req.nextUrl.searchParams.get("jobId") || undefined;
    const jobs = await appListJobs(ctx);
    const active = await appGetJobWithCriteria(ctx, jobId);
    const auditEvents = await appListAuditEvents(ctx, 30);

    return NextResponse.json({
      jobs,
      activeJob: active?.job ?? null,
      criteria: active?.criteria ?? [],
      auditEvents,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAppAuth(req, { requiredRole: "recruiter" });
    const parsed = SaveJobSchema.parse(await req.json());
    const saved = await appUpsertJobAndCriteria(ctx, parsed);
    return NextResponse.json({
      job: saved.job,
      criteria: saved.criteria,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
