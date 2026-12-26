import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { AuthError } from "../auth";
import type { Role, SessionContext, Workspace } from "../types";
import {
  createSupabaseAnonClient,
  createSupabaseUserClient,
} from "./clients";

export const SB_ACCESS_COOKIE = "ra_sb_access";
export const SB_REFRESH_COOKIE = "ra_sb_refresh";
export const SB_WORKSPACE_COOKIE = "ra_sb_workspace";

export interface SupabaseWorkspaceOption {
  workspaceId: string;
  workspaceName: string;
  role: Role;
}

export interface SupabaseAuthSession extends SessionContext {
  accessToken: string;
  workspaces: SupabaseWorkspaceOption[];
}

export async function signInSupabaseWithPassword(
  email: string,
  password: string,
  preferredWorkspaceId?: string
): Promise<{
  accessToken: string;
  refreshToken: string;
  session: SupabaseAuthSession;
}> {
  const anon = createSupabaseAnonClient();
  const { data, error } = await anon.auth.signInWithPassword({
    email: email.trim(),
    password,
  });

  if (error || !data.session || !data.user) {
    throw new AuthError(401, error?.message || "Invalid email or password.");
  }

  const session = await resolveSupabaseSessionFromToken(
    data.session.access_token,
    preferredWorkspaceId
  );

  return {
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    session,
  };
}

export async function signUpSupabaseUser(
  email: string,
  password: string,
  fullName: string
): Promise<{
  needsEmailConfirmation: boolean;
  accessToken?: string;
  refreshToken?: string;
  session?: SupabaseAuthSession;
}> {
  const anon = createSupabaseAnonClient();
  const { data, error } = await anon.auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: {
        full_name: fullName.trim() || email.split("@")[0],
      },
    },
  });

  if (error) {
    throw new AuthError(400, error.message);
  }

  if (!data.session) {
    return { needsEmailConfirmation: true };
  }

  const session = await resolveSupabaseSessionFromToken(
    data.session.access_token
  );
  return {
    needsEmailConfirmation: false,
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    session,
  };
}

export async function resolveSupabaseSessionFromToken(
  accessToken: string,
  preferredWorkspaceId?: string
): Promise<SupabaseAuthSession> {
  const client = createSupabaseUserClient(accessToken);
  const { data: userData, error: userErr } = await client.auth.getUser(
    accessToken
  );

  if (userErr || !userData.user) {
    throw new AuthError(401, "Invalid or expired Supabase session.");
  }

  const user = userData.user;

  const { data: memberships, error: memErr } = await client
    .from("workspace_members")
    .select(
      "workspace_id, role, workspaces ( id, name, slug, retention_days, created_at )"
    )
    .eq("user_id", user.id);

  if (memErr) {
    throw new AuthError(500, `Failed to load workspace memberships: ${memErr.message}`);
  }

  const normalizedWorkspaces: Array<{
    workspace: Workspace;
    role: Role;
  }> = [];

  for (const row of memberships || []) {
    const wsRaw = Array.isArray(row.workspaces)
      ? row.workspaces[0]
      : row.workspaces;
    if (!wsRaw) continue;
    const wsObj = wsRaw as Record<string, unknown>;
    normalizedWorkspaces.push({
      workspace: {
        id: String(wsObj.id),
        name: String(wsObj.name),
        slug: String(wsObj.slug),
        retention_days: Number(wsObj.retention_days ?? 30),
        created_at: String(wsObj.created_at),
      },
      role: row.role as Role,
    });
  }

  if (normalizedWorkspaces.length === 0) {
    throw new AuthError(
      403,
      "User does not belong to any workspace. Run Supabase migration 004_profiles_and_bootstrap.sql or add a workspace_members row."
    );
  }

  const selected =
    (preferredWorkspaceId
      ? normalizedWorkspaces.find((w) => w.workspace.id === preferredWorkspaceId)
      : undefined) || normalizedWorkspaces[0];

  const fullName =
    String(
      (user.user_metadata as Record<string, unknown> | undefined)?.full_name ||
        user.email ||
        "Recruiter"
    );

  return {
    accessToken,
    user: {
      id: user.id,
      email: user.email || "",
      full_name: fullName,
      created_at: user.created_at,
    },
    workspace: selected.workspace,
    role: selected.role,
    workspaces: normalizedWorkspaces.map((w) => ({
      workspaceId: w.workspace.id,
      workspaceName: w.workspace.name,
      role: w.role,
    })),
  };
}

export async function requireSupabaseRequestAuth(
  req: NextRequest,
  options?: { requiredRole?: Role }
): Promise<SupabaseAuthSession> {
  const authHeader = req.headers.get("authorization");
  const bearer = authHeader?.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : undefined;
  const cookieAccess = req.cookies.get(SB_ACCESS_COOKIE)?.value;
  const preferredWs = req.cookies.get(SB_WORKSPACE_COOKIE)?.value;
  const token = bearer || cookieAccess;

  if (!token) {
    throw new AuthError(401, "Sign in with your Supabase account to access this workspace.");
  }

  const session = await resolveSupabaseSessionFromToken(token, preferredWs);
  if (options?.requiredRole && session.role !== options.requiredRole) {
    throw new AuthError(
      403,
      `Forbidden: '${options.requiredRole}' role is required (current role: '${session.role}').`
    );
  }

  return session;
}

export async function getSupabaseServerSession(): Promise<SupabaseAuthSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SB_ACCESS_COOKIE)?.value;
  if (!token) return null;
  const preferredWs = cookieStore.get(SB_WORKSPACE_COOKIE)?.value;
  try {
    return await resolveSupabaseSessionFromToken(token, preferredWs);
  } catch {
    return null;
  }
}
