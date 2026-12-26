"use client";

import React, { useState } from "react";
import { Database, Lock, UserPlus } from "lucide-react";
import type { SessionApiPayload } from "./types";

export function SupabaseAuthScreen({
  onAuthenticated,
}: {
  onAuthenticated: (payload: SessionApiPayload) => void;
}) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const payload =
        mode === "signin"
          ? { action: "signin", email, password }
          : { action: "signup", email, password, fullName };

      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as SessionApiPayload & { error?: string };
      if (!res.ok) {
        setError(data.error || "Authentication failed.");
        return;
      }
      if (data.needsEmailConfirmation) {
        setInfo(
          "Account created! Check your email to confirm your address, then sign in."
        );
        setMode("signin");
        return;
      }
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-[#E4E1D8] bg-white p-6 shadow-xs">
      <div className="flex items-center gap-2.5 text-[#0F766E]">
        <Database className="h-5 w-5" />
        <span className="text-xs font-bold uppercase tracking-wider">
          Supabase Auth & RLS Workspace
        </span>
      </div>
      <h2 className="mt-2 text-xl font-bold text-[#0F1E36]">
        {mode === "signin"
          ? "Sign in to your workspace"
          : "Create a recruiter workspace"}
      </h2>
      <p className="mt-1 text-xs text-slate-600">
        Every query, private storage object, and CSV export is enforced by
        Supabase Postgres Row Level Security (`auth.uid()`).
      </p>

      <div className="mt-4 flex gap-2 rounded-lg bg-[#FAF9F6] p-1">
        <button
          type="button"
          onClick={() => {
            setMode("signin");
            setError(null);
          }}
          className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition ${
            mode === "signin"
              ? "bg-[#0F1E36] text-white"
              : "text-slate-600 hover:text-[#0F1E36]"
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("signup");
            setError(null);
          }}
          className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition ${
            mode === "signup"
              ? "bg-[#0F1E36] text-white"
              : "text-slate-600 hover:text-[#0F1E36]"
          }`}
        >
          Sign up
        </button>
      </div>

      {error ? (
        <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
          {error}
        </div>
      ) : null}

      {info ? (
        <div className="mt-4 rounded-lg border border-[#99DFD0] bg-[#E6F6F2] px-3 py-2 text-xs text-[#0F766E]">
          {info}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
        {mode === "signup" ? (
          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600">
              Full Name
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g., Elena Vance"
              className="mt-1 w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
            />
          </div>
        ) : null}

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-600">
            Email
          </label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="recruiter@company.com"
            className="mt-1 w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-600">
            Password
          </label>
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 6 characters"
            className="mt-1 w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50"
        >
          {mode === "signin" ? (
            <Lock className="h-4 w-4" />
          ) : (
            <UserPlus className="h-4 w-4" />
          )}
          {busy
            ? "Connecting to Supabase..."
            : mode === "signin"
              ? "Sign in"
              : "Create account & workspace"}
        </button>
      </form>
    </div>
  );
}
