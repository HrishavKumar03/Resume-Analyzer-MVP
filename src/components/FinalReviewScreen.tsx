"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  Coins,
  Download,
  History,
} from "lucide-react";
import type { ReviewDecision } from "@/lib/types";
import { DecisionPill } from "./StatusPill";
import type { BatchMatrixPayload } from "./types";

export function FinalReviewScreen({
  matrix,
  onRefreshBatch,
}: {
  matrix: BatchMatrixPayload | null;
  onRefreshBatch: () => void;
}) {
  const defaultResumeId = matrix
    ? matrix.resumes.find((r) => r.file_status === "ready")?.id ||
      matrix.resumes[0]?.id ||
      ""
    : "";

  const [selectedResumeId, setSelectedResumeId] = useState<string>(defaultResumeId);
  const effectiveResumeId =
    matrix && matrix.resumes.some((r) => r.id === selectedResumeId)
      ? selectedResumeId
      : defaultResumeId;

  const initialExisting =
    matrix && effectiveResumeId
      ? matrix.reviewsByResume[effectiveResumeId]
      : undefined;

  const [decision, setDecision] = useState<ReviewDecision>(
    initialExisting?.decision || "shortlist"
  );
  const [reason, setReason] = useState(initialExisting?.reason || "");
  const [approvedForExport, setApprovedForExport] = useState(
    initialExisting?.approved_for_export ?? true
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!matrix) {
    return (
      <div className="rounded-2xl border border-[#E4E1D8] bg-white p-8 text-center text-sm text-slate-600">
        Select or process a batch first to record human decisions and export
        approved review notes.
      </div>
    );
  }

  function handleCandidateChange(nextId: string) {
    setSelectedResumeId(nextId);
    setError(null);
    setFeedback(null);
    const existing = matrix?.reviewsByResume[nextId];
    if (existing) {
      setDecision(existing.decision);
      setReason(existing.reason);
      setApprovedForExport(existing.approved_for_export);
    } else {
      setDecision("shortlist");
      setReason("");
      setApprovedForExport(true);
    }
  }

  const reviewedEntries = matrix.resumes
    .map((r) => ({
      resume: r,
      review: matrix.reviewsByResume[r.id],
    }))
    .filter((entry) => Boolean(entry.review));

  const approvedCount = reviewedEntries.filter(
    (e) => e.review?.approved_for_export
  ).length;

  async function handleSaveDecision(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveResumeId) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/resumes/${effectiveResumeId}/review`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          reason,
          approved_for_export: approvedForExport,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save human review decision.");
        return;
      }
      setFeedback("Human hiring decision and audit event saved.");
      onRefreshBatch();
    } finally {
      setSaving(false);
    }
  }

  const cost = matrix.costSummary;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F766E]">
            04 • Final Review, Shortlist & Export
          </p>
          <h2 className="text-2xl font-bold text-[#0F1E36]">
            Human decisions & approved notes export
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Recruiters record explicit decisions with reasons. CSV export includes
            only human-approved review notes.
          </p>
        </div>

        <a
          href={`/api/batches/${matrix.batch.id}/export`}
          className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0D625B]"
        >
          <Download className="h-4 w-4" />
          Export Approved Notes CSV ({approvedCount})
        </a>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Human Decision Form */}
        <form
          onSubmit={handleSaveDecision}
          className="space-y-4 rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs lg:col-span-5"
        >
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-[#0F766E]" />
            <h3 className="text-base font-bold text-[#0F1E36]">
              Record Human Decision
            </h3>
          </div>

          {error ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
              {error}
            </div>
          ) : null}
          {feedback ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-[#99DFD0] bg-[#E6F6F2] px-3 py-2 text-xs text-[#0F766E]">
              <CheckCircle2 className="h-4 w-4" />
              {feedback}
            </div>
          ) : null}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Candidate
            </label>
            <select
              value={effectiveResumeId}
              onChange={(e) => handleCandidateChange(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2 text-sm"
            >
              {matrix.resumes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.display_label} — {r.original_filename}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Human Decision (No Auto-Reject)
            </label>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  ["shortlist", "Shortlist"],
                  ["needs_follow_up", "Needs follow-up"],
                  ["hold", "Hold"],
                ] as Array<[ReviewDecision, string]>
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDecision(val)}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    decision === val
                      ? "border-[#0F766E] bg-[#E6F6F2] text-[#0F766E]"
                      : "border-[#E4E1D8] bg-[#FAF9F6] text-slate-700 hover:bg-[#F2F0EA]"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Required Human Reason
            </label>
            <textarea
              rows={4}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why based on verified evidence and human review..."
              className="mt-1.5 w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={approvedForExport}
              onChange={(e) => setApprovedForExport(e.target.checked)}
              className="rounded border-slate-300 text-[#0F766E]"
            />
            Approve review notes for CSV shortlist export
          </label>

          <button
            type="submit"
            disabled={saving || !effectiveResumeId}
            className="w-full rounded-lg bg-[#0F1E36] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#192F52] disabled:opacity-50"
          >
            {saving ? "Recording..." : "Save Human Decision & Audit"}
          </button>
        </form>

        {/* Approved Shortlist & Cost Model */}
        <div className="space-y-6 lg:col-span-7">
          <div className="rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs">
            <h3 className="text-base font-bold text-[#0F1E36]">
              Reviewed Candidates & Chosen Shortlist ({reviewedEntries.length})
            </h3>
            <div className="mt-3 max-h-72 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E4E1D8] text-xs font-semibold uppercase text-slate-500">
                    <th className="py-2 pr-3">Candidate</th>
                    <th className="py-2 px-3">Decision</th>
                    <th className="py-2 px-3">Human Reason</th>
                    <th className="py-2 pl-3 text-right">Export</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EDE5]">
                  {reviewedEntries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-6 text-center text-xs text-slate-500"
                      >
                        No human decisions recorded yet for this batch.
                      </td>
                    </tr>
                  ) : (
                    reviewedEntries.map(({ resume, review }) => (
                      <tr key={resume.id} className="hover:bg-[#FAF9F6]">
                        <td className="py-2.5 pr-3 font-semibold text-[#0F1E36]">
                          {resume.display_label}
                        </td>
                        <td className="py-2.5 px-3">
                          {review ? (
                            <DecisionPill decision={review.decision} />
                          ) : null}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600">
                          {review?.reason}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-xs font-semibold">
                          {review?.approved_for_export ? (
                            <span className="text-[#0F766E]">Approved</span>
                          ) : (
                            <span className="text-slate-400">Excluded</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cost Model Card matching Page 8 */}
          <div className="rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs">
            <div className="flex items-center gap-2">
              <Coins className="h-5 w-5 text-[#0F766E]" />
              <h3 className="text-base font-bold text-[#0F1E36]">
                Batch Cost & Performance Telemetry
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Batch cost = OCR pages × rate + input tokens × rate + output
              tokens × rate + allocated storage. Cached by workspace + content
              hash + rubric version.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[#FAF9F6] p-3">
                <div className="text-[11px] uppercase text-slate-500">
                  OCR Pages
                </div>
                <div className="mt-1 text-lg font-bold text-[#0F1E36]">
                  {cost.ocr_pages}
                </div>
              </div>
              <div className="rounded-xl bg-[#FAF9F6] p-3">
                <div className="text-[11px] uppercase text-slate-500">
                  Tokens (In/Out)
                </div>
                <div className="mt-1 text-sm font-bold text-[#0F1E36]">
                  {cost.input_tokens.toLocaleString()} /{" "}
                  {cost.output_tokens.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl bg-[#FAF9F6] p-3">
                <div className="text-[11px] uppercase text-slate-500">
                  Cache Hits
                </div>
                <div className="mt-1 text-lg font-bold text-[#0F766E]">
                  {cost.cache_hits}
                </div>
              </div>
              <div className="rounded-xl bg-[#E6F6F2] p-3">
                <div className="text-[11px] uppercase text-[#0F766E]">
                  Est. Batch Cost
                </div>
                <div className="mt-1 text-lg font-bold text-[#0F766E]">
                  ${cost.total_cost_usd.toFixed(4)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Audit Trail */}
      <div className="rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[#0F766E]" />
          <h3 className="text-base font-bold text-[#0F1E36]">
            Workspace Audit Log (Minimal Non-PII Metadata)
          </h3>
        </div>
        <div className="mt-3 max-h-56 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E1D8] font-semibold uppercase text-slate-500">
                <th className="py-2 pr-3">Timestamp</th>
                <th className="py-2 px-3">Actor</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 pl-3">Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EDE5]">
              {matrix.auditEvents.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2 pr-3 font-mono text-slate-500">
                    {ev.created_at}
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-700">
                    {ev.actor_user_id}
                  </td>
                  <td className="py-2 px-3 font-semibold text-[#0F1E36]">
                    {ev.action}
                  </td>
                  <td className="py-2 pl-3 font-mono text-slate-600">
                    {JSON.stringify(ev.metadata)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
