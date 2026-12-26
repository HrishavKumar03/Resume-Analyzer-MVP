"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ExternalLink,
  FileText,
  Filter,
  Search,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";
import type { EvidenceItem, EvidenceStatus } from "@/lib/types";
import { DecisionPill, EvidenceStatusPill } from "./StatusPill";
import type { BatchMatrixPayload, ResumeDetailPayload } from "./types";

type FilterMode =
  | "all"
  | "needs_review"
  | "all_found"
  | "ocr_used"
  | "unreviewed";

function HighlightedText({
  text,
  quote,
}: {
  text: string;
  quote: string | null | undefined;
}) {
  if (!quote || quote.trim().length < 6) {
    return <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">{text}</pre>;
  }
  const cleanQuote = quote.trim();
  const idx = text.toLowerCase().indexOf(cleanQuote.toLowerCase());
  if (idx === -1) {
    return <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">{text}</pre>;
  }

  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + cleanQuote.length);
  const after = text.slice(idx + cleanQuote.length);

  return (
    <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
      {before}
      <mark className="rounded bg-[#CCFBF1] px-1 py-0.5 font-semibold text-[#0F766E] ring-1 ring-[#5EEAD4]">
        {match}
      </mark>
      {after}
    </pre>
  );
}

export function ReviewDeskScreen({
  matrix,
  onRefreshBatch,
  onGoToFinal,
}: {
  matrix: BatchMatrixPayload | null;
  onRefreshBatch: () => void;
  onGoToFinal: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [selectedResumeId, setSelectedResumeId] = useState<string | null>(null);
  const [selectedCriterionKey, setSelectedCriterionKey] = useState<
    string | null
  >(null);
  const [detail, setDetail] = useState<ResumeDetailPayload | null>(null);
  const [activePageNum, setActivePageNum] = useState<number>(1);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [statusDrafts, setStatusDrafts] = useState<
    Record<string, EvidenceStatus>
  >({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const effectiveResumeId =
    matrix && matrix.resumes.length > 0
      ? matrix.resumes.some((r) => r.id === selectedResumeId)
        ? selectedResumeId
        : (
            matrix.resumes.find((r) => r.file_status === "ready") ||
            matrix.resumes[0]
          ).id
      : null;

  const loadingDetail = Boolean(
    effectiveResumeId && detail?.resume.id !== effectiveResumeId
  );

  useEffect(() => {
    if (!effectiveResumeId) return;
    let cancelled = false;
    fetch(`/api/resumes/${effectiveResumeId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ResumeDetailPayload | null) => {
        if (cancelled || !data) return;
        setDetail(data);
        const notes: Record<string, string> = {};
        const statuses: Record<string, EvidenceStatus> = {};
        for (const ev of data.evidence) {
          notes[ev.criterion_key] = ev.reviewer_note || "";
          statuses[ev.criterion_key] = ev.effective_status;
        }
        setNoteDrafts(notes);
        setStatusDrafts(statuses);

        // Jump to cited page if a criterion was clicked
        if (selectedCriterionKey) {
          const ev = data.evidence.find(
            (e) => e.criterion_key === selectedCriterionKey
          );
          const matchedPage = data.pages.find(
            (p) =>
              ev?.page_or_section &&
              p.section_label.toLowerCase() ===
                ev.page_or_section.toLowerCase()
          );
          if (matchedPage) setActivePageNum(matchedPage.page_number);
        } else if (data.pages.length > 0) {
          setActivePageNum(data.pages[0].page_number);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveResumeId, selectedCriterionKey]);

  const filteredResumes = useMemo(() => {
    if (!matrix) return [];
    const query = search.trim().toLowerCase();

    return matrix.resumes.filter((r) => {
      const evMap = matrix.evidenceByResume[r.id] || {};
      const evList = Object.values(evMap);
      const review = matrix.reviewsByResume[r.id];

      if (filterMode === "needs_review") {
        const hasUnclear = evList.some(
          (e) => e.effective_status === "unclear"
        );
        if (!hasUnclear && r.file_status !== "needs_ocr") return false;
      } else if (filterMode === "all_found") {
        const allMustFound = matrix.criteria
          .filter((c) => c.priority === "must_have")
          .every((c) => evMap[c.criterion_key]?.effective_status === "found");
        if (!allMustFound) return false;
      } else if (filterMode === "ocr_used") {
        if (!r.needs_ocr) return false;
      } else if (filterMode === "unreviewed") {
        if (review) return false;
      }

      if (query) {
        const matchLabel = r.display_label.toLowerCase().includes(query);
        const matchFile = r.original_filename.toLowerCase().includes(query);
        const matchQuote = evList.some((e) =>
          (e.quote || "").toLowerCase().includes(query)
        );
        return matchLabel || matchFile || matchQuote;
      }
      return true;
    });
  }, [matrix, search, filterMode]);

  async function saveHumanEdit(ev: EvidenceItem) {
    if (!detail) return;
    setSavingKey(ev.criterion_key);
    setSaveFeedback(null);
    try {
      const res = await fetch(`/api/resumes/${detail.resume.id}/evidence`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          criterion_key: ev.criterion_key,
          effective_status: statusDrafts[ev.criterion_key],
          reviewer_note: noteDrafts[ev.criterion_key] || null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                evidence: prev.evidence.map((item) =>
                  item.criterion_key === ev.criterion_key
                    ? data.evidence
                    : item
                ),
              }
            : prev
        );
        setSaveFeedback(`Saved human review note for "${ev.criterion_key}".`);
        onRefreshBatch();
      }
    } finally {
      setSavingKey(null);
    }
  }

  if (!matrix) {
    return (
      <div className="rounded-2xl border border-[#E4E1D8] bg-white p-8 text-center text-sm text-slate-600">
        Create and upload a batch in the <strong>Upload queue</strong> first to
        inspect extracted evidence.
      </div>
    );
  }

  const activeCriterionEvidence: EvidenceItem | undefined = detail?.evidence.find(
    (e) =>
      selectedCriterionKey
        ? e.criterion_key === selectedCriterionKey
        : Boolean(e.quote)
  );
  const currentPage =
    detail?.pages.find((p) => p.page_number === activePageNum) ||
    detail?.pages[0];

  const pct =
    matrix.progress.total > 0
      ? Math.round((matrix.progress.ready / matrix.progress.total) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Header matching Page 3 UI Blueprint */}
      <div className="rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F766E]">
              03 • Review Desk (Evidence Matrix & Source Viewer)
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h2 className="text-2xl font-bold text-[#0F1E36]">
                {matrix.job.title}
              </h2>
              <span className="rounded-full bg-[#E6F6F2] px-3 py-1 text-xs font-semibold text-[#0F766E]">
                Review in progress • Rubric v{matrix.batch.rubric_version}
              </span>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Batch: {matrix.progress.total} resumes | {matrix.progress.ready}{" "}
              ready | {matrix.progress.failed} failed |{" "}
              {matrix.progress.needs_ocr} OCR
            </p>
          </div>

          <button
            type="button"
            onClick={onGoToFinal}
            className="rounded-lg bg-[#0F1E36] px-4 py-2 text-sm font-semibold text-white hover:bg-[#192F52]"
          >
            Record Decisions & Export →
          </button>
        </div>

        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-[#0F766E] transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Anti-bias & no-auto-reject disclaimer from Page 5 */}
        <div className="mt-4 rounded-xl border border-[#99DFD0] bg-[#E6F6F2] px-4 py-2.5 text-xs text-[#0F1E36]">
          <strong>Evidence first. Decisions stay human.</strong> “Not found”
          means no evidence in this resume, not that the person lacks a skill.
          “Needs review” covers ambiguous dates, scans, unverified quotes, or
          contradictory text. No candidate is automatically rejected.
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#E4E1D8] bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by candidate label, filename, or quoted text..."
            className="w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] py-2 pr-3 pl-9 text-sm focus:border-[#0F766E] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Filter className="mr-1 h-4 w-4 text-slate-400" />
          {(
            [
              ["all", "All"],
              ["needs_review", "Needs review"],
              ["all_found", "Must-haves found"],
              ["ocr_used", "OCR scans"],
              ["unreviewed", "Unreviewed"],
            ] as Array<[FilterMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilterMode(mode)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filterMode === mode
                  ? "bg-[#0F1E36] text-white"
                  : "bg-[#FAF9F6] text-slate-600 hover:bg-[#F2F0EA]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Candidate Evidence Matrix */}
      <div className="rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold text-[#0F1E36]">
            Candidate evidence matrix ({filteredResumes.length})
          </h3>
          <span className="text-xs text-slate-500">
            Click any cell or “Open source” to inspect verbatim quote & page
          </span>
        </div>

        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-[#E4E1D8] text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2.5 pr-3">Candidate</th>
                {matrix.criteria.map((c) => (
                  <th key={c.criterion_key} className="py-2.5 px-3">
                    {c.label}
                  </th>
                ))}
                <th className="py-2.5 px-3">Human Decision</th>
                <th className="py-2.5 pl-3 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EDE5]">
              {filteredResumes.map((r) => {
                const evMap = matrix.evidenceByResume[r.id] || {};
                const review = matrix.reviewsByResume[r.id];
                const isSelected = r.id === effectiveResumeId;

                return (
                  <tr
                    key={r.id}
                    className={`transition ${
                      isSelected ? "bg-[#F0FAF7]" : "hover:bg-[#FAF9F6]"
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-semibold text-[#0F1E36]">
                      <div>{r.display_label}</div>
                      <div className="font-mono text-[11px] font-normal text-slate-500">
                        {r.original_filename}
                      </div>
                    </td>
                    {matrix.criteria.map((c) => {
                      const ev = evMap[c.criterion_key];
                      return (
                        <td key={c.criterion_key} className="py-2.5 px-3">
                          {ev ? (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedResumeId(r.id);
                                setSelectedCriterionKey(c.criterion_key);
                              }}
                              className="text-left transition hover:opacity-80"
                            >
                              <EvidenceStatusPill
                                status={ev.effective_status}
                                overridden={
                                  ev.effective_status !== ev.ai_status ||
                                  Boolean(ev.reviewer_note)
                                }
                              />
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">
                              {r.file_status}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 px-3">
                      {review ? (
                        <DecisionPill decision={review.decision} />
                      ) : (
                        <span className="text-xs text-slate-400">Pending</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedResumeId(r.id);
                          setSelectedCriterionKey(null);
                        }}
                        className="text-xs font-semibold text-[#0F766E] hover:underline"
                      >
                        Open source
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Candidate Evidence & Source Viewer */}
      {detail ? (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Evidence Cards & Human Overrides */}
          <div className="space-y-4 rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs lg:col-span-6">
            <div className="flex items-center justify-between border-b border-[#E4E1D8] pb-3">
              <div>
                <h3 className="text-base font-bold text-[#0F1E36]">
                  Evidence: {detail.resume.display_label}
                </h3>
                <p className="font-mono text-xs text-slate-500">
                  {detail.resume.original_filename} • {detail.pages.length}{" "}
                  page/section(s)
                </p>
              </div>
              <a
                href={detail.signedFileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#0F1E36] hover:bg-[#F2F0EA]"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#0F766E]" />
                Original file
              </a>
            </div>

            {saveFeedback ? (
              <div className="rounded-lg border border-[#99DFD0] bg-[#E6F6F2] px-3 py-2 text-xs text-[#0F766E]">
                {saveFeedback}
              </div>
            ) : null}

            <div className="space-y-3">
              {detail.criteria.map((c) => {
                const ev = detail.evidence.find(
                  (item) => item.criterion_key === c.criterion_key
                );
                if (!ev) return null;

                const isActive = selectedCriterionKey === c.criterion_key;

                return (
                  <div
                    key={c.criterion_key}
                    onClick={() => {
                      setSelectedCriterionKey(c.criterion_key);
                      const matched = detail.pages.find(
                        (p) =>
                          ev.page_or_section &&
                          p.section_label.toLowerCase() ===
                            ev.page_or_section.toLowerCase()
                      );
                      if (matched) setActivePageNum(matched.page_number);
                    }}
                    className={`cursor-pointer rounded-xl border p-4 transition ${
                      isActive
                        ? "border-[#0F766E] bg-[#F4FBF9]"
                        : "border-[#E4E1D8] bg-[#FAF9F6] hover:border-[#B9B4A8]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-[#0F1E36]">
                        {c.label}
                      </div>
                      <div className="flex items-center gap-2">
                        <EvidenceStatusPill
                          status={ev.effective_status}
                          overridden={
                            ev.effective_status !== ev.ai_status ||
                            Boolean(ev.reviewer_note)
                          }
                        />
                        {ev.quote_verified ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E]">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Check source
                          </span>
                        )}
                      </div>
                    </div>

                    {ev.quote ? (
                      <div className="mt-2.5 rounded-lg border border-[#BCE8DE] bg-[#E6F6F2] p-3 text-xs text-[#0F1E36]">
                        <div className="font-semibold text-[#0F766E]">
                          Evidence: {detail.resume.display_label} /{" "}
                          {detail.resume.original_filename} /{" "}
                          {ev.page_or_section || "page 1"}
                        </div>
                        <p className="mt-1 italic">“{ev.quote}”</p>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">
                        {ev.verification_reason ||
                          "No relevant extractable text in source."}
                      </p>
                    )}

                    {/* Human Correction Controls */}
                    <div
                      className="mt-3 grid gap-2 border-t border-[#E4E1D8] pt-3 sm:grid-cols-12"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="sm:col-span-4">
                        <label className="block text-[10px] font-semibold uppercase text-slate-500">
                          Human Status
                        </label>
                        <select
                          value={
                            statusDrafts[c.criterion_key] || ev.effective_status
                          }
                          onChange={(e) =>
                            setStatusDrafts((prev) => ({
                              ...prev,
                              [c.criterion_key]: e.target
                                .value as EvidenceStatus,
                            }))
                          }
                          className="mt-1 w-full rounded border border-[#E4E1D8] bg-white px-2 py-1 text-xs"
                        >
                          <option value="found">Found</option>
                          <option value="unclear">Needs review</option>
                          <option value="not_found">Not found</option>
                        </select>
                        <div className="mt-1 text-[10px] text-slate-400">
                          AI extracted: {ev.ai_status}
                        </div>
                      </div>

                      <div className="sm:col-span-6">
                        <label className="block text-[10px] font-semibold uppercase text-slate-500">
                          Reviewer Note
                        </label>
                        <input
                          type="text"
                          value={noteDrafts[c.criterion_key] ?? ""}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({
                              ...prev,
                              [c.criterion_key]: e.target.value,
                            }))
                          }
                          placeholder="Clarify dates, scan, or follow-up question..."
                          className="mt-1 w-full rounded border border-[#E4E1D8] bg-white px-2.5 py-1 text-xs"
                        />
                      </div>

                      <div className="flex items-end sm:col-span-2">
                        <button
                          type="button"
                          disabled={savingKey === c.criterion_key}
                          onClick={() => saveHumanEdit(ev)}
                          className="inline-flex w-full items-center justify-center gap-1 rounded bg-[#0F1E36] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#192F52] disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Source Text Viewer */}
          <div className="flex flex-col rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E1D8] pb-3">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#0F766E]" />
                <h3 className="text-base font-bold text-[#0F1E36]">
                  Source text viewer
                </h3>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {detail.pages.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActivePageNum(p.page_number)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      p.page_number === (currentPage?.page_number ?? 1)
                        ? "bg-[#0F766E] text-white"
                        : "bg-[#FAF9F6] text-slate-600 hover:bg-[#F2F0EA]"
                    }`}
                  >
                    {p.section_label}
                    {p.ocr_used ? " (OCR)" : ""}
                  </button>
                ))}
              </div>
            </div>

            {loadingDetail ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Loading source pages...
              </div>
            ) : currentPage ? (
              <div className="mt-4 flex-1 space-y-3">
                {currentPage.ocr_used ? (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
                    OCR fallback ran on this page
                    {currentPage.ocr_confidence !== null
                      ? ` (confidence: ${currentPage.ocr_confidence.toFixed(0)}%)`
                      : ""}
                    . Verify scanned characters against the original PDF.
                  </div>
                ) : null}

                <div className="max-h-[540px] overflow-auto rounded-xl border border-[#E4E1D8] bg-[#FAF9F6] p-4">
                  <HighlightedText
                    text={
                      currentPage.extracted_text ||
                      "(No extractable text on this page)"
                    }
                    quote={activeCriterionEvidence?.quote}
                  />
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-sm text-slate-500">
                No extracted pages stored for this file.
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
