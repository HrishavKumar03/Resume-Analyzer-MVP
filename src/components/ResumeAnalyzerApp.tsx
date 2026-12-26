"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Briefcase,
  CheckSquare,
  Cpu,
  Database,
  FileSearch,
  Layers,
  LogOut,
  Shield,
  UploadCloud,
} from "lucide-react";
import type { Job, JobCriterion } from "@/lib/types";
import { FinalReviewScreen } from "./FinalReviewScreen";
import { JobSetupScreen } from "./JobSetupScreen";
import { ReviewDeskScreen } from "./ReviewDeskScreen";
import { SupabaseAuthScreen } from "./SupabaseAuthScreen";
import type {
  BatchListItem,
  BatchMatrixPayload,
  DemoAccountOption,
  RuntimeIntegrationStatus,
  SessionApiPayload,
  SupabaseWorkspaceOption,
} from "./types";
import { UploadQueueScreen } from "./UploadQueueScreen";

type ScreenTab = "job_setup" | "upload_queue" | "review_desk" | "final_review";

export function ResumeAnalyzerApp({
  initialBackendMode,
  initialIntegrationStatus,
  initialSession,
  initialAccounts,
  initialSupabaseWorkspaces,
  initialAiProvider,
  initialJob,
  initialCriteria,
  initialBatches,
}: {
  initialBackendMode: "local" | "supabase";
  initialIntegrationStatus: RuntimeIntegrationStatus;
  initialSession: SessionApiPayload["session"];
  initialAccounts: DemoAccountOption[];
  initialSupabaseWorkspaces: SupabaseWorkspaceOption[];
  initialAiProvider: SessionApiPayload["aiProvider"];
  initialJob: Job | null;
  initialCriteria: JobCriterion[];
  initialBatches: BatchListItem[];
}) {
  const [backendMode, setBackendMode] = useState(initialBackendMode);
  const [integrationStatus, setIntegrationStatus] = useState(
    initialIntegrationStatus
  );
  const [session, setSession] = useState(initialSession);
  const [accounts, setAccounts] = useState(initialAccounts);
  const [supabaseWorkspaces, setSupabaseWorkspaces] = useState(
    initialSupabaseWorkspaces
  );
  const [aiProvider, setAiProvider] = useState(initialAiProvider);
  const [activeTab, setActiveTab] = useState<ScreenTab>(
    initialBatches.length > 0 ? "review_desk" : "job_setup"
  );
  const [job, setJob] = useState<Job | null>(initialJob);
  const [criteria, setCriteria] = useState<JobCriterion[]>(initialCriteria);
  const [batches, setBatches] = useState<BatchListItem[]>(initialBatches);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(
    initialBatches[0]?.id ?? null
  );
  const [matrix, setMatrix] = useState<BatchMatrixPayload | null>(null);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [showIntegrations, setShowIntegrations] = useState(false);

  const loadWorkspaceState = useCallback(
    async (preferredBatchId?: string | null) => {
      const [jobsRes, batchesRes] = await Promise.all([
        fetch("/api/jobs", { cache: "no-store" }),
        fetch("/api/batches", { cache: "no-store" }),
      ]);

      if (jobsRes.ok) {
        const jobsData = await jobsRes.json();
        setJob(jobsData.activeJob);
        setCriteria(jobsData.criteria || []);
      }

      if (batchesRes.ok) {
        const batchesData = await batchesRes.json();
        const nextBatches: BatchListItem[] = batchesData.batches || [];
        setBatches(nextBatches);

        const candidateId =
          preferredBatchId && nextBatches.some((b) => b.id === preferredBatchId)
            ? preferredBatchId
            : nextBatches[0]?.id ?? null;
        setActiveBatchId(candidateId);
        if (!candidateId) {
          setMatrix(null);
        }
      }
    },
    []
  );

  const loadBatchMatrix = useCallback(async (batchId: string | null) => {
    if (!batchId) {
      setMatrix(null);
      return;
    }
    const res = await fetch(`/api/batches/${batchId}`, { cache: "no-store" });
    if (res.ok) {
      const data: BatchMatrixPayload = await res.json();
      setMatrix(data);
    } else {
      setMatrix(null);
    }
  }, []);

  useEffect(() => {
    if (!activeBatchId || !session) return;
    let cancelled = false;
    fetch(`/api/batches/${activeBatchId}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: BatchMatrixPayload | null) => {
        if (!cancelled) {
          setMatrix(data);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeBatchId, session]);

  const effectiveMatrix =
    activeBatchId && matrix?.batch.id === activeBatchId ? matrix : null;

  // Poll live progress while any queued or processing resumes exist
  useEffect(() => {
    if (!activeBatchId || !effectiveMatrix) return;
    const inFlight =
      effectiveMatrix.progress.queued + effectiveMatrix.progress.processing > 0;
    if (!inFlight) return;

    const timer = setInterval(() => {
      loadBatchMatrix(activeBatchId);
    }, 1200);
    return () => clearInterval(timer);
  }, [activeBatchId, effectiveMatrix, loadBatchMatrix]);

  async function handleAccountChange(value: string) {
    if (backendMode === "supabase") {
      setSwitchingAccount(true);
      try {
        const res = await fetch("/api/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "switch_workspace",
            workspaceId: value,
          }),
        });
        if (res.ok) {
          const data: SessionApiPayload = await res.json();
          setSession(data.session);
          setSupabaseWorkspaces(data.supabaseWorkspaces || []);
          setIntegrationStatus(data.integrationStatus);
          setAiProvider(data.aiProvider);
          setMatrix(null);
          setActiveBatchId(null);
          await loadWorkspaceState(null);
        }
      } finally {
        setSwitchingAccount(false);
      }
      return;
    }

    const [workspaceId, userId] = value.split("::");
    if (!workspaceId || !userId) return;
    setSwitchingAccount(true);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, workspaceId }),
      });
      if (res.ok) {
        const data: SessionApiPayload = await res.json();
        setSession(data.session);
        setAccounts(data.accounts);
        setIntegrationStatus(data.integrationStatus);
        setAiProvider(data.aiProvider);
        setMatrix(null);
        setActiveBatchId(null);
        await loadWorkspaceState(null);
      }
    } finally {
      setSwitchingAccount(false);
    }
  }

  async function handleSupabaseSignOut() {
    await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "signout" }),
    });
    setSession(null);
    setJob(null);
    setCriteria([]);
    setBatches([]);
    setMatrix(null);
    setActiveBatchId(null);
  }

  const navTabs: Array<{
    id: ScreenTab;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "job_setup",
      title: "Job setup",
      subtitle: "Job description + criteria approval",
      icon: <Briefcase className="h-4 w-4" />,
    },
    {
      id: "upload_queue",
      title: "Upload queue",
      subtitle: "Individual status, retry, remove",
      icon: <UploadCloud className="h-4 w-4" />,
    },
    {
      id: "review_desk",
      title: "Review desk",
      subtitle: "Filters, evidence, source viewer",
      icon: <FileSearch className="h-4 w-4" />,
    },
    {
      id: "final_review",
      title: "Final review",
      subtitle: "Human notes, chosen shortlist, export",
      icon: <CheckSquare className="h-4 w-4" />,
    },
  ];

  const currentAccountKey = session
    ? backendMode === "supabase"
      ? session.workspace.id
      : `${session.workspace.id}::${session.user.id}`
    : "";

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#0F1E36]">
      <header className="bg-[#0F1E36] text-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0F766E] text-white">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm font-bold tracking-wider uppercase">
                  RESUME ANALYZER
                </h1>
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-[#99DFD0]">
                  Staging MVP • Fictional Data Only
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Backend:{" "}
                <span className="font-mono text-[#5EEAD4]">
                  {backendMode === "supabase" ? "supabase-rls" : "local-sqlite"}
                </span>{" "}
                • AI:{" "}
                <span className="font-mono text-[#5EEAD4]">
                  {integrationStatus.activeAiModel}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowIntegrations((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#99DFD0] hover:bg-white/10"
            >
              <Cpu className="h-3.5 w-3.5" />
              Integrations
            </button>

            {session ? (
              <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5">
                <Shield className="h-4 w-4 text-[#5EEAD4]" />
                {backendMode === "supabase" ? (
                  <select
                    aria-label="Supabase Workspace Switcher"
                    disabled={switchingAccount}
                    value={currentAccountKey}
                    onChange={(e) => handleAccountChange(e.target.value)}
                    className="bg-transparent text-xs font-medium text-white focus:outline-none"
                  >
                    {supabaseWorkspaces.map((w) => (
                      <option
                        key={w.workspaceId}
                        value={w.workspaceId}
                        className="bg-[#0F1E36] text-white"
                      >
                        {w.workspaceName} ({w.role})
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    aria-label="Workspace and Demo Account Switcher"
                    disabled={switchingAccount}
                    value={currentAccountKey}
                    onChange={(e) => handleAccountChange(e.target.value)}
                    className="bg-transparent text-xs font-medium text-white focus:outline-none"
                  >
                    {accounts.map((acc) => (
                      <option
                        key={`${acc.workspaceId}::${acc.userId}`}
                        value={`${acc.workspaceId}::${acc.userId}`}
                        className="bg-[#0F1E36] text-white"
                      >
                        {acc.workspaceName} — {acc.fullName} ({acc.role})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : null}

            {session && backendMode === "supabase" ? (
              <button
                type="button"
                onClick={handleSupabaseSignOut}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            ) : null}
          </div>
        </div>

        {/* Integration & Environment Readiness Panel */}
        {showIntegrations ? (
          <div className="border-t border-white/10 bg-[#132541] px-4 py-4 sm:px-6">
            <div className="mx-auto grid max-w-7xl gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-[#0F1E36] p-3.5 text-xs">
                <div className="flex items-center gap-2 font-bold text-[#5EEAD4]">
                  <Database className="h-4 w-4" />
                  Database, Auth & Private Storage
                </div>
                <p className="mt-1 text-slate-300">
                  Active:{" "}
                  <strong className="text-white">
                    {backendMode === "supabase"
                      ? "Supabase Postgres (RLS) + Private Storage"
                      : "Local-First SQLite + Private Disk Storage"}
                  </strong>
                </p>
                <p className="mt-1 text-slate-400">
                  Supabase credentials in <code>.env.local</code>:{" "}
                  {integrationStatus.supabaseConfigured ? (
                    <span className="text-[#5EEAD4]">Configured</span>
                  ) : (
                    <span className="text-amber-300">
                      Not configured (set DATA_BACKEND=supabase &amp; URL/keys)
                    </span>
                  )}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0F1E36] p-3.5 text-xs">
                <div className="flex items-center gap-2 font-bold text-[#5EEAD4]">
                  <Cpu className="h-4 w-4" />
                  Structured AI Extraction Engine
                </div>
                <p className="mt-1 text-slate-300">
                  Active:{" "}
                  <strong className="text-white">
                    {aiProvider} ({integrationStatus.activeAiModel})
                  </strong>
                </p>
                <p className="mt-1 text-slate-400">
                  OpenAI key:{" "}
                  {integrationStatus.hasOpenAiKey ? (
                    <span className="text-[#5EEAD4]">Configured</span>
                  ) : (
                    <span className="text-amber-300">Not set</span>
                  )}{" "}
                  • Gemini key:{" "}
                  {integrationStatus.hasGeminiKey ? (
                    <span className="text-[#5EEAD4]">Configured</span>
                  ) : (
                    <span className="text-amber-300">Not set</span>
                  )}
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {/* Four Essential Screens Navigation */}
        {session ? (
          <div className="border-t border-white/10 bg-[#142744]">
            <div className="mx-auto grid max-w-7xl grid-cols-2 gap-2 px-4 py-2.5 sm:grid-cols-4 sm:px-6">
              {navTabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-left transition ${
                      active
                        ? "bg-white text-[#0F1E36] shadow-xs"
                        : "text-slate-200 hover:bg-white/10"
                    }`}
                  >
                    <div
                      className={`mt-0.5 ${
                        active ? "text-[#0F766E]" : "text-[#5EEAD4]"
                      }`}
                    >
                      {tab.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold leading-tight">
                        {tab.title}
                      </div>
                      <div
                        className={`truncate text-[11px] ${
                          active ? "text-slate-600" : "text-slate-300"
                        }`}
                      >
                        {tab.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {!session && backendMode === "supabase" ? (
          <SupabaseAuthScreen
            onAuthenticated={async (payload) => {
              setBackendMode(payload.backendMode);
              setIntegrationStatus(payload.integrationStatus);
              setSession(payload.session);
              setSupabaseWorkspaces(payload.supabaseWorkspaces || []);
              setAiProvider(payload.aiProvider);
              await loadWorkspaceState(null);
            }}
          />
        ) : session ? (
          <>
            {activeTab === "job_setup" ? (
              <JobSetupScreen
                key={`${session.workspace.id}-${job?.id || "new"}-${job?.current_rubric_version || 0}`}
                job={job}
                criteria={criteria}
                role={session.role}
                onSaved={(savedJob, savedCriteria) => {
                  setJob(savedJob);
                  setCriteria(savedCriteria);
                }}
                onGoToUpload={() => setActiveTab("upload_queue")}
              />
            ) : null}

            {activeTab === "upload_queue" ? (
              <UploadQueueScreen
                job={job}
                batches={batches}
                activeBatchId={activeBatchId}
                matrix={effectiveMatrix}
                role={session.role}
                onSelectBatch={(id) => setActiveBatchId(id)}
                onBatchCreated={async (id) => {
                  await loadWorkspaceState(id);
                  await loadBatchMatrix(id);
                }}
                onRefreshBatch={async () => {
                  await loadWorkspaceState(activeBatchId);
                  await loadBatchMatrix(activeBatchId);
                }}
                onGoToReview={() => setActiveTab("review_desk")}
              />
            ) : null}

            {activeTab === "review_desk" ? (
              <ReviewDeskScreen
                matrix={effectiveMatrix}
                onRefreshBatch={() => loadBatchMatrix(activeBatchId)}
                onGoToFinal={() => setActiveTab("final_review")}
              />
            ) : null}

            {activeTab === "final_review" ? (
              <FinalReviewScreen
                key={effectiveMatrix?.batch.id || "no-batch"}
                matrix={effectiveMatrix}
                onRefreshBatch={() => loadBatchMatrix(activeBatchId)}
              />
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}
