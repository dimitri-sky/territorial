import { loadEnv } from "./env.ts";

loadEnv();

function supabaseUrl(): string {
  return (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
}

function supabaseKey(): string {
  return process.env.SUPABASE_SECRET_KEY ?? "";
}

function headers(): Record<string, string> {
  const key = supabaseKey();
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };
}

export function dbConfigured(): boolean {
  return Boolean(supabaseUrl() && supabaseKey());
}

async function request<T>(path: string, init: RequestInit): Promise<T | null> {
  if (!dbConfigured()) return null;
  try {
    const res = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
      ...init,
      headers: {
        ...headers(),
        "User-Agent": "Territorial2-server/2.0",
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(`[db] ${init.method ?? "GET"} ${path} ${res.status} ${body.slice(0, 200)}`);
      return null;
    }
    if (res.status === 204) return [] as T;
    return (await res.json()) as T;
  } catch (err) {
    console.warn(`[db] ${path} failed`, err);
    return null;
  }
}

export function dbSelect<T>(table: string, query: string): Promise<T | null> {
  return request<T>(`${table}?${query}`, { method: "GET" });
}

export function dbInsert<T>(table: string, row: Record<string, unknown> | Record<string, unknown>[]): Promise<T | null> {
  return request<T>(table, { method: "POST", body: JSON.stringify(row) });
}

export function dbUpdate<T>(table: string, query: string, row: Record<string, unknown>): Promise<T | null> {
  return request<T>(`${table}?${query}`, { method: "PATCH", body: JSON.stringify(row) });
}

export function dbDelete<T>(table: string, query: string): Promise<T | null> {
  return request<T>(`${table}?${query}`, { method: "DELETE" });
}
