import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-utils";
import {
  createSessionToken,
  listDemoAccounts,
  resolveSessionContext,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import {
  getRuntimeIntegrationStatus,
  resolveActiveDataBackend,
} from "@/lib/config";
import { requireAppAuth } from "@/lib/data-service";
import {
  resolveSupabaseSessionFromToken,
  SB_ACCESS_COOKIE,
  SB_REFRESH_COOKIE,
  SB_WORKSPACE_COOKIE,
  signInSupabaseWithPassword,
  signUpSupabaseUser,
} from "@/lib/supabase/auth";

const LocalSwitchSchema = z.object({
  userId: z.string().min(1),
  workspaceId: z.string().min(1),
});

const SupabaseActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("signin"),
    email: z.string().email(),
    password: z.string().min(6),
    workspaceId: z.string().optional(),
  }),
  z.object({
    action: z.literal("signup"),
    email: z.string().email(),
    password: z.string().min(6),
    fullName: z.string().min(1).max(120),
  }),
  z.object({
    action: z.literal("switch_workspace"),
    workspaceId: z.string().min(1),
  }),
  z.object({
    action: z.literal("signout"),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const backendMode = resolveActiveDataBackend();
    const integrationStatus = getRuntimeIntegrationStatus();

    if (backendMode === "supabase") {
      try {
        const ctx = await requireAppAuth(req);
        return NextResponse.json({
          backendMode,
          integrationStatus,
          session: ctx.session,
          accounts: [],
          supabaseWorkspaces: ctx.supabaseWorkspaces || [],
          aiProvider: integrationStatus.aiProvider,
        });
      } catch {
        return NextResponse.json({
          backendMode,
          integrationStatus,
          session: null,
          accounts: [],
          supabaseWorkspaces: [],
          aiProvider: integrationStatus.aiProvider,
        });
      }
    }

    const ctx = await requireAppAuth(req);
    return NextResponse.json({
      backendMode,
      integrationStatus,
      session: ctx.session,
      accounts: listDemoAccounts(),
      supabaseWorkspaces: [],
      aiProvider: integrationStatus.aiProvider,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const backendMode = resolveActiveDataBackend();
    const integrationStatus = getRuntimeIntegrationStatus();
    const json = await req.json();

    if (backendMode === "supabase") {
      const body = SupabaseActionSchema.parse(json);

      if (body.action === "signout") {
        const res = NextResponse.json({
          backendMode,
          integrationStatus,
          session: null,
          supabaseWorkspaces: [],
        });
        res.cookies.delete(SB_ACCESS_COOKIE);
        res.cookies.delete(SB_REFRESH_COOKIE);
        res.cookies.delete(SB_WORKSPACE_COOKIE);
        return res;
      }

      if (body.action === "switch_workspace") {
        const token = req.cookies.get(SB_ACCESS_COOKIE)?.value;
        if (!token) {
          return NextResponse.json(
            { error: "Not signed in to Supabase." },
            { status: 401 }
          );
        }
        const sbSession = await resolveSupabaseSessionFromToken(
          token,
          body.workspaceId
        );
        const res = NextResponse.json({
          backendMode,
          integrationStatus,
          session: {
            user: sbSession.user,
            workspace: sbSession.workspace,
            role: sbSession.role,
          },
          supabaseWorkspaces: sbSession.workspaces,
          aiProvider: integrationStatus.aiProvider,
        });
        res.cookies.set(SB_WORKSPACE_COOKIE, sbSession.workspace.id, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 86400 * 7,
        });
        return res;
      }

      if (body.action === "signup") {
        const signed = await signUpSupabaseUser(
          body.email,
          body.password,
          body.fullName
        );
        if (signed.needsEmailConfirmation || !signed.session) {
          return NextResponse.json({
            backendMode,
            integrationStatus,
            needsEmailConfirmation: true,
            session: null,
          });
        }
        const res = NextResponse.json({
          backendMode,
          integrationStatus,
          session: {
            user: signed.session.user,
            workspace: signed.session.workspace,
            role: signed.session.role,
          },
          supabaseWorkspaces: signed.session.workspaces,
          aiProvider: integrationStatus.aiProvider,
        });
        res.cookies.set(SB_ACCESS_COOKIE, signed.accessToken!, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 86400,
        });
        res.cookies.set(SB_REFRESH_COOKIE, signed.refreshToken!, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 86400 * 7,
        });
        res.cookies.set(SB_WORKSPACE_COOKIE, signed.session.workspace.id, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 86400 * 7,
        });
        return res;
      }

      // action === 'signin'
      const signed = await signInSupabaseWithPassword(
        body.email,
        body.password,
        body.workspaceId
      );
      const res = NextResponse.json({
        backendMode,
        integrationStatus,
        session: {
          user: signed.session.user,
          workspace: signed.session.workspace,
          role: signed.session.role,
        },
        supabaseWorkspaces: signed.session.workspaces,
        aiProvider: integrationStatus.aiProvider,
      });
      res.cookies.set(SB_ACCESS_COOKIE, signed.accessToken, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 86400,
      });
      res.cookies.set(SB_REFRESH_COOKIE, signed.refreshToken, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 86400 * 7,
      });
      res.cookies.set(SB_WORKSPACE_COOKIE, signed.session.workspace.id, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 86400 * 7,
      });
      return res;
    }

    // Local mode account switcher
    const body = LocalSwitchSchema.parse(json);
    const resolved = resolveSessionContext(body.userId, body.workspaceId);
    if (!resolved) {
      return NextResponse.json(
        { error: "Invalid workspace or user membership." },
        { status: 403 }
      );
    }

    const token = createSessionToken(body.userId, body.workspaceId);
    const res = NextResponse.json({
      backendMode,
      integrationStatus,
      session: resolved,
      accounts: listDemoAccounts(),
      supabaseWorkspaces: [],
      aiProvider: integrationStatus.aiProvider,
    });

    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 86400 * 7,
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
