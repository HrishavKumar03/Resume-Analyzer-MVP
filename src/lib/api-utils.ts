import { NextResponse } from "next/server";
import { AuthError } from "./auth";
import { RepoError } from "./repo";

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof RepoError) {
    return NextResponse.json(
      { error: err.message, details: err.details ?? null },
      { status: err.status }
    );
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return NextResponse.json({ error: message }, { status: 500 });
}
