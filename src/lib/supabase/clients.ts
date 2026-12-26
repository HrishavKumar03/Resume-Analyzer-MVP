import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../config";

export function createSupabaseAnonClient(): SupabaseClient {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error(
      "Supabase URL and Anon Key are required in .env.local when DATA_BACKEND=supabase."
    );
  }
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * User-scoped Supabase client forwarding the authenticated JWT so Postgres
 * Row Level Security (RLS) policies enforce workspace membership on every row.
 */
export function createSupabaseUserClient(accessToken: string): SupabaseClient {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error(
      "Supabase URL and Anon Key are required when DATA_BACKEND=supabase."
    );
  }
  return createClient(cfg.url, cfg.anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Service-role client strictly for background queue worker operations
 * (atomic SKIP LOCKED task claiming & writing validated results).
 * Never expose to browser or untrusted AI layer.
 */
export function createSupabaseServiceClient(): SupabaseClient {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.serviceRoleKey) {
    throw new Error(
      "Supabase URL and Service Role Key are required for the Supabase queue worker."
    );
  }
  return createClient(cfg.url, cfg.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
