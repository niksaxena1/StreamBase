import "server-only";

import { supabaseService } from "@/lib/supabase/service";

/**
 * Shared reports live in public.shared_reports, which only the service role can read
 * (public sign-up is open, so nothing here may be readable by `authenticated`).
 * Callers gate access: admin pages check isAdmin, the share page needs the secret token.
 */

export type SharedReportRow = {
  slug: string;
  kind: string;
  title: string;
  payload: unknown;
  shareToken: string;
  shareEnabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SharedReportSummary = Omit<SharedReportRow, "payload">;

type DbRow = {
  slug: string;
  kind: string;
  title: string;
  payload?: unknown;
  share_token: string;
  share_enabled: boolean;
  created_at: string;
  updated_at: string;
};

const SUMMARY_COLUMNS = "slug, kind, title, share_token, share_enabled, created_at, updated_at";

function toSummary(r: DbRow): SharedReportSummary {
  return {
    slug: r.slug,
    kind: r.kind,
    title: r.title,
    shareToken: r.share_token,
    shareEnabled: r.share_enabled,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type LoadResult<T> = { status: "ok"; data: T } | { status: "error"; message: string };

export async function listSharedReports(): Promise<LoadResult<SharedReportSummary[]>> {
  const { data, error } = await supabaseService()
    .from("shared_reports")
    .select(SUMMARY_COLUMNS)
    .order("updated_at", { ascending: false });
  if (error) return { status: "error", message: error.message };
  return { status: "ok", data: (data ?? []).map((r) => toSummary(r as DbRow)) };
}

export async function getSharedReportBySlug(slug: string): Promise<LoadResult<SharedReportRow | null>> {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) return { status: "ok", data: null };
  const { data, error } = await supabaseService()
    .from("shared_reports")
    .select(`${SUMMARY_COLUMNS}, payload`)
    .eq("slug", slug)
    .maybeSingle();
  if (error) return { status: "error", message: error.message };
  if (!data) return { status: "ok", data: null };
  return { status: "ok", data: { ...toSummary(data as DbRow), payload: (data as DbRow).payload } };
}

/** Public read for the share page: only an enabled link with the exact token. */
export async function getSharedReportByToken(token: string): Promise<SharedReportRow | null> {
  if (!/^[a-f0-9]{32,128}$/.test(token)) return null;
  const { data, error } = await supabaseService()
    .from("shared_reports")
    .select(`${SUMMARY_COLUMNS}, payload`)
    .eq("share_token", token)
    .eq("share_enabled", true)
    .maybeSingle();
  if (error || !data) return null;
  return { ...toSummary(data as DbRow), payload: (data as DbRow).payload };
}

export async function setSharedReportEnabled(slug: string, enabled: boolean) {
  const { error } = await supabaseService()
    .from("shared_reports")
    .update({ share_enabled: enabled })
    .eq("slug", slug);
  return error ? { ok: false as const, error: error.message } : { ok: true as const };
}

/** Issues a new secret link; the old link stops working at once. */
export async function rotateSharedReportToken(slug: string) {
  const token = randomToken();
  const { error } = await supabaseService()
    .from("shared_reports")
    .update({ share_token: token, share_enabled: true })
    .eq("slug", slug);
  return error ? { ok: false as const, error: error.message } : { ok: true as const, token };
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
