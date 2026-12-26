-- ============================================================================
-- Resume Analyzer MVP: Leading Foreign-Key Covering Indexes
-- Ensures ON DELETE CASCADE and parent-child joins always use Index Scans.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_batches_job_id ON public.batches(job_id);
CREATE INDEX IF NOT EXISTS idx_evidence_items_resume_id ON public.evidence_items(resume_id);
CREATE INDEX IF NOT EXISTS idx_processing_tasks_batch_id ON public.processing_tasks(batch_id);
CREATE INDEX IF NOT EXISTS idx_resumes_batch_id ON public.resumes(batch_id);
CREATE INDEX IF NOT EXISTS idx_reviews_resume_id ON public.reviews(resume_id);
CREATE INDEX IF NOT EXISTS idx_usage_logs_batch_id ON public.usage_logs(batch_id);
