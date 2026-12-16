alter table ops.pipeline_alerts
  add column claim_token uuid,
  add column claim_expires_at timestamptz;

drop function public.pipeline_claim_alerts();
drop function public.pipeline_mark_alert(bigint, text);

CREATE OR REPLACE FUNCTION public.pipeline_claim_alerts()
 RETURNS TABLE(id bigint, subject text, body text, claim_token uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'ops', 'pg_temp'
AS $function$
  update ops.pipeline_alerts a
  set send_attempts = a.send_attempts + 1,
      claim_token = gen_random_uuid(),
      claim_expires_at = now() + interval '10 minutes'
  where a.sent_at is null and a.send_attempts < 5
    and (a.claim_expires_at is null or a.claim_expires_at <= now())
  returning a.id, a.subject, a.body, a.claim_token;
$function$
;

CREATE OR REPLACE FUNCTION public.pipeline_mark_alert(p_id bigint, p_claim_token uuid, p_error text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'ops', 'pg_temp'
AS $function$
  update ops.pipeline_alerts
  set sent_at = case when p_error is null then now() else sent_at end,
      send_error = p_error,
      claim_token = null,
      claim_expires_at = null
  where id = p_id and sent_at is null
    and claim_token = p_claim_token and claim_expires_at > now();
$function$
;

revoke all on function public.pipeline_claim_alerts(), public.pipeline_mark_alert(bigint, uuid, text)
  from public, anon, authenticated;
grant execute on function public.pipeline_claim_alerts(), public.pipeline_mark_alert(bigint, uuid, text)
  to service_role;
notify pgrst, 'reload schema';
