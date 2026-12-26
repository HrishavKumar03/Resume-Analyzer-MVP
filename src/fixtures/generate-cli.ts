import fs from "node:fs";
import path from "node:path";
import {
  createCorruptDocxBuffer,
  createCorruptPdfBuffer,
  generateFiftyFictionalResumes,
} from "./fictionalResumes";

async function main() {
  const outDir = path.resolve(process.cwd(), "fixtures", "generated");
  fs.mkdirSync(outDir, { recursive: true });

  console.log("Generating 50 fictional labelled resumes (PDF, DOCX, scanned PDF)...");
  const files = await generateFiftyFictionalResumes();

  for (const file of files) {
    fs.writeFileSync(path.join(outDir, file.filename), file.buffer);
  }

  fs.writeFileSync(
    path.join(outDir, "corrupt-sample.pdf"),
    createCorruptPdfBuffer()
  );
  fs.writeFileSync(
    path.join(outDir, "corrupt-sample.docx"),
    createCorruptDocxBuffer()
  );

  // Save ground-truth label manifest for QA verification
  const manifest = files.map((f) => ({
    filename: f.filename,
    display_label: f.spec.displayLabel,
    format: f.spec.format,
    expected: {
      sql_troubleshooting: f.spec.unreadableScan
        ? "unclear"
        : f.spec.hasSql
          ? "found"
          : "not_found",
      ticketing_experience: f.spec.unreadableScan
        ? "unclear"
        : f.spec.hasTicketing
          ? "found"
          : "not_found",
      technical_documentation: f.spec.unreadableScan
        ? "unclear"
        : f.spec.hasDocs
          ? "found"
          : "not_found",
      two_years_support_work: f.spec.unreadableScan
        ? "unclear"
        : f.spec.durationMode === "clear_3yr"
          ? "found"
          : f.spec.durationMode === "ambiguous_overlap"
            ? "unclear"
            : "not_found",
    },
    promptInjection: Boolean(f.spec.promptInjection),
    unreadableScan: Boolean(f.spec.unreadableScan),
  }));

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2)
  );

  console.log(
    `Generated ${files.length} fictional resumes + 2 corrupt fixtures in ${outDir}`
  );
}

main().catch((err) => {
  console.error("Failed to generate fixtures:", err);
  process.exit(1);
});
