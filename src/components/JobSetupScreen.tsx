"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { CriterionPriority, Job, JobCriterion, Role } from "@/lib/types";

interface CriterionDraft {
  criterion_key: string;
  label: string;
  description: string;
  priority: CriterionPriority;
  keywordsText: string;
}

export function JobSetupScreen({
  job,
  criteria,
  role,
  onSaved,
  onGoToUpload,
}: {
  job: Job | null;
  criteria: JobCriterion[];
  role: Role;
  onSaved: (savedJob: Job, savedCriteria: JobCriterion[]) => void;
  onGoToUpload: () => void;
}) {
  const [title, setTitle] = useState(job?.title || "Support Engineer");
  const [description, setDescription] = useState(job?.description || "");
  const [items, setItems] = useState<CriterionDraft[]>(() =>
    criteria.map((c) => ({
      criterion_key: c.criterion_key,
      label: c.label,
      description: c.description,
      priority: c.priority,
      keywordsText: c.keywords.join(", "),
    }))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isRecruiter = role === "recruiter";

  function loadSupportEngineerPreset() {
    setTitle("Support Engineer");
    setDescription(
      `Support Engineer (Staging Fictional Rubric)
We are hiring a Support Engineer to investigate customer incidents, write diagnostic SQL queries, manage escalations in Jira Service Management / Zendesk, maintain customer-facing runbooks and technical documentation, and partner with engineering teams.`
    );
    setItems([
      {
        criterion_key: "sql_troubleshooting",
        label: "SQL troubleshooting",
        description:
          "Evidence of writing SQL queries to investigate support tickets or debug data issues.",
        priority: "must_have",
        keywordsText:
          "sql, postgresql, postgres, mysql, sqlite, select query, sql queries, database queries",
      },
      {
        criterion_key: "ticketing_experience",
        label: "Ticketing experience",
        description:
          "Handling customer or technical support tickets in Jira Service Management, Zendesk, or Freshdesk.",
        priority: "must_have",
        keywordsText:
          "jira, jira service management, zendesk, freshdesk, intercom, ticketing, support tickets, sla",
      },
      {
        criterion_key: "technical_documentation",
        label: "Technical documentation",
        description:
          "Creating runbooks, troubleshooting guides, KB articles, or technical documentation.",
        priority: "preferred",
        keywordsText:
          "documentation, knowledge base, kb articles, runbook, runbooks, sop, confluence, playbook",
      },
      {
        criterion_key: "two_years_support_work",
        label: "2 years support work",
        description:
          "Verifiable 2+ years in technical, application, or customer support roles.",
        priority: "must_have",
        keywordsText:
          "years, support engineer, technical support, application support, customer support",
      },
    ]);
    setNotice("Loaded Support Engineer preset criteria. Click Approve Criteria to lock Rubric v1.");
  }

  function addCriterion() {
    const idx = items.length + 1;
    setItems([
      ...items,
      {
        criterion_key: `criterion_${idx}`,
        label: "",
        description: "",
        priority: "must_have",
        keywordsText: "",
      },
    ]);
  }

  function removeCriterion(index: number) {
    setItems(items.filter((_, idx) => idx !== index));
  }

  function updateItem(index: number, patch: Partial<CriterionDraft>) {
    setItems(
      items.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  }

  async function handleSave(approve: boolean) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job?.id,
          title,
          description,
          approve,
          criteria: items.map((c) => ({
            criterion_key:
              c.criterion_key.trim() ||
              c.label
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .replace(/^_+|_+$/g, ""),
            label: c.label,
            description: c.description,
            priority: c.priority,
            keywords: c.keywordsText
              .split(",")
              .map((k) => k.trim())
              .filter(Boolean),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save rubric.");
        return;
      }
      onSaved(data.job, data.criteria);
      setNotice(
        approve
          ? `Approved Rubric v${data.job.current_rubric_version}. Ready for batch upload.`
          : `Saved draft Rubric v${data.job.current_rubric_version}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save job rubric.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F766E]">
            01 • Job Setup & Criteria Approval
          </p>
          <h2 className="text-2xl font-bold text-[#0F1E36]">
            {job?.title || "Create a vacancy"}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Paste a job description and approve explicit, job-relevant criteria.
            Batches pin to an immutable rubric version.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isRecruiter ? (
            <button
              type="button"
              onClick={loadSupportEngineerPreset}
              className="rounded-lg border border-[#E4E1D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F1E36] hover:bg-[#F2F0EA]"
            >
              Load Support Engineer Preset
            </button>
          ) : null}
          {job ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E4E1D8] bg-white px-3 py-1 text-xs font-semibold text-[#0F1E36]">
              <Lock className="h-3.5 w-3.5 text-[#0F766E]" />
              Rubric v{job.current_rubric_version} •{" "}
              {job.status === "draft" ? "Draft" : "Approved"}
            </span>
          ) : null}
          {job && job.status !== "draft" ? (
            <button
              type="button"
              onClick={onGoToUpload}
              className="rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0D625B]"
            >
              Continue to Upload Queue →
            </button>
          ) : null}
        </div>
      </div>

      {!isRecruiter ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          You are signed in with the <strong>Reviewer</strong> role. Reviewers can
          inspect criteria, verify quotes, and record hiring review notes, while
          only <strong>Recruiters</strong> can edit or approve job rubrics.
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
          <div>{error}</div>
        </div>
      ) : null}

      {notice ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#99DFD0] bg-[#E6F6F2] px-4 py-3 text-sm text-[#0F766E]">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <div>{notice}</div>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-4 rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs lg:col-span-5">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Vacancy Title
            </label>
            <input
              type="text"
              value={title}
              disabled={!isRecruiter}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Support Engineer"
              className="mt-1.5 w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2 text-sm text-[#0F1E36] focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Job Description
            </label>
            <textarea
              rows={11}
              value={description}
              disabled={!isRecruiter}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Paste the job description here..."
              className="mt-1.5 w-full rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-2.5 text-sm leading-relaxed text-[#0F1E36] focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
            />
          </div>

          <div className="rounded-xl border border-[#E4E1D8] bg-[#F8F7F4] p-3.5 text-xs text-slate-600">
            <p className="font-semibold text-[#0F1E36]">
              Privacy & Fairness Gate
            </p>
            <p className="mt-1">
              Criteria mentioning protected or proxy attributes (age, gender,
              ethnicity, religion, marital status, disability, zip code) are
              automatically rejected. Candidate names are masked during extraction.
            </p>
          </div>
        </div>

        <div className="space-y-4 rounded-2xl border border-[#E4E1D8] bg-white p-5 shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-[#0F1E36]">
                Structured Role Criteria
              </h3>
              <p className="text-xs text-slate-500">
                Each criterion produces Found, Not found, or Needs review with an
                exact source quote.
              </p>
            </div>
            {isRecruiter ? (
              <button
                type="button"
                onClick={addCriterion}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E1D8] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#0F1E36] hover:bg-[#F2F0EA]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add criterion
              </button>
            ) : null}
          </div>

          <div className="space-y-3">
            {items.map((item, idx) => (
              <div
                key={`${item.criterion_key}-${idx}`}
                className="rounded-xl border border-[#E4E1D8] bg-[#FAF9F6] p-3.5"
              >
                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-semibold uppercase text-slate-500">
                      Label
                    </label>
                    <input
                      type="text"
                      value={item.label}
                      disabled={!isRecruiter}
                      onChange={(e) => {
                        const label = e.target.value;
                        updateItem(idx, {
                          label,
                          criterion_key: label
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "_")
                            .replace(/^_+|_+$/g, ""),
                        });
                      }}
                      placeholder="e.g., SQL troubleshooting"
                      className="mt-1 w-full rounded-md border border-[#E4E1D8] bg-white px-2.5 py-1.5 text-sm focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold uppercase text-slate-500">
                      Criterion ID
                    </label>
                    <input
                      type="text"
                      value={item.criterion_key}
                      disabled={!isRecruiter}
                      onChange={(e) =>
                        updateItem(idx, { criterion_key: e.target.value })
                      }
                      className="mt-1 w-full rounded-md border border-[#E4E1D8] bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
                    />
                  </div>

                  <div className="sm:col-span-3 flex items-end gap-2">
                    <div className="flex-1">
                      <label className="block text-[11px] font-semibold uppercase text-slate-500">
                        Priority
                      </label>
                      <select
                        value={item.priority}
                        disabled={!isRecruiter}
                        onChange={(e) =>
                          updateItem(idx, {
                            priority: e.target.value as CriterionPriority,
                          })
                        }
                        className="mt-1 w-full rounded-md border border-[#E4E1D8] bg-white px-2 py-1.5 text-xs font-medium focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
                      >
                        <option value="must_have">Must-have</option>
                        <option value="preferred">Preferred</option>
                      </select>
                    </div>
                    {isRecruiter && items.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => removeCriterion(idx)}
                        aria-label="Remove criterion"
                        className="rounded-md border border-transparent p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-500">
                      Evidence requirement
                    </label>
                    <input
                      type="text"
                      value={item.description}
                      disabled={!isRecruiter}
                      onChange={(e) =>
                        updateItem(idx, { description: e.target.value })
                      }
                      placeholder="What counts as verified resume evidence..."
                      className="mt-1 w-full rounded-md border border-[#E4E1D8] bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-500">
                      Grounding keywords (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={item.keywordsText}
                      disabled={!isRecruiter}
                      onChange={(e) =>
                        updateItem(idx, { keywordsText: e.target.value })
                      }
                      placeholder="sql, postgresql, queries..."
                      className="mt-1 w-full rounded-md border border-[#E4E1D8] bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {isRecruiter ? (
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#E4E1D8] pt-4">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(false)}
                className="rounded-lg border border-[#E4E1D8] bg-white px-4 py-2 text-sm font-medium text-[#0F1E36] hover:bg-[#F2F0EA] disabled:opacity-50"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F1E36] px-4 py-2 text-sm font-semibold text-white hover:bg-[#192F52] disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4 text-[#5EEAD4]" />
                {saving ? "Saving..." : "Approve Criteria & Lock Version"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
