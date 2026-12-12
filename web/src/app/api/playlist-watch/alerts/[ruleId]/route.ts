import { supabaseServer } from "@/lib/supabase/server";
import { supabaseService } from "@/lib/supabase/service";
import { apiJsonErr, apiJsonOk, readJsonBodyOptional } from "@/lib/api/server";
import { requirePlaylistWatchAccess } from "@/lib/playlistWatch/access";
import { parseAlertPlaylistIds } from "@/lib/playlistWatch/alertRulePayload";

function toPositiveNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ ruleId: string }> },
) {
  const params = await ctx.params;
  const ruleId = Number(params.ruleId);
  if (!Number.isInteger(ruleId) || ruleId <= 0) return apiJsonErr("invalid_rule_id", 400);

  const sb = await supabaseServer();
  const auth = await requirePlaylistWatchAccess(sb);
  if (!auth.ok) return auth.response;

  const body = await readJsonBodyOptional(req);
  const minAbsoluteJump = toPositiveNumber(body.minAbsoluteJump);
  const minPercentJump = toPositiveNumber(body.minPercentJump);
  const comparisonWindowDays = Math.max(1, Math.min(30, Math.round(Number(body.comparisonWindowDays ?? 7) || 7)));
  const playlistIds = parseAlertPlaylistIds(body.playlistIds);
  if (playlistIds === null) return apiJsonErr("invalid_playlist_scope", 400);
  if (minAbsoluteJump === null && minPercentJump === null) return apiJsonErr("threshold_required", 400);

  const svc = supabaseService().schema("playlist_watch");
  const { error } = await svc.rpc("save_alert_rule", {
    p_rule_id: ruleId,
    p_user_id: auth.user.id,
    p_recipient_email: String(body.recipientEmail ?? auth.user.email ?? "").trim(),
    p_rule_name: String(body.ruleName ?? "Playlist follower spike").trim() || "Playlist follower spike",
    p_is_active: body.isActive !== false,
    p_min_absolute_jump: minAbsoluteJump,
    p_min_percent_jump: minPercentJump,
    p_comparison_window_days: comparisonWindowDays,
    p_playlist_ids: playlistIds,
  });
  if (error?.code === "P0002") return apiJsonErr("not_found", 404);
  if (error) return apiJsonErr(error.message, 500);

  return apiJsonOk({ id: ruleId });
}

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ ruleId: string }> },
) {
  const params = await ctx.params;
  const ruleId = Number(params.ruleId);
  if (!Number.isInteger(ruleId) || ruleId <= 0) return apiJsonErr("invalid_rule_id", 400);

  const sb = await supabaseServer();
  const auth = await requirePlaylistWatchAccess(sb);
  if (!auth.ok) return auth.response;

  const svc = supabaseService().schema("playlist_watch");
  const { error } = await svc.from("alert_rules").delete().eq("id", ruleId).eq("user_id", auth.user.id);
  if (error) return apiJsonErr(error.message, 500);

  return apiJsonOk({ id: ruleId });
}
