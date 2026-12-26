-- ============================================================================
-- Resume Analyzer MVP: Multi-Tenant Row Level Security (RLS)
-- Uses private schema SECURITY DEFINER helpers + least-privilege grants
-- + explicit TO authenticated per-operation policies.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.is_workspace_member(target_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members m
    WHERE m.workspace_id = target_workspace_id
      AND m.user_id = (SELECT auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION private.is_workspace_recruiter(target_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members m
    WHERE m.workspace_id = target_workspace_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = 'recruiter'
  );
$$;

REVOKE ALL ON FUNCTION private.is_workspace_member(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_workspace_recruiter(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_workspace_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_workspace_recruiter(UUID) TO authenticated;

-- Enable RLS on every table
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resumes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resume_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processing_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_logs ENABLE ROW LEVEL SECURITY;

-- Revoke broad defaults and grant least-privilege operations to authenticated only
REVOKE ALL ON TABLE
  public.workspaces,
  public.workspace_members,
  public.jobs,
  public.job_criteria,
  public.batches,
  public.resumes,
  public.resume_pages,
  public.processing_tasks,
  public.evidence_items,
  public.reviews,
  public.audit_events,
  public.usage_logs
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.workspaces, public.workspace_members, public.resume_pages, public.usage_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.jobs, public.job_criteria, public.batches, public.resumes, public.reviews TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.processing_tasks, public.evidence_items TO authenticated;
GRANT SELECT, INSERT ON TABLE public.audit_events TO authenticated;

-- Workspaces & members
CREATE POLICY "workspaces_member_select" ON public.workspaces
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(id)));

CREATE POLICY "members_workspace_select" ON public.workspace_members
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));

-- Jobs
CREATE POLICY "jobs_member_select" ON public.jobs
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "jobs_recruiter_insert" ON public.jobs
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "jobs_recruiter_update" ON public.jobs
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)))
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "jobs_recruiter_delete" ON public.jobs
  FOR DELETE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)));

-- Job criteria
CREATE POLICY "criteria_member_select" ON public.job_criteria
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "criteria_recruiter_insert" ON public.job_criteria
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "criteria_recruiter_update" ON public.job_criteria
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)))
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "criteria_recruiter_delete" ON public.job_criteria
  FOR DELETE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)));

-- Batches
CREATE POLICY "batches_member_select" ON public.batches
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "batches_recruiter_insert" ON public.batches
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "batches_recruiter_update" ON public.batches
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)))
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "batches_recruiter_delete" ON public.batches
  FOR DELETE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)));

-- Resumes
CREATE POLICY "resumes_member_select" ON public.resumes
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "resumes_recruiter_insert" ON public.resumes
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "resumes_recruiter_update" ON public.resumes
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)))
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "resumes_recruiter_delete" ON public.resumes
  FOR DELETE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)));

-- Resume derived pages (read-only for authenticated members; worker writes via service_role)
CREATE POLICY "resume_pages_member_select" ON public.resume_pages
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));

-- Processing tasks (members read status; recruiters can enqueue/re-queue failed tasks)
CREATE POLICY "tasks_member_select" ON public.processing_tasks
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "tasks_recruiter_insert" ON public.processing_tasks
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));
CREATE POLICY "tasks_recruiter_update" ON public.processing_tasks
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_workspace_recruiter(workspace_id)))
  WITH CHECK ((SELECT private.is_workspace_recruiter(workspace_id)));

-- Evidence items (any workspace member reads & adds human status overrides/notes)
CREATE POLICY "evidence_member_select" ON public.evidence_items
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "evidence_member_update" ON public.evidence_items
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)))
  WITH CHECK ((SELECT private.is_workspace_member(workspace_id)));

-- Reviews (human decisions & export flags)
CREATE POLICY "reviews_member_select" ON public.reviews
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "reviews_member_insert" ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "reviews_member_update" ON public.reviews
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)))
  WITH CHECK ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "reviews_member_delete" ON public.reviews
  FOR DELETE TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));

-- Audit events & usage logs
CREATE POLICY "audit_member_select" ON public.audit_events
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
CREATE POLICY "audit_member_insert" ON public.audit_events
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.is_workspace_member(workspace_id))
    AND actor_user_id = (SELECT auth.uid())
  );

CREATE POLICY "usage_member_select" ON public.usage_logs
  FOR SELECT TO authenticated
  USING ((SELECT private.is_workspace_member(workspace_id)));
