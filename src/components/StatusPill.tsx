"use client";

import React from "react";
import type { EvidenceStatus, FileStatus, ReviewDecision } from "@/lib/types";

export function EvidenceStatusPill({
  status,
  overridden,
}: {
  status: EvidenceStatus;
  overridden?: boolean;
}) {
  const styles: Record<EvidenceStatus, string> = {
    found: "bg-[#E6F6F2] text-[#0F766E] border-[#99DFD0]",
    unclear: "bg-amber-50 text-amber-800 border-amber-200",
    not_found: "bg-slate-100 text-slate-600 border-slate-200",
  };
  const labels: Record<EvidenceStatus, string> = {
    found: "Found",
    unclear: "Needs review",
    not_found: "Not found",
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[status]}`}
    >
      <span>{labels[status]}</span>
      {overridden ? (
        <span className="text-[10px] opacity-75" title="Edited by human reviewer">
          • edited
        </span>
      ) : null}
    </span>
  );
}

export function FileStatusPill({ status }: { status: FileStatus }) {
  const styles: Record<FileStatus, string> = {
    queued: "bg-slate-100 text-slate-700 border-slate-200",
    parsing: "bg-sky-50 text-sky-700 border-sky-200",
    ocr: "bg-indigo-50 text-indigo-700 border-indigo-200",
    extracting: "bg-teal-50 text-teal-700 border-teal-200",
    ready: "bg-[#E6F6F2] text-[#0F766E] border-[#99DFD0]",
    failed: "bg-rose-50 text-rose-700 border-rose-200",
    needs_ocr: "bg-amber-50 text-amber-800 border-amber-200",
  };
  const labels: Record<FileStatus, string> = {
    queued: "Queued",
    parsing: "Parsing",
    ocr: "Running OCR",
    extracting: "Extracting",
    ready: "Ready",
    failed: "Failed",
    needs_ocr: "Needs OCR",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}

export function DecisionPill({ decision }: { decision: ReviewDecision }) {
  const styles: Record<ReviewDecision, string> = {
    shortlist: "bg-[#E6F6F2] text-[#0F766E] border-[#99DFD0]",
    hold: "bg-slate-100 text-slate-700 border-slate-200",
    needs_follow_up: "bg-amber-50 text-amber-800 border-amber-200",
  };
  const labels: Record<ReviewDecision, string> = {
    shortlist: "Shortlist",
    hold: "Hold",
    needs_follow_up: "Needs follow-up",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[decision]}`}
    >
      {labels[decision]}
    </span>
  );
}
