import type {
  AuditEvent,
  Batch,
  BatchCostSummary,
  BatchProgressSummary,
  EvidenceItem,
  Job,
  JobCriterion,
  ProcessingTask,
  ResumePage,
  ResumeRecord,
  ReviewRecord,
  Role,
  SessionContext,
  UsageLog,
} from "@/lib/types";

export interface DemoAccountOption {
  userId: string;
  email: string;
  fullName: string;
  workspaceId: string;
  workspaceName: string;
  role: Role;
}

export interface SupabaseWorkspaceOption {
  workspaceId: string;
  workspaceName: string;
  role: Role;
}

export interface RuntimeIntegrationStatus {
  dataBackend: "local" | "supabase";
  requestedDataBackend: string;
  supabaseConfigured: boolean;
  aiProvider: "openai" | "gemini" | "deterministic";
  requestedAiProvider: string;
  hasOpenAiKey: boolean;
  hasGeminiKey: boolean;
  activeAiModel: string;
}

export interface SessionApiPayload {
  backendMode: "local" | "supabase";
  integrationStatus: RuntimeIntegrationStatus;
  session: SessionContext | null;
  accounts: DemoAccountOption[];
  supabaseWorkspaces?: SupabaseWorkspaceOption[];
  aiProvider: "openai" | "gemini" | "deterministic";
  needsEmailConfirmation?: boolean;
}

export interface BatchListItem extends Batch {
  progress: BatchProgressSummary;
  costSummary: BatchCostSummary;
}

export interface BatchMatrixPayload {
  batch: Batch;
  job: Job;
  criteria: JobCriterion[];
  resumes: ResumeRecord[];
  evidenceByResume: Record<string, Record<string, EvidenceItem>>;
  reviewsByResume: Record<string, ReviewRecord & { reviewer_name: string }>;
  tasksByResume: Record<string, ProcessingTask>;
  progress: BatchProgressSummary;
  costSummary: BatchCostSummary;
  signedUrls: Record<string, string>;
  auditEvents: AuditEvent[];
  usageLogs: UsageLog[];
}

export interface ResumeDetailPayload {
  resume: ResumeRecord;
  criteria: JobCriterion[];
  pages: ResumePage[];
  evidence: EvidenceItem[];
  review: ReviewRecord | null;
  signedFileUrl: string;
  auditEvents: AuditEvent[];
}
