import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";
import { getBackendConfig } from "./backend";

let cachedClient: SupabaseClient | null | undefined;

export function getSupabaseClient(): SupabaseClient | null {
  if (typeof window === "undefined") return null;
  if (cachedClient !== undefined) return cachedClient;

  const config = getBackendConfig();
  if (!config) {
    cachedClient = null;
    return null;
  }

  cachedClient = createClient(config.url, config.anonKey);
  return cachedClient;
}

export async function getSyncSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client.auth.getSession();
    if (error) return null;
    return data.session ?? null;
  } catch (error) {
    console.warn("getSyncSession failed", error);
    return null;
  }
}

export async function getSyncAccessToken(): Promise<string | null> {
  try {
    const session = await getSyncSession();
    return session?.access_token ?? null;
  } catch (error) {
    console.warn("getSyncAccessToken failed", error);
    return null;
  }
}

export function syncStorageKey(): string | null {
  const config = getBackendConfig();
  if (!config) return null;

  try {
    const url = new URL(config.url);
    const projectRef = url.hostname.split(".")[0];
    if (!projectRef) return null;
    return `sb-${projectRef}-auth-token`;
  } catch (error) {
    console.warn("syncStorageKey failed", error);
    return null;
  }
}
