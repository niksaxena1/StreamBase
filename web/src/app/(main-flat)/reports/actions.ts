"use server";

import { revalidatePath } from "next/cache";

import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { rotateSharedReportToken, setSharedReportEnabled } from "@/lib/reports/sharedReports.server";

type ActionResult = { ok: true; token?: string } | { ok: false; error: string };

async function requireAdmin(): Promise<string | null> {
  const { user, isAdmin } = await getRequestAppContext();
  return user && isAdmin ? null : "Not allowed";
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export async function setReportSharingAction(slug: string, enabled: boolean): Promise<ActionResult> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, error: denied };
  if (!SLUG_RE.test(slug)) return { ok: false, error: "Unknown report" };
  const res = await setSharedReportEnabled(slug, enabled);
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath("/reports");
  revalidatePath(`/reports/${slug}`);
  return { ok: true };
}

export async function rotateReportLinkAction(slug: string): Promise<ActionResult> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, error: denied };
  if (!SLUG_RE.test(slug)) return { ok: false, error: "Unknown report" };
  const res = await rotateSharedReportToken(slug);
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath("/reports");
  revalidatePath(`/reports/${slug}`);
  return { ok: true, token: res.token };
}
