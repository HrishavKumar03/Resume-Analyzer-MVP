import { z } from "zod";

export type Role = "recruiter" | "reviewer";
export type JobStatus = "draft" | "approved" | "reviewing" | "completed";
export type CriterionPriority = "must_have" | "preferred";
export type FileStatus =
  | "queued"
  | "parsing"
  | "ocr"
  | "extracting"
  | "ready"
  | "failed"
  | "needs_ocr";
export type TaskStatus = "queued" | "leased" | "completed" | "failed";
export type EvidenceStatus = "found" | "not_found" | "unclear";
export type ReviewDecision = "shortlist" | "hold" | "needs_follow_up";

export const EvidenceSourceSchema = z.object({
  resume_id: z.string().min(1),
  page_or_section: z.string().min(1),
  quote: z.string().min(1),
});

// Strict contract matching Page 5 of the Resume Analyzer specification:
// criterion_id, status: found | not_found | unclear, source: { resume_id, page_or_section, quote }, reviewer_note: null
export const EvidenceContractItemSchema = z.object({
  criterion_id: z.string().min(1),
  status: z.enum(["found", "not_found", "unclear"]),
  source: EvidenceSourceSchema.nullable(),
  reviewer_note: z.null(),
});

export const EvidenceContractBatchSchema = z.object({
  items: z.array(EvidenceContractItemSchema),
});

export type EvidenceContractItem = z.infer<typeof EvidenceContractItemSchema>;

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  retention_days: number;
  created_at: string;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  created_at: string;
}

export interface WorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;
  role: Role;
  created_at: string;
}

export interface SessionContext {
  user: User;
  workspace: Workspace;
  role: Role;
}

export interface Job {
  id: string;
  workspace_id: string;
  title: string;
  description: string;
  status: JobStatus;
  current_rubric_version: number;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobCriterion {
  id: string;
  workspace_id: string;
  job_id: string;
  rubric_version: number;
  criterion_key: string;
  label: string;
  description: string;
  priority: CriterionPriority;
  keywords: string[];
  is_approved: boolean;
  created_at: string;
}

export interface Batch {
  id: string;
  workspace_id: string;
  job_id: string;
  rubric_version: number;
  name: string;
  max_files: number;
  created_by: string;
  created_at: string;
}

export interface ResumeRecord {
  id: string;
  workspace_id: string;
  batch_id: string;
  job_id: string;
  rubric_version: number;
  display_label: string;
  original_filename: string;
  mime_type: string;
  byte_size: number;
  content_hash: string;
  storage_key: string;
  file_status: FileStatus;
  needs_ocr: boolean;
  ocr_pages: number;
  page_count: number;
  cached_from_resume_id: string | null;
  error_message: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResumePage {
  id: string;
  workspace_id: string;
  resume_id: string;
  page_number: number;
  section_label: string;
  extracted_text: string;
  ocr_used: boolean;
  ocr_confidence: number | null;
  created_at: string;
}

export interface ProcessingTask {
  id: string;
  workspace_id: string;
  batch_id: string;
  resume_id: string;
  rubric_version: number;
  task_status: TaskStatus;
  attempts: number;
  max_attempts: number;
  lease_owner: string | null;
  lease_expires_at: string | null;
  next_run_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvidenceItem {
  id: string;
  workspace_id: string;
  resume_id: string;
  job_id: string;
  rubric_version: number;
  criterion_key: string;
  ai_status: EvidenceStatus;
  effective_status: EvidenceStatus;
  page_or_section: string | null;
  quote: string | null;
  quote_verified: boolean;
  verification_reason: string | null;
  reviewer_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  model_version: string;
  created_at: string;
  updated_at: string;
}

export interface ReviewRecord {
  id: string;
  workspace_id: string;
  resume_id: string;
  job_id: string;
  rubric_version: number;
  reviewer_id: string;
  decision: ReviewDecision;
  reason: string;
  approved_for_export: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuditEvent {
  id: string;
  workspace_id: string;
  actor_user_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface UsageLog {
  id: string;
  workspace_id: string;
  batch_id: string;
  resume_id: string;
  rubric_version: number;
  model_version: string;
  ocr_pages: number;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
  cache_hit: boolean;
  duration_ms: number;
  created_at: string;
}

export interface BatchProgressSummary {
  total: number;
  ready: number;
  queued: number;
  processing: number;
  failed: number;
  needs_ocr: number;
  cached_hits: number;
}

export interface BatchCostSummary {
  total_files: number;
  ocr_pages: number;
  input_tokens: number;
  output_tokens: number;
  cache_hits: number;
  ocr_cost_usd: number;
  token_cost_usd: number;
  storage_cost_usd: number;
  total_cost_usd: number;
  avg_duration_ms: number;
}
