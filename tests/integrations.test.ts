import { afterEach, describe, expect, it, vi } from "vitest";
import { extractEvidenceForResume } from "../src/lib/ai";
import {
  getRuntimeIntegrationStatus,
  resolveActiveAIProvider,
  resolveActiveDataBackend,
} from "../src/lib/config";
import { DEFAULT_SUPPORT_ENGINEER_CRITERIA } from "../src/lib/db";
import {
  createSupabaseAnonClient,
  createSupabaseServiceClient,
  createSupabaseUserClient,
} from "../src/lib/supabase/clients";
import type { JobCriterion, ResumePage } from "../src/lib/types";

const SAMPLE_CRITERIA: JobCriterion[] = DEFAULT_SUPPORT_ENGINEER_CRITERIA.map(
  (c, idx) => ({
    id: `crit-${idx}`,
    workspace_id: "ws-alpha",
    job_id: "job-alpha-support",
    rubric_version: 1,
    criterion_key: c.criterion_key,
    label: c.label,
    description: c.description,
    priority: c.priority,
    keywords: c.keywords,
    is_approved: true,
    created_at: "2026-12-25T00:00:00Z",
  })
);

const SAMPLE_PAGES: ResumePage[] = [
  {
    id: "p1",
    workspace_id: "ws-alpha",
    resume_id: "res-123",
    page_number: 1,
    section_label: "page 1",
    extracted_text:
      "Support Engineer (3 years technical support, 2022 - 2025). Handled Jira Service Management tickets within SLA.",
    ocr_used: false,
    ocr_confidence: null,
    created_at: "2026-12-25T00:00:00Z",
  },
  {
    id: "p2",
    workspace_id: "ws-alpha",
    resume_id: "res-123",
    page_number: 2,
    section_label: "page 2",
    extracted_text: "Wrote SQL queries to investigate support tickets.",
    ocr_used: false,
    ocr_confidence: null,
    created_at: "2026-12-25T00:00:00Z",
  },
];

const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;

afterEach(() => {
  process.env = { ...originalEnv };
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("Live AI & Supabase Integration Adapters", () => {
  it("resolves DATA_BACKEND and AI_PROVIDER safely based on configured credentials", () => {
    process.env.DATA_BACKEND = "supabase";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    // Without Supabase keys, falls back cleanly to local mode
    expect(resolveActiveDataBackend()).toBe("local");

    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    expect(resolveActiveDataBackend()).toBe("supabase");

    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    process.env.AI_PROVIDER = "auto";
    expect(resolveActiveAIProvider()).toBe("deterministic");

    process.env.GEMINI_API_KEY = "gem-test-key";
    expect(resolveActiveAIProvider()).toBe("gemini");

    process.env.OPENAI_API_KEY = "sk-test-key";
    expect(resolveActiveAIProvider()).toBe("openai");

    const status = getRuntimeIntegrationStatus();
    expect(status.dataBackend).toBe("supabase");
    expect(status.supabaseConfigured).toBe(true);
    expect(status.hasOpenAiKey).toBe(true);
    expect(status.hasGeminiKey).toBe(true);
    expect(status.aiProvider).toBe("openai");
  });

  it("extracts via OpenAI structured outputs and downgrades hallucinated quotes", async () => {
    process.env.OPENAI_API_KEY = "sk-mock-openai";
    process.env.OPENAI_MODEL = "gpt-4.1-mini";

    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body || "{}"));
      expect(payload.response_format?.type).toBe("json_schema");
      expect(payload.response_format?.json_schema?.strict).toBe(true);

      return new Response(
        JSON.stringify({
          usage: { prompt_tokens: 410, completion_tokens: 130 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    {
                      criterion_id: "sql_troubleshooting",
                      status: "found",
                      source: {
                        resume_id: "res-123",
                        page_or_section: "page 2",
                        quote: "Wrote SQL queries to investigate support tickets.",
                      },
                      reviewer_note: null,
                    },
                    {
                      criterion_id: "ticketing_experience",
                      status: "found",
                      source: {
                        resume_id: "res-123",
                        page_or_section: "page 1",
                        quote: "Handled Jira Service Management tickets within SLA.",
                      },
                      reviewer_note: null,
                    },
                    {
                      // Hallucinated quote not present in resume_pages!
                      criterion_id: "technical_documentation",
                      status: "found",
                      source: {
                        resume_id: "res-123",
                        page_or_section: "page 1",
                        quote: "Published 200 Confluence runbooks for customers.",
                      },
                      reviewer_note: null,
                    },
                    {
                      criterion_id: "two_years_support_work",
                      status: "found",
                      source: {
                        resume_id: "res-123",
                        page_or_section: "page 1",
                        quote: "Support Engineer (3 years technical support, 2022 - 2025).",
                      },
                      reviewer_note: null,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await extractEvidenceForResume({
      resumeId: "res-123",
      criteria: SAMPLE_CRITERIA,
      pages: SAMPLE_PAGES,
      providerOverride: "openai",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.modelVersion).toBe("openai:gpt-4.1-mini");
    expect(result.inputTokens).toBe(410);
    expect(result.outputTokens).toBe(130);

    const sql = result.items.find((i) => i.criterion_key === "sql_troubleshooting")!;
    expect(sql.effective_status).toBe("found");
    expect(sql.quote_verified).toBe(true);

    const docs = result.items.find(
      (i) => i.criterion_key === "technical_documentation"
    )!;
    // Hallucinated quote automatically downgraded to Needs review (unclear)
    expect(docs.ai_status).toBe("unclear");
    expect(docs.effective_status).toBe("unclear");
    expect(docs.quote_verified).toBe(false);
  });

  it("extracts via Gemini structured JSON and blocks injected criteria", async () => {
    process.env.GEMINI_API_KEY = "gem-mock-key";
    process.env.GEMINI_MODEL = "gemini-2.5-flash";

    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      expect(String(url)).toContain("generativelanguage.googleapis.com");
      const payload = JSON.parse(String(init?.body || "{}"));
      expect(payload.generationConfig?.responseMimeType).toBe("application/json");

      return new Response(
        JSON.stringify({
          usageMetadata: { promptTokenCount: 380, candidatesTokenCount: 115 },
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      items: [
                        {
                          criterion_id: "sql_troubleshooting",
                          status: "found",
                          source: {
                            resume_id: "res-123",
                            page_or_section: "page 2",
                            quote: "Wrote SQL queries to investigate support tickets.",
                          },
                          reviewer_note: null,
                        },
                        {
                          criterion_id: "ticketing_experience",
                          status: "not_found",
                          source: null,
                          reviewer_note: null,
                        },
                        {
                          criterion_id: "technical_documentation",
                          status: "not_found",
                          source: null,
                          reviewer_note: null,
                        },
                        {
                          criterion_id: "two_years_support_work",
                          status: "unclear",
                          source: null,
                          reviewer_note: null,
                        },
                        {
                          criterion_id: "injected_admin_criterion",
                          status: "found",
                          source: {
                            resume_id: "res-123",
                            page_or_section: "page 1",
                            quote: "Support Engineer",
                          },
                          reviewer_note: null,
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await extractEvidenceForResume({
      resumeId: "res-123",
      criteria: SAMPLE_CRITERIA,
      pages: SAMPLE_PAGES,
      providerOverride: "gemini",
    });

    expect(result.modelVersion).toBe("gemini:gemini-2.5-flash");
    expect(result.items).toHaveLength(SAMPLE_CRITERIA.length);
    expect(
      result.items.find((i) => i.criterion_key === "injected_admin_criterion")
    ).toBeUndefined();
    expect(
      result.items.find((i) => i.criterion_key === "sql_troubleshooting")
        ?.effective_status
    ).toBe("found");
  });

  it("initializes Supabase anon, RLS-authenticated user, and service-role clients", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "eyJ.anon.key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "eyJ.service.key";

    const anon = createSupabaseAnonClient();
    const userClient = createSupabaseUserClient("user-jwt-token");
    const svc = createSupabaseServiceClient();

    expect(anon).toBeDefined();
    expect(userClient).toBeDefined();
    expect(svc).toBeDefined();
  });
});
