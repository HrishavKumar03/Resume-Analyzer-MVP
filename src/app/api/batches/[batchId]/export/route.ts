import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-utils";
import {
  appExportApprovedReviewsCsv,
  requireAppAuth,
} from "@/lib/data-service";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ batchId: string }> }
) {
  try {
    const ctx = await requireAppAuth(req);
    const { batchId } = await context.params;
    const { csv, rowCount } = await appExportApprovedReviewsCsv(ctx, batchId);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="approved-reviews-${batchId.slice(0, 8)}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Approved-Row-Count": String(rowCount),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
