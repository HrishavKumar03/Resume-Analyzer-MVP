import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-utils";
import { createSignedFileToken } from "@/lib/auth";
import {
  appDeleteResumeAndDerivedData,
  appGetResumeDetail,
  appListAuditEvents,
  requireAppAuth,
} from "@/lib/data-service";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ resumeId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req);
    const { resumeId } = await context.params;
    const detail = await appGetResumeDetail(ctx, resumeId);
    const { token, exp } = createSignedFileToken(
      ctx.session.workspace.id,
      resumeId,
      ctx.session.user.id
    );
    const signedFileUrl = `/api/files/${encodeURIComponent(resumeId)}?token=${encodeURIComponent(token)}&exp=${exp}`;
    const auditEvents = (await appListAuditEvents(ctx, 30)).filter(
      (ev) => ev.entity_id === resumeId || ev.metadata?.resume_id === resumeId
    );

    return NextResponse.json({
      ...detail,
      signedFileUrl,
      auditEvents,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ resumeId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req, { requiredRole: "recruiter" });
    const { resumeId } = await context.params;
    const result = await appDeleteResumeAndDerivedData(ctx, resumeId);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
