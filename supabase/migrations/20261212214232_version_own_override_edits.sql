create table ops.own_override_revision (
  singleton boolean primary key check (singleton),
  revision bigint not null default 0
);
insert into ops.own_override_revision (singleton) values (true);

create function ops.bump_own_override_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update ops.own_override_revision set revision = revision + 1 where singleton;
  return null;
end;
$function$;
revoke all on function ops.bump_own_override_revision() from public, anon, authenticated;
grant execute on function ops.bump_own_override_revision() to service_role;

create trigger own_override_revision
before insert or update or delete or truncate on public.track_daily_stream_overrides
for each statement execute function ops.bump_own_override_revision();

CREATE OR REPLACE FUNCTION public.spotibase_override_version()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT 'own-v2-' || revision::text
  FROM ops.own_override_revision
  WHERE singleton;
$function$;
