import path from "node:path";

export type AIProviderMode = "auto" | "openai" | "gemini" | "deterministic";
export type DataBackendMode = "local" | "supabase";

export function getDataDir(): string {
  const custom = process.env.RESUME_ANALYZER_DATA_DIR?.trim();
  if (custom) {
    return path.resolve(custom);
  }
  return path.resolve(process.cwd(), ".data");
}

export function getDbPath(): string {
  return path.join(getDataDir(), "resume-analyzer.db");
}

export function getStorageRoot(): string {
  return path.join(getDataDir(), "storage");
}

export function getSupabaseConfig() {
  // Dynamic bracket access ensures Next.js server routes read runtime .env.local
  // values instead of baking build-time NEXT_PUBLIC_* placeholders.
  const env = process.env;
  const url = (env["SUPABASE_URL"] || env["NEXT_PUBLIC_SUPABASE_URL"] || "").trim();
  const anonKey = (
    env["SUPABASE_ANON_KEY"] ||
    env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] ||
    ""
  ).trim();
  const serviceRoleKey = (env["SUPABASE_SERVICE_ROLE_KEY"] || "").trim();
  const storageBucket = (
    env["SUPABASE_STORAGE_BUCKET"] || "resumes-private"
  ).trim();
  const isConfigured = Boolean(url && anonKey && serviceRoleKey);
  return {
    url,
    anonKey,
    serviceRoleKey,
    storageBucket,
    isConfigured,
  };
}

export function resolveActiveDataBackend(): DataBackendMode {
  const requested = (process.env["DATA_BACKEND"] || "local")
    .trim()
    .toLowerCase();
  if (requested === "supabase" && getSupabaseConfig().isConfigured) {
    return "supabase";
  }
  return "local";
}

export const APP_CONFIG = {
  maxBatchFiles: 50,
  maxFileBytes: 5 * 1024 * 1024, // 5 MB per file
  maxTaskAttempts: 3,
  leaseDurationSeconds: 60,
  get appSecret(): string {
    return (
      process.env.APP_SECRET?.trim() ||
      "staging-local-resume-analyzer-secret-do-not-use-in-prod"
    );
  },
  get aiProvider(): AIProviderMode {
    const raw = (process.env.AI_PROVIDER || "auto").toLowerCase();
    if (
      raw === "openai" ||
      raw === "gemini" ||
      raw === "deterministic" ||
      raw === "auto"
    ) {
      return raw;
    }
    return "auto";
  },
  get openAiApiKey(): string {
    return process.env.OPENAI_API_KEY?.trim() || "";
  },
  get openAiModel(): string {
    return process.env.OPENAI_MODEL?.trim() || "gpt-4.1-mini";
  },
  get geminiApiKey(): string {
    return process.env.GEMINI_API_KEY?.trim() || "";
  },
  get geminiModel(): string {
    return process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  },
  get workerConcurrency(): number {
    const parsed = Number(process.env.WORKER_MAX_CONCURRENCY || "3");
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
      return Math.floor(parsed);
    }
    return 3;
  },
  get costRates() {
    return {
      ocrPerPageUsd: Number(process.env.COST_OCR_PER_PAGE_USD || "0.0015"),
      inputPer1kTokensUsd: Number(
        process.env.COST_INPUT_PER_1K_TOKENS_USD || "0.0004"
      ),
      outputPer1kTokensUsd: Number(
        process.env.COST_OUTPUT_PER_1K_TOKENS_USD || "0.0016"
      ),
      storagePerFileUsd: Number(
        process.env.COST_STORAGE_PER_FILE_USD || "0.0002"
      ),
    };
  },
};

export function resolveActiveAIProvider(): "openai" | "gemini" | "deterministic" {
  const mode = APP_CONFIG.aiProvider;
  if (mode === "openai") {
    return APP_CONFIG.openAiApiKey ? "openai" : "deterministic";
  }
  if (mode === "gemini") {
    return APP_CONFIG.geminiApiKey ? "gemini" : "deterministic";
  }
  if (mode === "deterministic") {
    return "deterministic";
  }
  if (APP_CONFIG.openAiApiKey) return "openai";
  if (APP_CONFIG.geminiApiKey) return "gemini";
  return "deterministic";
}

export function getRuntimeIntegrationStatus() {
  const supabase = getSupabaseConfig();
  const activeBackend = resolveActiveDataBackend();
  const requestedBackend = (process.env.DATA_BACKEND || "local")
    .trim()
    .toLowerCase();
  const activeAi = resolveActiveAIProvider();

  return {
    dataBackend: activeBackend,
    requestedDataBackend: requestedBackend,
    supabaseConfigured: supabase.isConfigured,
    aiProvider: activeAi,
    requestedAiProvider: APP_CONFIG.aiProvider,
    hasOpenAiKey: Boolean(APP_CONFIG.openAiApiKey),
    hasGeminiKey: Boolean(APP_CONFIG.geminiApiKey),
    activeAiModel:
      activeAi === "openai"
        ? APP_CONFIG.openAiModel
        : activeAi === "gemini"
          ? APP_CONFIG.geminiModel
          : "deterministic-grounded-v1",
  };
}
