import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-utils";
import { verifySignedFileToken } from "@/lib/auth";
import {
  appGetResumeDetail,
  appReadPrivateObject,
  requireAppAuth,
} from "@/lib/data-service";
import { RepoError } from "@/lib/repo";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ resumeId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req);
    const { resumeId } = await context.params;
    const token = req.nextUrl.searchParams.get("token") || "";
    const exp = Number(req.nextUrl.searchParams.get("exp") || "0");

    if (
      !verifySignedFileToken(
        ctx.session.workspace.id,
        resumeId,
        ctx.session.user.id,
        exp,
        token
      )
    ) {
      return NextResponse.json(
        { error: "Invalid or expired private file access token." },
        { status: 403 }
      );
    }

    const detail = await appGetResumeDetail(ctx, resumeId);
    let buffer: Buffer;
    try {
      buffer = await appReadPrivateObject(ctx, detail.resume.storage_key);
    } catch {
      throw new RepoError(404, "Original file is missing from private storage.");
    }

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": detail.resume.mime_type,
        "Content-Disposition": `inline; filename="${detail.resume.original_filename.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
