"use client";

import React, { useRef, useState } from "react";
import {
  AlertTriangle,
  FileUp,
  FolderPlus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Job, Role } from "@/lib/types";
import { FileStatusPill } from "./StatusPill";
import type { BatchListItem, BatchMatrixPayload } from "./types";

export function UploadQueueScreen({
  job,
  batches,
  activeBatchId,
  matrix,
  role,
  onSelectBatch,
  onBatchCreated,
  onRefreshBatch,
  onGoToReview,
}: {
  job: Job | null;
  batches: BatchListItem[];
  activeBatchId: string | null;
  matrix: BatchMatrixPayload | null;
  role: Role;
  onSelectBatch: (batchId: string) => void;
  onBatchCreated: (batchId: string) => void;
  onRefreshBatch: () => void;
  onGoToReview: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [batchName, setBatchName] = useState(
    `Staging Batch (${new Date().toISOString().slice(0, 10)})`
  );
  const [includeCorrupt, setIncludeCorrupt] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "info" | "error";
    message: string;
    rejected?: Array<{ filename: string; error: string }>;
  } | null>(null);

  const isRecruiter = role === "recruiter";
  const isJobApproved = Boolean(job && job.status !== "draft");

  async function ensureActiveBatch(): Promise<string | null> {
    if (activeBatchId) return activeBatchId;
    if (!job) {
      setFeedback({ type: "error", message: "Create and approve a job rubric first." });
      return null;
    }
    const res = await fetch("/api/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: job.id, name: batchName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "error", message: data.error || "Failed to create batch." });
      return null;
    }
    onBatchCreated(data.batch.id);
    return data.batch.id;
  }

  async function handleCreateBatch() {
    if (!job) return;
    setBusyAction("creating");
    setFeedback(null);
    try {
      const res = await fetch("/api/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: job.id, name: batchName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", message: data.error || "Failed to create batch." });
        return;
      }
      onBatchCreated(data.batch.id);
      setFeedback({
        type: "info",
        message: `Created batch "${data.batch.name}" pinned to Rubric v${data.batch.rubric_version}.`,
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUploadFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setBusyAction("uploading");
    setFeedback(null);
    try {
      const targetBatchId = await ensureActiveBatch();
      if (!targetBatchId) return;

      const form = new FormData();
      for (const f of files) {
        form.append("files", f);
      }

      const res = await fetch(`/api/batches/${targetBatchId}/upload`, {
        method: "POST",
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", message: data.error || "Upload failed." });
        return;
      }
      const msg = `Queued ${data.uploaded.length} file(s), skipped ${data.duplicates.length} duplicate(s), rejected ${data.rejected.length} invalid file(s).`;
      setFeedback({
        type: data.rejected.length > 0 && data.uploaded.length === 0 ? "error" : "info",
        message: msg,
        rejected: data.rejected,
      });
      onRefreshBatch();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSeedFiftyFictional() {
    setBusyAction("seeding");
    setFeedback(null);
    try {
      const targetBatchId = await ensureActiveBatch();
      if (!targetBatchId) return;

      const res = await fetch(`/api/batches/${targetBatchId}/seed-fictional`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count: 50,
          includeCorruptSample: includeCorrupt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", message: data.error || "Failed to generate fixtures." });
        return;
      }
      setFeedback({
        type: "info",
        message: `Generated and queued ${data.queued} fictional PDF/DOCX/scanned resumes (${data.duplicates} duplicate skipped). Worker is extracting evidence now.`,
      });
      onRefreshBatch();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetry(resumeId?: string) {
    if (!activeBatchId) return;
    setBusyAction(resumeId ? `retry-${resumeId}` : "retry-all");
    try {
      const res = await fetch(`/api/batches/${activeBatchId}/retry-failed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(resumeId ? { resumeId } : {}),
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          type: "info",
          message: `Re-queued ${data.retriedCount} failed/OCR item(s).`,
        });
        onRefreshBatch();
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteResume(resumeId: string, label: string) {
    setBusyAction(`del-${resumeId}`);
    try {
      const res = await fetch(`/api/resumes/${resumeId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setFeedback({
          type: "info",
          message: `Deleted "${label}" original private file and all derived page text/evidence.`,
        });
        onRefreshBatch();
      }
    } finally {
      setBusyAction(null);
    }
  }

  const progress = matrix?.progress;
  const pct =
    progress && progress.total > 0
      ? Math.round((progress.ready / progress.total) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F766E]">
            02 • Upload Queue (Up to 50 Resumes)
          </p>
          <h2 className="text-2xl font-bold text-[#0F1E36]">
            {matrix?.batch.name || "Select or create a resume batch"}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Accepts PDF and DOCX up to 5 MB per file. Validates signatures,
            caches by SHA-256 content hash, and runs durable parse/OCR/AI tasks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {batches.length > 0 ? (
            <select
              value={activeBatchId || ""}
              onChange={(e) => onSelectBatch(e.target.value)}
              className="rounded-lg border border-[#E4E1D8] bg-white px-3 py-2 text-sm font-medium text-[#0F1E36]"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} (v{b.rubric_version} • {b.progress.total}/50)
                </option>
              ))}
            </select>
          ) : null}

          {matrix && matrix.resumes.length > 0 ? (
            <button
              type="button"
              onClick={onGoToReview}
              className="rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B]"
            >
              Open Review Desk →
            </button>
          ) : null}
        </div>
      </div>

      {!isJobApproved ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Approve the job criteria in <strong>Job setup</strong> before uploading
          a new batch.
        </div>
      ) : null}

      {/* Batch Creation & Staging Generator Controls */}
      {isRecruiter ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs lg:col-span-7">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files?.length) {
                  handleUploadFiles(e.dataTransfer.files);
                }
              }}
              className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition ${
                dragActive
                  ? "border-[#0F766E] bg-[#E6F6F2]"
                  : "border-[#D7D3C8] bg-[#FAF9F6]"
              }`}
            >
              <FileUp className="h-8 w-8 text-[#0F766E]" />
              <p className="mt-2 text-sm font-semibold text-[#0F1E36]">
                Drag & drop up to 50 PDF / DOCX files here
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Max 5 MB per file • Fictional/staging test resumes only
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    handleUploadFiles(e.target.files);
                    e.target.value = "";
                  }
                }}
              />
              <button
                type="button"
                disabled={!isJobApproved || busyAction !== null}
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 rounded-lg bg-[#0F1E36] px-4 py-2 text-sm font-semibold text-white hover:bg-[#192F52] disabled:opacity-50"
              >
                {busyAction === "uploading"
                  ? "Uploading & Validating..."
                  : "Select PDF / DOCX Files"}
              </button>
            </div>
          </div>

          <div className="flex flex-col justify-between space-y-4 rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs lg:col-span-5">
            <div className="space-y-3">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                New Batch Name
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={batchName}
                  onChange={(e) => setBatchName(e.target.value)}
                  className="flex-1 rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!isJobApproved || busyAction !== null}
                  onClick={handleCreateBatch}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E1D8] bg-white px-3 py-2 text-xs font-semibold text-[#0F1E36] hover:bg-[#F2F0EA] disabled:opacity-50"
                >
                  <FolderPlus className="h-4 w-4 text-[#0F766E]" />
                  New Batch
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[#99DFD0] bg-[#E6F6F2] p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-[#0F766E]">
                    Staging 50-File Test Fixture
                  </p>
                  <p className="mt-1 text-xs text-slate-700">
                    Generates 50 labelled fictional resumes (PDFs, DOCX, scanned
                    OCR PDFs, ambiguous dates, and prompt-injection tests).
                  </p>
                </div>
              </div>

              <label className="mt-3 flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={includeCorrupt}
                  onChange={(e) => setIncludeCorrupt(e.target.checked)}
                  className="rounded border-slate-300 text-[#0F766E]"
                />
                Include 1 corrupt PDF fixture (#50) to test failure + retry
              </label>

              <button
                type="button"
                disabled={!isJobApproved || busyAction !== null}
                onClick={handleSeedFiftyFictional}
                className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B] disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                {busyAction === "seeding"
                  ? "Generating 50 Fictional Resumes..."
                  : "Generate & Queue 50 Fictional Resumes"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-900"
              : "border-[#99DFD0] bg-[#E6F6F2] text-[#0F766E]"
          }`}
        >
          <p>{feedback.message}</p>
          {feedback.rejected && feedback.rejected.length > 0 ? (
            <ul className="mt-2 list-disc pl-5 text-xs">
              {feedback.rejected.map((r, i) => (
                <li key={`${r.filename}-${i}`}>
                  <strong>{r.filename}</strong>: {r.error}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* Progress Bar & Queue Table */}
      {matrix ? (
        <div className="rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[#0F1E36]">
              <span className="font-bold">
                Batch: {progress?.total ?? 0} resumes
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-[#0F766E]">
                {progress?.ready ?? 0} ready
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-sky-700">
                {(progress?.queued ?? 0) + (progress?.processing ?? 0)} in queue
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-rose-700">
                {progress?.failed ?? 0} failed
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-amber-700">
                {progress?.needs_ocr ?? 0} OCR used/needed
              </span>
            </div>

            <div className="flex items-center gap-2">
              {isRecruiter &&
              ((progress?.failed ?? 0) > 0 || (progress?.needs_ocr ?? 0) > 0) ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleRetry()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry failed only
                </button>
              ) : null}
              <button
                type="button"
                onClick={onRefreshBatch}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#0F1E36] hover:bg-[#F2F0EA]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
          </div>

          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[#0F766E] transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E4E1D8] text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2.5 pr-3">Candidate</th>
                  <th className="py-2.5 px-3">File</th>
                  <th className="py-2.5 px-3">Size / Hash</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Attempts</th>
                  <th className="py-2.5 px-3">Notes / Error</th>
                  <th className="py-2.5 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EDE5]">
                {matrix.resumes.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="py-8 text-center text-sm text-slate-500"
                    >
                      No resumes uploaded in this batch yet. Upload files or click
                      “Generate & Queue 50 Fictional Resumes”.
                    </td>
                  </tr>
                ) : (
                  matrix.resumes.map((r) => {
                    const task = matrix.tasksByResume[r.id];
                    return (
                      <tr key={r.id} className="hover:bg-[#FAF9F6]">
                        <td className="py-2.5 pr-3 font-semibold text-[#0F1E36]">
                          {r.display_label}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-600">
                          {r.original_filename}
                          {r.needs_ocr ? (
                            <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                              OCR
                            </span>
                          ) : null}
                          {r.cached_from_resume_id ? (
                            <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Cached
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                          {(r.byte_size / 1024).toFixed(1)} KB •{" "}
                          {r.content_hash.slice(0, 8)}
                        </td>
                        <td className="py-2.5 px-3">
                          <FileStatusPill status={r.file_status} />
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600">
                          {task?.attempts ?? 0}/{task?.max_attempts ?? 3}
                        </td>
                        <td className="max-w-xs py-2.5 px-3 text-xs text-slate-600">
                          {r.error_message ? (
                            <span className="inline-flex items-start gap-1 text-rose-700">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{r.error_message}</span>
                            </span>
                          ) : (
                            <span>
                              {r.page_count > 0
                                ? `${r.page_count} page/section(s)`
                                : "Pending"}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {isRecruiter &&
                            (r.file_status === "failed" ||
                              r.file_status === "needs_ocr") ? (
                              <button
                                type="button"
                                onClick={() => handleRetry(r.id)}
                                className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                              >
                                Retry
                              </button>
                            ) : null}
                            {isRecruiter ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleDeleteResume(r.id, r.display_label)
                                }
                                title="Delete original file and derived text"
                                className="rounded border border-transparent p-1 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
