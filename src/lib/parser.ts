import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import JSZip from "jszip";
import mammoth from "mammoth";
import { createWorker, type Worker as TesseractWorker } from "tesseract.js";
import { ALLOWED_MIME_TYPES } from "./storage";

export interface ParsedPage {
  pageNumber: number;
  sectionLabel: string;
  extractedText: string;
  ocrUsed: boolean;
  ocrConfidence: number | null;
}

export interface ParsedDocument {
  pages: ParsedPage[];
  pageCount: number;
  needsOcr: boolean;
  ocrPages: number;
}

export class DocumentParseError extends Error {
  fatal: boolean;
  constructor(message: string, fatal = true) {
    super(message);
    this.fatal = fatal;
  }
}

let ocrWorkerPromise: Promise<TesseractWorker> | null = null;

async function getSharedOcrWorker(): Promise<TesseractWorker> {
  if (!ocrWorkerPromise) {
    const langPath = path.join(
      process.cwd(),
      "node_modules",
      "@tesseract.js-data",
      "eng",
      "4.0.0"
    );
    ocrWorkerPromise = createWorker("eng", 1, {
      langPath,
      cachePath: langPath,
      gzip: true,
    });
  }
  return ocrWorkerPromise;
}

export async function terminateSharedOcrWorker(): Promise<void> {
  if (ocrWorkerPromise) {
    const worker = await ocrWorkerPromise;
    ocrWorkerPromise = null;
    await worker.terminate();
  }
}

function reconstructLinesFromPdfItems(
  items: Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>
): string {
  const lines: string[] = [];
  let currentLine = "";
  let lastY: number | null = null;

  for (const item of items) {
    const text = typeof item.str === "string" ? item.str : "";
    const y = Array.isArray(item.transform) ? item.transform[5] : null;

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = text;
    } else {
      if (currentLine && text && !currentLine.endsWith(" ") && !text.startsWith(" ")) {
        currentLine += " ";
      }
      currentLine += text;
    }

    if (item.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = "";
      lastY = null;
    } else if (y !== null) {
      lastY = y;
    }
  }

  if (currentLine.trim()) {
    lines.push(currentLine.trim());
  }

  return lines.join("\n").trim();
}

async function parsePdfBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const uint8 = new Uint8Array(buffer);

  let pdf;
  try {
    const loadingTask = pdfjs.getDocument({
      data: uint8,
      verbosity: 0,
      useSystemFonts: true,
      disableFontFace: true,
    });
    pdf = await loadingTask.promise;
  } catch (err) {
    throw new DocumentParseError(
      `Corrupt or unreadable PDF file: ${err instanceof Error ? err.message : String(err)}`,
      true
    );
  }

  if (!pdf.numPages || pdf.numPages < 1) {
    throw new DocumentParseError("PDF contains zero pages.", true);
  }

  const pages: ParsedPage[] = [];
  let needsOcr = false;
  let ocrPages = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    let extractedText = reconstructLinesFromPdfItems(
      textContent.items as Array<{
        str?: string;
        transform?: number[];
        hasEOL?: boolean;
      }>
    );

    let ocrUsed = false;
    let ocrConfidence: number | null = null;

    // If native PDF text is empty or minimal (< 25 chars), check if scanned image page and run OCR fallback
    if (extractedText.replace(/\s+/g, "").length < 25) {
      needsOcr = true;
      try {
        const viewport = page.getViewport({ scale: 1.75 });
        const canvas = createCanvas(
          Math.max(1, Math.ceil(viewport.width)),
          Math.max(1, Math.ceil(viewport.height))
        );
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx as unknown as CanvasRenderingContext2D,
          canvas: canvas as unknown as HTMLCanvasElement,
          viewport,
        }).promise;

        const pngBuffer = canvas.toBuffer("image/png");
        const ocrWorker = await getSharedOcrWorker();
        const result = await ocrWorker.recognize(pngBuffer);
        const ocrText = (result.data.text || "").trim();

        ocrUsed = true;
        ocrConfidence =
          typeof result.data.confidence === "number"
            ? result.data.confidence
            : null;
        ocrPages += 1;

        if (ocrText.length > extractedText.length) {
          extractedText = ocrText;
        }
      } catch (ocrErr) {
        ocrUsed = true;
        ocrConfidence = 0;
        ocrPages += 1;
        extractedText =
          extractedText ||
          `[OCR_FAILED page ${pageNum}: ${ocrErr instanceof Error ? ocrErr.message : String(ocrErr)}]`;
      }
    }

    pages.push({
      pageNumber: pageNum,
      sectionLabel: `page ${pageNum}`,
      extractedText,
      ocrUsed,
      ocrConfidence,
    });
  }

  return {
    pages,
    pageCount: pages.length,
    needsOcr,
    ocrPages,
  };
}

function splitDocxIntoSections(rawText: string): ParsedPage[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new DocumentParseError("DOCX document contains no extractable text.", true);
  }

  const lines = normalized.split("\n").map((l) => l.trimEnd());
  const headingPattern =
    /^(summary|profile|experience|work experience|employment|skills|technical skills|projects|education|certifications)\b[:\s]*$/i;

  const sections: Array<{ label: string; lines: string[] }> = [];
  let current = { label: "section 1: Overview", lines: [] as string[] };
  let secIdx = 1;

  for (const line of lines) {
    const trimmed = line.trim();
    if (headingPattern.test(trimmed) && current.lines.length > 0) {
      sections.push(current);
      secIdx += 1;
      current = {
        label: `section ${secIdx}: ${trimmed.replace(/:$/, "")}`,
        lines: [trimmed],
      };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.length > 0) {
    sections.push(current);
  }

  return sections.map((sec, idx) => ({
    pageNumber: idx + 1,
    sectionLabel: sec.label,
    extractedText: sec.lines.join("\n").trim(),
    ocrUsed: false,
    ocrConfidence: null,
  }));
}

async function parseDocxBuffer(buffer: Buffer): Promise<ParsedDocument> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    if (!zip.file("word/document.xml")) {
      throw new DocumentParseError("Corrupt DOCX: missing word/document.xml.", true);
    }
    const result = await mammoth.extractRawText({ buffer });
    const pages = splitDocxIntoSections(result.value || "");
    return {
      pages,
      pageCount: pages.length,
      needsOcr: false,
      ocrPages: 0,
    };
  } catch (err) {
    if (err instanceof DocumentParseError) throw err;
    throw new DocumentParseError(
      `Corrupt or unreadable DOCX file: ${err instanceof Error ? err.message : String(err)}`,
      true
    );
  }
}

export async function parseResumeBuffer(
  buffer: Buffer,
  mimeType: string
): Promise<ParsedDocument> {
  if (mimeType === ALLOWED_MIME_TYPES.pdf) {
    return parsePdfBuffer(buffer);
  }
  if (mimeType === ALLOWED_MIME_TYPES.docx) {
    return parseDocxBuffer(buffer);
  }
  throw new DocumentParseError(`Unsupported MIME type: ${mimeType}`, true);
}
