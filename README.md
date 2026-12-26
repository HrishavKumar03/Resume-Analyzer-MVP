# Resume Analyzer — Evidence-Backed Hiring Review Workspace (Staging MVP)

Built from the 8-page **AI Workflows / Project Lab — Resume Analyzer** blueprint.

Turns a batch of up to **50 resumes** (PDF / DOCX, max 5 MB per file) into a quote-grounded, human-reviewed evidence workspace with strict multi-tenant isolation, offline OCR fallback, durable job queuing, and zero automated candidate rejections.

---

## Key Safeguards & Architecture

- **Evidence First, Decisions Stay Human**: No hidden "hireability" scores and no automated rejection. Criteria evaluate strictly to `Found`, `Not found`, or `Needs review` (`unclear`).
- **Quote Verification & Prompt Injection Defense**: Every `found` status must cite a verified verbatim quote present in extracted `resume_pages`. Unsupported claims or unverified quotes automatically downgrade to `Needs review`. Resume text is treated strictly as untrusted data and masked for candidate-identifying headers during extraction.
- **Four Essential Screens**:
  1. **Job setup** — Paste job description, edit must-have/preferred criteria (with protected-attribute privacy checks), and approve immutable rubric versions.
  2. **Upload queue** — Drag-and-drop up to 50 PDF/DOCX files (max 5 MB), validate magic signatures, deduplicate by SHA-256 content hash, generate 50 labelled fictional resumes in 1 click, retry failed items only, or delete originals + derived text together.
  3. **Review desk** — Interactive Candidate Evidence Matrix (`Found` / `Not found` / `Needs review`), filters, human status overrides + notes (preserving original AI extraction), highlighted page/section source viewer, and time-limited signed URLs for private original files.
  4. **Final review** — Record explicit human decisions (`Shortlist`, `Hold`, `Needs follow-up`) with required reasons, inspect cost/usage telemetry, review audit events, and export CSV of approved review notes only.
- **Local-First + Supabase Ready**:
  - Works out of the box with zero external services using Node 24 `node:sqlite`, local private file storage under `.data/storage/`, offline `tesseract.js` OCR (`@tesseract.js-data/eng`), and configurable OpenAI / Gemini structured outputs with a deterministic grounded fallback.
  - Full Postgres + Row Level Security (RLS) + Private Storage + Atomic Queue SQL migrations are included in [`supabase/migrations/`](./supabase/migrations).

---

## Getting Started

```bash
npm install
cp .env.example .env.local   # optional: add OPENAI_API_KEY or GEMINI_API_KEY
npm run dev
```

Open `http://localhost:3000`.

### Optional Standalone Worker & Fixtures

```bash
# Drain queue via standalone CLI worker
npm run worker -- --once

# Generate 50 fictional PDF/DOCX/scanned resumes + corrupt fixtures on disk
npm run seed:fixtures
```

---

## Switching to Live OpenAI / Gemini & Hosted Supabase

1. Open [`.env.local`](./.env.local) (already created from `.env.example`):
   - **Live AI Extraction:** Set `OPENAI_API_KEY=...` or `GEMINI_API_KEY=...` (`AI_PROVIDER=auto` automatically selects OpenAI -> Gemini -> deterministic fallback).
   - **Hosted Supabase (Auth + Postgres RLS + Private Storage + Queue):**
     - Run the 5 SQL migrations in [`supabase/migrations/`](./supabase/migrations) inside your Supabase SQL Editor in order (`001_schema.sql` through `005_fk_covering_indexes.sql`).
     - Set `DATA_BACKEND=supabase`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`.
     - Restart `npm run dev`. The workspace automatically switches to Supabase Sign-In / Sign-Up, Postgres RLS queries, `resumes-private` Storage, and `claim_next_resume_task` queueing.

---

## Acceptance Tests (All 8 Scenarios + Integration Adapters)

```bash
npm test
```

Covers:
1. **50 valid resumes** (PDF, DOCX, scanned PDFs, prompt-injection, ambiguous dates) reaching terminal status with zero missing entries.
2. **Duplicate or retry** (SHA-256 deduplication, workspace cache reuse, and durable lease expiration recovery).
3. **Scan / corrupt file** (`tesseract.js` OCR fallback on scanned PDFs, magic-byte/archive validation, and retrying only failed tasks).
4. **Hallucinated skill** (fabricated AI quotes downgraded automatically to `Needs review`).
5. **Prompt injection** (malicious instructions and injected criterion keys neutralized).
6. **Access isolation** (Workspace A vs Workspace B isolation across matrix, source viewer, signed URLs, edits, deletions, exports, and Recruiter vs Reviewer RBAC).
7. **Fairness checks** (identical evidence with different candidate names produces identical criterion results).
8. **Human review & deletion** (protected-attribute block, preserved AI vs human edits, CSV formula escaping, approved-only export, and cascading deletion of originals + derived text).
