import { ResumeAnalyzerApp } from "@/components/ResumeAnalyzerApp";
import { listDemoAccounts } from "@/lib/auth";
import {
  getRuntimeIntegrationStatus,
  resolveActiveDataBackend,
} from "@/lib/config";
import {
  appGetJobWithCriteria,
  appListBatches,
  getAppServerAuth,
} from "@/lib/data-service";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const backendMode = resolveActiveDataBackend();
  const integrationStatus = getRuntimeIntegrationStatus();
  const authCtx = await getAppServerAuth();

  const accounts = backendMode === "local" ? listDemoAccounts() : [];
  const jobBundle = authCtx ? await appGetJobWithCriteria(authCtx) : null;
  const batches = authCtx ? await appListBatches(authCtx) : [];

  return (
    <ResumeAnalyzerApp
      initialBackendMode={backendMode}
      initialIntegrationStatus={integrationStatus}
      initialSession={authCtx?.session ?? null}
      initialAccounts={accounts}
      initialSupabaseWorkspaces={authCtx?.supabaseWorkspaces ?? []}
      initialAiProvider={integrationStatus.aiProvider}
      initialJob={jobBundle?.job ?? null}
      initialCriteria={jobBundle?.criteria ?? []}
      initialBatches={batches}
    />
  );
}
