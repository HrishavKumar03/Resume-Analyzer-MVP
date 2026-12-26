-- ============================================================================
-- Resume Analyzer MVP: Private Storage Bucket & Atomic Queue Claim Helper
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'resumes-private',
  'resumes-private',
  false,
  5242880,
  ARRAY[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
ON CONFLICT (id) DO NOTHING;

-- Object path convention: <workspace_id>/<batch_id>/<sha256>_<filename>
-- Storage upsert requires SELECT + INSERT + UPDATE policies.
CREATE POLICY "private_resumes_workspace_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'resumes-private'
    AND (SELECT private.is_workspace_member((storage.foldername(name))[1]::uuid))
  );

CREATE POLICY "private_resumes_recruiter_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'resumes-private'
    AND (SELECT private.is_workspace_recruiter((storage.foldername(name))[1]::uuid))
  );

CREATE POLICY "private_resumes_recruiter_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'resumes-private'
    AND (SELECT private.is_workspace_recruiter((storage.foldername(name))[1]::uuid))
  )
  WITH CHECK (
    bucket_id = 'resumes-private'
    AND (SELECT private.is_workspace_recruiter((storage.foldername(name))[1]::uuid))
  );

CREATE POLICY "private_resumes_recruiter_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'resumes-private'
    AND (SELECT private.is_workspace_recruiter((storage.foldername(name))[1]::uuid))
  );

-- Atomic lease claim function strictly for service_role background workers
CREATE OR REPLACE FUNCTION public.claim_next_resume_task(
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS SETOF public.processing_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT id
    FROM public.processing_tasks
    WHERE (
      task_status = 'queued' AND next_run_at <= now()
    ) OR (
      task_status = 'leased' AND lease_expires_at < now()
    )
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.processing_tasks t
  SET
    task_status = 'leased',
    attempts = t.attempts + 1,
    lease_owner = p_worker_id,
    lease_expires_at = now() + make_interval(secs => p_lease_seconds),
    updated_at = now()
  FROM candidate
  WHERE t.id = candidate.id
  RETURNING t.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_next_resume_task(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_resume_task(TEXT, INTEGER) TO service_role;
