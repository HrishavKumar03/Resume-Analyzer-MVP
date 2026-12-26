import { getSupabaseConfig } from "../config";
import { sanitizeFilename } from "../storage";
import {
  createSupabaseServiceClient,
  createSupabaseUserClient,
} from "./clients";

export async function saveSupabasePrivateObject(
  accessToken: string,
  workspaceId: string,
  batchId: string,
  contentHash: string,
  filename: string,
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  const cfg = getSupabaseConfig();
  const safeName = sanitizeFilename(filename);
  const storageKey = `${workspaceId}/${batchId}/${contentHash.slice(0, 16)}_${safeName}`;

  const client = createSupabaseUserClient(accessToken);
  const { error } = await client.storage
    .from(cfg.storageBucket)
    .upload(storageKey, buffer, {
      contentType: mimeType,
      upsert: true,
    });

  if (error) {
    throw new Error(`Supabase Storage upload failed: ${error.message}`);
  }
  return storageKey;
}

export async function readSupabasePrivateObjectAsUser(
  accessToken: string,
  storageKey: string
): Promise<Buffer> {
  const cfg = getSupabaseConfig();
  const client = createSupabaseUserClient(accessToken);
  const { data, error } = await client.storage
    .from(cfg.storageBucket)
    .download(storageKey);

  if (error || !data) {
    throw new Error(
      `Supabase Storage download failed: ${error?.message || "not found"}`
    );
  }
  return Buffer.from(await data.arrayBuffer());
}

export async function readSupabasePrivateObjectAsWorker(
  storageKey: string
): Promise<Buffer> {
  const cfg = getSupabaseConfig();
  const client = createSupabaseServiceClient();
  const { data, error } = await client.storage
    .from(cfg.storageBucket)
    .download(storageKey);

  if (error || !data) {
    throw new Error(
      `Supabase Storage worker download failed: ${error?.message || "not found"}`
    );
  }
  return Buffer.from(await data.arrayBuffer());
}

export async function deleteSupabasePrivateObject(
  accessToken: string,
  storageKey: string
): Promise<boolean> {
  const cfg = getSupabaseConfig();
  const client = createSupabaseUserClient(accessToken);
  const { error } = await client.storage
    .from(cfg.storageBucket)
    .remove([storageKey]);
  return !error;
}
