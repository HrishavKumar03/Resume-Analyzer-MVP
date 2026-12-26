import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { APP_CONFIG, getStorageRoot } from "./config";

export const ALLOWED_MIME_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export interface FileValidationResult {
  valid: boolean;
  detectedType?: "pdf" | "docx";
  mimeType?: string;
  contentHash?: string;
  error?: string;
}

export function sanitizeFilename(filename: string): string {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(0, 120) || "resume.bin";
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Validates file size, extension, magic signature, and basic container integrity
 * per OWASP File Upload Safety guidelines.
 */
export async function validateUploadedFile(
  filename: string,
  declaredMimeType: string,
  buffer: Buffer
): Promise<FileValidationResult> {
  if (!buffer || buffer.byteLength === 0) {
    return { valid: false, error: "File is empty (0 bytes)." };
  }

  if (buffer.byteLength > APP_CONFIG.maxFileBytes) {
    return {
      valid: false,
      error: `File exceeds 5 MB limit (${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB).`,
    };
  }

  const ext = path.extname(filename).toLowerCase();
  const contentHash = computeSha256(buffer);

  // PDF check: starts with %PDF- (allow leading whitespace/BOM within first 16 bytes)
  const headAscii = buffer.subarray(0, 16).toString("latin1");
  const isPdfSignature = headAscii.includes("%PDF-");

  // ZIP/DOCX check: PK\x03\x04
  const isZipSignature =
    buffer.byteLength >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  if (ext === ".pdf" || (!ext && declaredMimeType === ALLOWED_MIME_TYPES.pdf)) {
    if (!isPdfSignature) {
      return {
        valid: false,
        contentHash,
        error: "Invalid PDF signature: file header does not begin with %PDF-.",
      };
    }
    return {
      valid: true,
      detectedType: "pdf",
      mimeType: ALLOWED_MIME_TYPES.pdf,
      contentHash,
    };
  }

  if (
    ext === ".docx" ||
    (!ext && declaredMimeType === ALLOWED_MIME_TYPES.docx)
  ) {
    if (!isZipSignature) {
      return {
        valid: false,
        contentHash,
        error: "Invalid DOCX signature: expected ZIP container header (PK).",
      };
    }
    try {
      const zip = await JSZip.loadAsync(buffer);
      const docXml = zip.file("word/document.xml");
      if (!docXml) {
        return {
          valid: false,
          contentHash,
          error: "Corrupt or non-DOCX archive: missing word/document.xml.",
        };
      }
      const xmlText = await docXml.async("text");
      if (!xmlText.includes("<w:document") && !xmlText.includes("<w:body")) {
        return {
          valid: false,
          contentHash,
          error: "Corrupt DOCX content: invalid word/document.xml structure.",
        };
      }
      return {
        valid: true,
        detectedType: "docx",
        mimeType: ALLOWED_MIME_TYPES.docx,
        contentHash,
      };
    } catch {
      return {
        valid: false,
        contentHash,
        error: "Corrupt DOCX archive: unable to decompress ZIP container.",
      };
    }
  }

  return {
    valid: false,
    contentHash,
    error: `Unsupported file type (${ext || declaredMimeType || "unknown"}). Only PDF and DOCX up to 5 MB are accepted.`,
  };
}

export function resolvePrivateStoragePath(storageKey: string): string {
  const root = path.resolve(getStorageRoot());
  const target = path.resolve(root, storageKey);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error("Invalid storage key path traversal attempt.");
  }
  return target;
}

export function savePrivateObject(
  workspaceId: string,
  batchId: string,
  contentHash: string,
  filename: string,
  buffer: Buffer
): string {
  const safeName = sanitizeFilename(filename);
  const storageKey = path.posix.join(
    workspaceId,
    batchId,
    `${contentHash.slice(0, 16)}_${safeName}`
  );
  const fullPath = resolvePrivateStoragePath(storageKey);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buffer);
  return storageKey;
}

export function readPrivateObject(storageKey: string): Buffer {
  const fullPath = resolvePrivateStoragePath(storageKey);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Private storage object not found: ${storageKey}`);
  }
  return fs.readFileSync(fullPath);
}

export function deletePrivateObject(storageKey: string): boolean {
  try {
    const fullPath = resolvePrivateStoragePath(storageKey);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
