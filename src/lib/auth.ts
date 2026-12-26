import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { APP_CONFIG } from "./config";
import { getDb } from "./db";
import type { Role, SessionContext, User, Workspace } from "./types";

export const SESSION_COOKIE_NAME = "ra_session";
const DEFAULT_USER_ID = "user-a-recruiter";
const DEFAULT_WORKSPACE_ID = "ws-alpha";

interface SessionPayload {
  userId: string;
  workspaceId: string;
  exp: number;
}

function signHmac(payloadBase64: string): string {
  return crypto
    .createHmac("sha256", APP_CONFIG.appSecret)
    .update(payloadBase64)
    .digest("base64url");
}

export function createSessionToken(userId: string, workspaceId: string, ttlSeconds = 86400 * 7): string {
  const payload: SessionPayload = {
    userId,
    workspaceId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signHmac(encoded);
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, providedSig] = token.split(".");
  if (!encoded || !providedSig) return null;

  const expectedSig = signHmac(encoded);
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as SessionPayload;
    if (
      !parsed.userId ||
      !parsed.workspaceId ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function resolveSessionContext(
  userId: string,
  workspaceId: string
): SessionContext | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
         u.id AS u_id, u.email AS u_email, u.full_name AS u_full_name, u.created_at AS u_created_at,
         w.id AS w_id, w.name AS w_name, w.slug AS w_slug, w.retention_days AS w_retention_days, w.created_at AS w_created_at,
         m.role AS m_role
       FROM workspace_members m
       JOIN users u ON u.id = m.user_id
       JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ? AND m.workspace_id = ?`
    )
    .get(userId, workspaceId) as
    | {
        u_id: string;
        u_email: string;
        u_full_name: string;
        u_created_at: string;
        w_id: string;
        w_name: string;
        w_slug: string;
        w_retention_days: number;
        w_created_at: string;
        m_role: Role;
      }
    | undefined;

  if (!row) return null;

  const user: User = {
    id: row.u_id,
    email: row.u_email,
    full_name: row.u_full_name,
    created_at: row.u_created_at,
  };
  const workspace: Workspace = {
    id: row.w_id,
    name: row.w_name,
    slug: row.w_slug,
    retention_days: row.w_retention_days,
    created_at: row.w_created_at,
  };
  return { user, workspace, role: row.m_role };
}

export class AuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Extracts and verifies the authenticated session + workspace membership from the request.
 * Never trusts client-supplied workspace_id headers without validating signed session membership.
 */
export function requireWorkspaceAuth(
  req: NextRequest,
  options?: { requiredRole?: Role }
): SessionContext {
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  let userId = DEFAULT_USER_ID;
  let workspaceId = DEFAULT_WORKSPACE_ID;

  if (cookieToken) {
    const verified = verifySessionToken(cookieToken);
    if (!verified) {
      throw new AuthError(401, "Invalid or expired session token.");
    }
    userId = verified.userId;
    workspaceId = verified.workspaceId;
  } else {
    // Allow explicit bearer session token (signed!) for API/test clients
    const authHeader = req.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.slice("Bearer ".length).trim();
      const verified = verifySessionToken(token);
      if (!verified) {
        throw new AuthError(401, "Invalid or expired authorization bearer token.");
      }
      userId = verified.userId;
      workspaceId = verified.workspaceId;
    } else if (process.env.REQUIRE_EXPLICIT_AUTH === "true") {
      throw new AuthError(401, "Authentication required.");
    }
  }

  const session = resolveSessionContext(userId, workspaceId);
  if (!session) {
    throw new AuthError(403, "Access denied: user is not a member of this workspace.");
  }

  if (options?.requiredRole && session.role !== options.requiredRole) {
    throw new AuthError(
      403,
      `Forbidden: '${options.requiredRole}' role is required for this action (current role: '${session.role}').`
    );
  }

  return session;
}

export async function getServerSession(): Promise<SessionContext> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const verified = verifySessionToken(token);
  if (verified) {
    const resolved = resolveSessionContext(verified.userId, verified.workspaceId);
    if (resolved) return resolved;
  }
  const fallback = resolveSessionContext(DEFAULT_USER_ID, DEFAULT_WORKSPACE_ID);
  if (!fallback) {
    throw new Error("Default staging workspace seed not found.");
  }
  return fallback;
}

export function listDemoAccounts(): Array<{
  userId: string;
  email: string;
  fullName: string;
  workspaceId: string;
  workspaceName: string;
  role: Role;
}> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
         u.id AS userId,
         u.email AS email,
         u.full_name AS fullName,
         w.id AS workspaceId,
         w.name AS workspaceName,
         m.role AS role
       FROM workspace_members m
       JOIN users u ON u.id = m.user_id
       JOIN workspaces w ON w.id = m.workspace_id
       ORDER BY w.id ASC, m.role ASC`
    )
    .all() as Array<{
    userId: string;
    email: string;
    fullName: string;
    workspaceId: string;
    workspaceName: string;
    role: Role;
  }>;

  // Map to plain JS objects (node:sqlite returns null-prototype rows, which RSC Flight rejects)
  return rows.map((r) => ({
    userId: String(r.userId),
    email: String(r.email),
    fullName: String(r.fullName),
    workspaceId: String(r.workspaceId),
    workspaceName: String(r.workspaceName),
    role: r.role as Role,
  }));
}

/**
 * Generates an HMAC-signed, time-limited private URL token bound to
 * (workspaceId, resumeId, userId, exp) for accessing original files.
 */
export function createSignedFileToken(
  workspaceId: string,
  resumeId: string,
  userId: string,
  ttlSeconds = 300
): { token: string; exp: number } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${workspaceId}:${resumeId}:${userId}:${exp}`;
  const token = crypto
    .createHmac("sha256", APP_CONFIG.appSecret)
    .update(payload)
    .digest("base64url");
  return { token, exp };
}

export function verifySignedFileToken(
  workspaceId: string,
  resumeId: string,
  userId: string,
  exp: number,
  providedToken: string
): boolean {
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const payload = `${workspaceId}:${resumeId}:${userId}:${exp}`;
  const expected = crypto
    .createHmac("sha256", APP_CONFIG.appSecret)
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(providedToken, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
