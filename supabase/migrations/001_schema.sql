-- ============================================================================
-- Resume Analyzer MVP: Minimum Multi-Tenant Database Schema (Postgres/Supabase)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Workspaces & Members
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('recruiter', 'reviewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id)
);

-- 2. Jobs & Versioned Criteria
CREATE TABLE IF NOT EXISTS public.jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'reviewing', 'completed')),
  current_rubric_version INTEGER NOT NULL DEFAULT 1,
  approved_by UUID REFERENCES auth.users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.job_criteria (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  criterion_key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('must_have', 'preferred')),
  keywords_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_approved BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_id, rubric_version, criterion_key)
);

-- 3. Batches, Private Resumes & Extracted Pages
CREATE TABLE IF NOT EXISTS public.batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  name TEXT NOT NULL,
  max_files INTEGER NOT NULL DEFAULT 50 CHECK (max_files BETWEEN 1 AND 50),
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.resumes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  display_label TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  content_hash TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  file_status TEXT NOT NULL CHECK (file_status IN ('queued', 'parsing', 'ocr', 'extracting', 'ready', 'failed', 'needs_ocr')),
  needs_ocr BOOLEAN NOT NULL DEFAULT false,
  ocr_pages INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 0,
  cached_from_resume_id UUID REFERENCES public.resumes(id) ON DELETE SET NULL,
  error_message TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, batch_id, content_hash, rubric_version)
);

CREATE TABLE IF NOT EXISTS public.resume_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  resume_id UUID NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  section_label TEXT NOT NULL,
  extracted_text TEXT NOT NULL,
  ocr_used BOOLEAN NOT NULL DEFAULT false,
  ocr_confidence DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (resume_id, page_number)
);

-- 4. Durable Processing Tasks & Evidence Contract
CREATE TABLE IF NOT EXISTS public.processing_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  resume_id UUID NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  task_status TEXT NOT NULL CHECK (task_status IN ('queued', 'leased', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, resume_id, rubric_version)
);

CREATE TABLE IF NOT EXISTS public.evidence_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  resume_id UUID NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  criterion_key TEXT NOT NULL,
  ai_status TEXT NOT NULL CHECK (ai_status IN ('found', 'not_found', 'unclear')),
  effective_status TEXT NOT NULL CHECK (effective_status IN ('found', 'not_found', 'unclear')),
  page_or_section TEXT,
  quote TEXT,
  quote_verified BOOLEAN NOT NULL DEFAULT false,
  verification_reason TEXT,
  reviewer_note TEXT,
  reviewed_by UUID REFERENCES auth.users(id),
  reviewed_at TIMESTAMPTZ,
  model_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, resume_id, rubric_version, criterion_key)
);

-- 5. Human Decisions, Minimal Audit Trail, and Cost Logs
CREATE TABLE IF NOT EXISTS public.reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  resume_id UUID NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  reviewer_id UUID NOT NULL REFERENCES auth.users(id),
  decision TEXT NOT NULL CHECK (decision IN ('shortlist', 'hold', 'needs_follow_up')),
  reason TEXT NOT NULL,
  approved_for_export BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, resume_id, rubric_version)
);

CREATE TABLE IF NOT EXISTS public.audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_user_id UUID NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  resume_id UUID NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  rubric_version INTEGER NOT NULL,
  model_version TEXT NOT NULL,
  ocr_pages INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(10, 6) NOT NULL DEFAULT 0,
  cache_hit BOOLEAN NOT NULL DEFAULT false,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Foreign-key & RLS lookup indexes for fast JOINs and ON DELETE CASCADE
CREATE INDEX IF NOT EXISTS idx_workspace_members_user_id ON public.workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_jobs_workspace_id ON public.jobs(workspace_id);
CREATE INDEX IF NOT EXISTS idx_jobs_approved_by ON public.jobs(approved_by);
CREATE INDEX IF NOT EXISTS idx_job_criteria_workspace_job ON public.job_criteria(workspace_id, job_id, rubric_version);
CREATE INDEX IF NOT EXISTS idx_batches_workspace_job ON public.batches(workspace_id, job_id);
CREATE INDEX IF NOT EXISTS idx_batches_created_by ON public.batches(created_by);
CREATE INDEX IF NOT EXISTS idx_resumes_workspace_batch ON public.resumes(workspace_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_resumes_job_id ON public.resumes(job_id);
CREATE INDEX IF NOT EXISTS idx_resumes_cache_lookup ON public.resumes(workspace_id, content_hash, rubric_version);
CREATE INDEX IF NOT EXISTS idx_resumes_cached_from ON public.resumes(cached_from_resume_id);
CREATE INDEX IF NOT EXISTS idx_resume_pages_workspace_resume ON public.resume_pages(workspace_id, resume_id);
CREATE INDEX IF NOT EXISTS idx_tasks_queue ON public.processing_tasks(task_status, next_run_at, lease_expires_at);
CREATE INDEX IF NOT EXISTS idx_tasks_workspace_batch ON public.processing_tasks(workspace_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_tasks_resume_id ON public.processing_tasks(resume_id);
CREATE INDEX IF NOT EXISTS idx_evidence_resume ON public.evidence_items(workspace_id, resume_id, rubric_version);
CREATE INDEX IF NOT EXISTS idx_evidence_job_id ON public.evidence_items(job_id);
CREATE INDEX IF NOT EXISTS idx_evidence_reviewed_by ON public.evidence_items(reviewed_by);
CREATE INDEX IF NOT EXISTS idx_reviews_workspace_resume ON public.reviews(workspace_id, resume_id, rubric_version);
CREATE INDEX IF NOT EXISTS idx_reviews_job_id ON public.reviews(job_id);
CREATE INDEX IF NOT EXISTS idx_reviews_reviewer_id ON public.reviews(reviewer_id);
CREATE INDEX IF NOT EXISTS idx_audit_workspace ON public.audit_events(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_workspace_batch ON public.usage_logs(workspace_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_usage_resume_id ON public.usage_logs(resume_id);
