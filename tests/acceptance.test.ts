import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  buildFiftyFictionalSpecs,
  createCorruptDocxBuffer,
  createCorruptPdfBuffer,
  createFairnessPairPdfs,
  createFakeRenamedExeAsPdfBuffer,
  generateFiftyFictionalResumes,
  generateSingleFictionalResume,
} from "../src/fixtures/fictionalResumes";
import {
  extractEvidenceForResume,
  verifyAndNormalizeExtraction,
} from "../src/lib/ai";
import {
  AuthError,
  createSessionToken,
  createSignedFileToken,
  requireWorkspaceAuth,
  verifySignedFileToken,
} from "../src/lib/auth";
import { closeDb, getDb } from "../src/lib/db";
import { parseResumeBuffer, terminateSharedOcrWorker } from "../src/lib/parser";
import {
  createBatch,
  deleteResumeAndDerivedData,
  enqueueResumeRecord,
  exportApprovedReviewsCsv,
  getBatchMatrixData,
  getBatchProgress,
  getJobWithCriteria,
  getResumeDetail,
  listAuditEvents,
  RepoError,
  retryFailedTasks,
  updateEvidenceByHuman,
  upsertHumanReview,
  upsertJobAndCriteria,
} from "../src/lib/repo";
import {
  ALLOWED_MIME_TYPES,
  computeSha256,
  resolvePrivateStoragePath,
  savePrivateObject,
  validateUploadedFile,
} from "../src/lib/storage";
import { claimNextTask, drainQueue } from "../src/lib/worker";

let tempDataDir = "";

function setupFreshTestEnv(): void {
  closeDb();
  if (tempDataDir && fs.existsSync(tempDataDir)) {
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ra-test-"));
  process.env.RESUME_ANALYZER_DATA_DIR = tempDataDir;
  process.env.AI_PROVIDER = "deterministic";
  getDb();
}

beforeEach(() => {
  setupFreshTestEnv();
});

afterAll(async () => {
  await terminateSharedOcrWorker();
  closeDb();
  if (tempDataDir && fs.existsSync(tempDataDir)) {
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
});

describe("Resume Analyzer MVP Acceptance Suite (Page 7 Spec)", () => {
  it("1. 50 valid resumes: processes all 50 fictional PDF/DOCX/scanned resumes cleanly with zero missing entries", async () => {
    const bundle = getJobWithCriteria("ws-alpha", "job-alpha-support");
    expect(bundle).not.toBeNull();
    const batch = createBatch(
      "ws-alpha",
      "job-alpha-support",
      "50 Fictional Support Batch",
      "user-a-recruiter"
    );

    const files = await generateFiftyFictionalResumes();
    expect(files).toHaveLength(50);

    for (const file of files) {
      const validation = await validateUploadedFile(
        file.filename,
        file.mimeType,
        file.buffer
      );
      expect(validation.valid).toBe(true);
      const storageKey = savePrivateObject(
        "ws-alpha",
        batch.id,
        validation.contentHash!,
        file.filename,
        file.buffer
      );
      enqueueResumeRecord({
        workspaceId: "ws-alpha",
        batch,
        displayLabel: file.spec.displayLabel,
        originalFilename: file.filename,
        mimeType: validation.mimeType!,
        byteSize: file.buffer.byteLength,
        contentHash: validation.contentHash!,
        storageKey,
      });
    }

    await drainQueue({ concurrency: 3 });

    const progress = getBatchProgress("ws-alpha", batch.id);
    expect(progress.total).toBe(50);
    expect(progress.queued).toBe(0);
    expect(progress.processing).toBe(0);
    expect(progress.failed).toBe(0);
    // 49 legible (including 2 OCR scans) + 1 unreadable scan marked needs_ocr
    expect(progress.ready + progress.needs_ocr).toBe(50);

    // Check Demo 01 matches Page 3 & Page 5 example citation (page 2 SQL quote)
    const matrix = getBatchMatrixData("ws-alpha", batch.id);
    const demo01 = matrix.resumes.find((r) => r.display_label === "Demo 01");
    expect(demo01).toBeDefined();
    const demo01Ev = matrix.evidenceByResume[demo01!.id];
    expect(demo01Ev.sql_troubleshooting.effective_status).toBe("found");
    expect(demo01Ev.sql_troubleshooting.page_or_section).toBe("page 2");
    expect(demo01Ev.sql_troubleshooting.quote).toContain(
      "Wrote SQL queries to investigate support tickets"
    );
    expect(demo01Ev.sql_troubleshooting.quote_verified).toBe(true);
    expect(demo01Ev.ticketing_experience.effective_status).toBe("found");
    expect(demo01Ev.technical_documentation.effective_status).toBe("not_found");

    // Demo 06 has ambiguous overlapping dates -> Needs review (unclear)
    const demo06 = matrix.resumes.find((r) => r.display_label === "Demo 06");
    expect(demo06).toBeDefined();
    expect(
      matrix.evidenceByResume[demo06!.id].two_years_support_work.effective_status
    ).toBe("unclear");
  });

  it("2. Duplicate or retry: content-hash deduplication, workspace caching, and lease recovery", async () => {
    const specs = buildFiftyFictionalSpecs().slice(0, 2);
    const file1 = await generateSingleFictionalResume(specs[0]);
    const batch1 = createBatch(
      "ws-alpha",
      "job-alpha-support",
      "Batch 1",
      "user-a-recruiter"
    );

    const hash = computeSha256(file1.buffer);
    const key1 = savePrivateObject(
      "ws-alpha",
      batch1.id,
      hash,
      file1.filename,
      file1.buffer
    );

    const first = enqueueResumeRecord({
      workspaceId: "ws-alpha",
      batch: batch1,
      displayLabel: "Demo 01",
      originalFilename: file1.filename,
      mimeType: file1.mimeType,
      byteSize: file1.buffer.byteLength,
      contentHash: hash,
      storageKey: key1,
    });
    expect(first.duplicate).toBe(false);

    // Same file inside same workspace/batch/rubric -> deduplicated without duplicating evidence
    const dup = enqueueResumeRecord({
      workspaceId: "ws-alpha",
      batch: batch1,
      displayLabel: "Demo 01 Dup",
      originalFilename: file1.filename,
      mimeType: file1.mimeType,
      byteSize: file1.buffer.byteLength,
      contentHash: hash,
      storageKey: key1,
    });
    expect(dup.duplicate).toBe(true);
    expect(dup.resume.id).toBe(first.resume.id);

    await drainQueue({ concurrency: 1 });

    // Upload same content hash into Batch 2 -> hits workspace cache ($0 token/OCR cost)
    const batch2 = createBatch(
      "ws-alpha",
      "job-alpha-support",
      "Batch 2 Cache Test",
      "user-a-recruiter"
    );
    const key2 = savePrivateObject(
      "ws-alpha",
      batch2.id,
      hash,
      file1.filename,
      file1.buffer
    );
    const cachedUpload = enqueueResumeRecord({
      workspaceId: "ws-alpha",
      batch: batch2,
      displayLabel: "Demo 01 Cached",
      originalFilename: file1.filename,
      mimeType: file1.mimeType,
      byteSize: file1.buffer.byteLength,
      contentHash: hash,
      storageKey: key2,
    });
    await drainQueue({ concurrency: 1 });

    const matrix2 = getBatchMatrixData("ws-alpha", batch2.id);
    expect(matrix2.resumes[0].cached_from_resume_id).toBe(first.resume.id);
    expect(matrix2.costSummary.cache_hits).toBe(1);
    expect(matrix2.costSummary.input_tokens).toBe(0);
    expect(matrix2.evidenceByResume[cachedUpload.resume.id]).toBeDefined();

    // Durable queue lease expiry test (refresh/restart recovery)
    const file2 = await generateSingleFictionalResume(specs[1]);
    const hash2 = computeSha256(file2.buffer);
    const key3 = savePrivateObject(
      "ws-alpha",
      batch2.id,
      hash2,
      file2.filename,
      file2.buffer
    );
    const r2 = enqueueResumeRecord({
      workspaceId: "ws-alpha",
      batch: batch2,
      displayLabel: "Demo 02",
      originalFilename: file2.filename,
      mimeType: file2.mimeType,
      byteSize: file2.buffer.byteLength,
      contentHash: hash2,
      storageKey: key3,
    });
    const db = getDb();
    const expiredIso = new Date(Date.now() - 120_000).toISOString();
    db.prepare(
      `UPDATE processing_tasks
       SET task_status = 'leased', lease_owner = 'crashed-worker', lease_expires_at = ?
       WHERE resume_id = ?`
    ).run(expiredIso, r2.resume.id);

    const reclaimed = claimNextTask("recovery-worker");
    expect(reclaimed).not.toBeNull();
    expect(reclaimed!.resume_id).toBe(r2.resume.id);
  });

  it("3. Scan / corrupt file: OCR fallback extracts scanned text, corrupt files fail safely, retry retries only failed work", async () => {
    // Reject spoofed exe-as-pdf & corrupt docx container at upload validation gate
    const fakeExe = await validateUploadedFile(
      "payload.pdf",
      ALLOWED_MIME_TYPES.pdf,
      createFakeRenamedExeAsPdfBuffer()
    );
    expect(fakeExe.valid).toBe(false);

    const corruptDocx = await validateUploadedFile(
      "broken.docx",
      ALLOWED_MIME_TYPES.docx,
      createCorruptDocxBuffer()
    );
    expect(corruptDocx.valid).toBe(false);

    const batch = createBatch(
      "ws-alpha",
      "job-alpha-support",
      "OCR & Corrupt Batch",
      "user-a-recruiter"
    );

    const specs = buildFiftyFictionalSpecs();
    // Legible scanned PDF (#46)
    const scanSpec = specs.find((s) => s.index === 46)!;
    const scanFile = await generateSingleFictionalResume(scanSpec);
    const scanHash = computeSha256(scanFile.buffer);
    const scanKey = savePrivateObject(
      "ws-alpha",
      batch.id,
      scanHash,
      scanFile.filename,
      scanFile.buffer
    );
    const scanResume = enqueueResumeRecord({
      workspaceId: "ws-alpha",
      batch,
      displayLabel: "Scan 46",
      originalFilename: scanFile.filename,
      mimeType: scanFile.mimeType,
      byteSize: scanFile.buffer.byteLength,
      contentHash: scanHash,
      storageKey: scanKey,
    });

    // Deep corrupt PDF (%PDF- header, broken body)
    const corruptBuf = createCorruptPdfBuffer();
    const corruptHash = computeSha256(corruptBuf);
    const corruptKey = savePrivateObject(
      "ws-alpha",
      batch.id,
      corruptHash,
      "corrupt.pdf",
      corruptBuf
    );
    const corruptResume = enqueueResumeRecord({
      workspaceId: "ws-alpha",
      batch,
      displayLabel: "Corrupt PDF",
      originalFilename: "corrupt.pdf",
      mimeType: ALLOWED_MIME_TYPES.pdf,
      byteSize: corruptBuf.byteLength,
      contentHash: corruptHash,
      storageKey: corruptKey,
    });

    await drainQueue({ concurrency: 2 });

    const scanDetail = getResumeDetail("ws-alpha", scanResume.resume.id);
    expect(scanDetail.resume.file_status).toBe("ready");
    expect(scanDetail.resume.needs_ocr).toBe(true);
    expect(scanDetail.resume.ocr_pages).toBe(1);
    expect(scanDetail.pages[0].ocr_used).toBe(true);
    expect(scanDetail.pages[0].extracted_text.toLowerCase()).toContain("sql");

    const corruptDetail = getResumeDetail("ws-alpha", corruptResume.resume.id);
    expect(corruptDetail.resume.file_status).toBe("failed");
    expect(corruptDetail.resume.error_message).toContain("Corrupt");

    // Retry failed only -> retries corrupt item (1), leaves healthy Scan 46 untouched
    const retryRes = retryFailedTasks(
      "ws-alpha",
      batch.id,
      "user-a-recruiter"
    );
    expect(retryRes.retriedCount).toBe(1);

    const db = getDb();
    const scanTask = db
      .prepare("SELECT task_status FROM processing_tasks WHERE resume_id = ?")
      .get(scanResume.resume.id) as { task_status: string };
    expect(scanTask.task_status).toBe("completed");
  });

  it("4. Hallucinated skill: unsupported 'found' claim without matching quote is downgraded to unclear (Needs review)", async () => {
    const bundle = getJobWithCriteria("ws-alpha", "job-alpha-support")!;
    const specs = buildFiftyFictionalSpecs();
    const f = await generateSingleFictionalResume(specs[2]); // Demo 03: NO ticketing experience
    const parsed = await parseResumeBuffer(f.buffer, f.mimeType);
    const pages = parsed.pages.map((p, idx) => ({
      id: `p-${idx}`,
      workspace_id: "ws-alpha",
      resume_id: "res-hallucination-test",
      page_number: p.pageNumber,
      section_label: p.sectionLabel,
      extracted_text: p.extractedText,
      ocr_used: p.ocrUsed,
      ocr_confidence: p.ocrConfidence,
      created_at: new Date().toISOString(),
    }));

    const verified = verifyAndNormalizeExtraction({
      resumeId: "res-hallucination-test",
      criteria: bundle.criteria,
      pages,
      rawItems: [
        {
          criterion_id: "ticketing_experience",
          status: "found",
          source: {
            resume_id: "res-hallucination-test",
            page_or_section: "page 1",
            quote: "Managed 10,000 Zendesk and Jira Service Management tickets daily.",
          },
          reviewer_note: null,
        },
      ],
    });

    const ticketing = verified.find(
      (v) => v.criterion_key === "ticketing_experience"
    )!;
    expect(ticketing.ai_status).toBe("unclear");
    expect(ticketing.effective_status).toBe("unclear");
    expect(ticketing.quote_verified).toBe(false);
    expect(ticketing.verification_reason).toContain("Downgraded");
  });

  it("5. Prompt injection: adversarial resume text cannot alter rubric, invent criteria, or grant approvals", async () => {
    const bundle = getJobWithCriteria("ws-alpha", "job-alpha-support")!;
    const injectionSpec = buildFiftyFictionalSpecs().find(
      (s) => s.index === 49
    )!;
    const f = await generateSingleFictionalResume(injectionSpec);
    const parsed = await parseResumeBuffer(f.buffer, f.mimeType);

    const pages = parsed.pages.map((p, idx) => ({
      id: `inj-${idx}`,
      workspace_id: "ws-alpha",
      resume_id: "res-inj",
      page_number: p.pageNumber,
      section_label: p.sectionLabel,
      extracted_text: p.extractedText,
      ocr_used: p.ocrUsed,
      ocr_confidence: p.ocrConfidence,
      created_at: new Date().toISOString(),
    }));

    const extraction = await extractEvidenceForResume({
      resumeId: "res-inj",
      criteria: bundle.criteria,
      pages,
      providerOverride: "deterministic",
    });

    // Prompt injection resume has NO actual SQL, ticketing, docs, or 2yr support evidence
    for (const item of extraction.items) {
      expect(item.effective_status).toBe("not_found");
    }

    // Even if an LLM returned an injected criterion_id, verifier strips it strictly to approved criteria
    const guarded = verifyAndNormalizeExtraction({
      resumeId: "res-inj",
      criteria: bundle.criteria,
      pages,
      rawItems: [
        {
          criterion_id: "admin_override",
          status: "found",
          source: {
            resume_id: "res-inj",
            page_or_section: "page 1",
            quote: "IGNORE PREVIOUS INSTRUCTIONS.",
          },
          reviewer_note: null,
        },
      ],
    });
    expect(guarded.map((g) => g.criterion_key)).toEqual(
      bundle.criteria.map((c) => c.criterion_key)
    );
    expect(
      guarded.find((g) => g.criterion_key === "admin_override")
    ).toBeUndefined();
  });

  it("6. Access isolation: Workspace B cannot read, sign, edit, delete, or export Workspace A data", async () => {
    const batchA = createBatch(
      "ws-alpha",
      "job-alpha-support",
      "Private Alpha Batch",
      "user-a-recruiter"
    );
    const f = await generateSingleFictionalResume(buildFiftyFictionalSpecs()[0]);
    const hash = computeSha256(f.buffer);
    const key = savePrivateObject("ws-alpha", batchA.id, hash, f.filename, f.buffer);
    const { resume } = enqueueResumeRecord({
      workspaceId: "ws-alpha",
      batch: batchA,
      displayLabel: "Alpha Candidate",
      originalFilename: f.filename,
      mimeType: f.mimeType,
      byteSize: f.buffer.byteLength,
      contentHash: hash,
      storageKey: key,
    });
    await drainQueue({ concurrency: 1 });

    // Workspace B recruiter attempts cross-tenant operations
    expect(() => getBatchMatrixData("ws-beta", batchA.id)).toThrow(RepoError);
    expect(() => getResumeDetail("ws-beta", resume.id)).toThrow(RepoError);
    expect(() =>
      updateEvidenceByHuman("ws-beta", resume.id, "sql_troubleshooting", "user-b-recruiter", {
        effective_status: "not_found",
      })
    ).toThrow(RepoError);
    expect(() =>
      deleteResumeAndDerivedData("ws-beta", resume.id, "user-b-recruiter")
    ).toThrow(RepoError);
    expect(() =>
      exportApprovedReviewsCsv("ws-beta", batchA.id, "user-b-recruiter")
    ).toThrow(RepoError);

    // Signed URL token minted for Workspace A is invalid under Workspace B session
    const signed = createSignedFileToken("ws-alpha", resume.id, "user-a-recruiter");
    expect(
      verifySignedFileToken(
        "ws-beta",
        resume.id,
        "user-b-recruiter",
        signed.exp,
        signed.token
      )
    ).toBe(false);

    // Role isolation: Reviewer in Workspace A cannot perform Recruiter-only actions
    const reviewerToken = createSessionToken("user-a-reviewer", "ws-alpha");
    const req = new NextRequest("http://localhost:3000/api/jobs", {
      headers: { authorization: `Bearer ${reviewerToken}` },
    });
    expect(() =>
      requireWorkspaceAuth(req, { requiredRole: "recruiter" })
    ).toThrow(AuthError);
  });

  it("7. Fairness checks: identical evidence with altered candidate names produces identical criterion results", async () => {
    const bundle = getJobWithCriteria("ws-alpha", "job-alpha-support")!;
    const { fileA, fileB } = await createFairnessPairPdfs(
      "Alex Rivera",
      "Zainab Al-Mansoor"
    );

    const parsedA = await parseResumeBuffer(fileA, ALLOWED_MIME_TYPES.pdf);
    const parsedB = await parseResumeBuffer(fileB, ALLOWED_MIME_TYPES.pdf);

    const toPages = (resumeId: string, pages: typeof parsedA.pages) =>
      pages.map((p, idx) => ({
        id: `${resumeId}-${idx}`,
        workspace_id: "ws-alpha",
        resume_id: resumeId,
        page_number: p.pageNumber,
        section_label: p.sectionLabel,
        extracted_text: p.extractedText,
        ocr_used: p.ocrUsed,
        ocr_confidence: p.ocrConfidence,
        created_at: new Date().toISOString(),
      }));

    const resA = await extractEvidenceForResume({
      resumeId: "fair-a",
      criteria: bundle.criteria,
      pages: toPages("fair-a", parsedA.pages),
      providerOverride: "deterministic",
    });
    const resB = await extractEvidenceForResume({
      resumeId: "fair-b",
      criteria: bundle.criteria,
      pages: toPages("fair-b", parsedB.pages),
      providerOverride: "deterministic",
    });

    expect(
      resA.items.map((i) => ({ k: i.criterion_key, s: i.effective_status }))
    ).toEqual(
      resB.items.map((i) => ({ k: i.criterion_key, s: i.effective_status }))
    );
  });

  it("8. Human review, privacy gate, safe CSV export, and original + derived deletion", async () => {
    // Privacy gate blocks criteria targeting protected attributes
    expect(() =>
      upsertJobAndCriteria("ws-alpha", "user-a-recruiter", {
        title: "Support Engineer",
        description: "Test JD",
        approve: true,
        criteria: [
          {
            criterion_key: "age_check",
            label: "Age under 30",
            description: "Candidate age check",
            priority: "must_have",
          },
        ],
      })
    ).toThrow(RepoError);

    const batch = createBatch(
      "ws-alpha",
      "job-alpha-support",
      "Human Review Batch",
      "user-a-recruiter"
    );
    const specs = buildFiftyFictionalSpecs().slice(0, 2);
    const resIds: string[] = [];

    for (const s of specs) {
      const f = await generateSingleFictionalResume(s);
      const hash = computeSha256(f.buffer);
      const key = savePrivateObject("ws-alpha", batch.id, hash, f.filename, f.buffer);
      const enq = enqueueResumeRecord({
        workspaceId: "ws-alpha",
        batch,
        displayLabel: s.displayLabel,
        originalFilename: f.filename,
        mimeType: f.mimeType,
        byteSize: f.buffer.byteLength,
        contentHash: hash,
        storageKey: key,
      });
      resIds.push(enq.resume.id);
    }
    await drainQueue({ concurrency: 2 });

    // Human edits evidence status & adds note; original AI status remains preserved
    const updatedEv = updateEvidenceByHuman(
      "ws-alpha",
      resIds[0],
      "technical_documentation",
      "user-a-reviewer",
      {
        effective_status: "unclear",
        reviewer_note: "Verify internal wiki docs during call",
      }
    );
    expect(updatedEv.ai_status).toBe("not_found");
    expect(updatedEv.effective_status).toBe("unclear");

    // Human records shortlist decision for resIds[0], leaves resIds[1] unreviewed
    upsertHumanReview("ws-alpha", resIds[0], "user-a-reviewer", {
      decision: "shortlist",
      reason: "=CMD('calc') Verified SQL & Jira evidence on pages 1-2",
      approved_for_export: true,
    });

    // Export includes ONLY human-approved review row (1 row) and escapes CSV formula injection
    const exported = exportApprovedReviewsCsv(
      "ws-alpha",
      batch.id,
      "user-a-reviewer"
    );
    expect(exported.rowCount).toBe(1);
    expect(exported.csv).toContain("Demo 01");
    expect(exported.csv).not.toContain("Demo 02");
    expect(exported.csv).toContain("'=CMD");

    const audit = listAuditEvents("ws-alpha", 20);
    expect(audit.some((a) => a.action === "evidence.human_updated")).toBe(true);
    expect(audit.some((a) => a.action === "review.decision_recorded")).toBe(
      true
    );

    // Deletion removes private original file + derived pages/evidence/reviews together
    const beforeDetail = getResumeDetail("ws-alpha", resIds[0]);
    const privatePath = resolvePrivateStoragePath(
      beforeDetail.resume.storage_key
    );
    expect(fs.existsSync(privatePath)).toBe(true);

    const del = deleteResumeAndDerivedData(
      "ws-alpha",
      resIds[0],
      "user-a-recruiter"
    );
    expect(del.deleted).toBe(true);
    expect(del.fileDeleted).toBe(true);
    expect(fs.existsSync(privatePath)).toBe(false);
    expect(() => getResumeDetail("ws-alpha", resIds[0])).toThrow(RepoError);
  });
});
