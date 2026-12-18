-- The playoff bracket challenge opens and closes itself every year.
--
-- Until now the window was one stored timestamp, `playoff_config.
-- submission_deadline`, typed by hand each December, with a column default of
-- 2025's deadline. A season with no row was "closed" to the page and "open
-- forever" to the RPC, and a row created by any other write (the Release
-- results button upserts one) inherited 2025's deadline and was closed on
-- arrival: that is how 2026's row looked on 2026-12-17, the day of its deadline.
--
-- The rule now, decided here and nowhere else:
--
--   * Opens on its own once every regular-season game of the last regular week
--     (week `regular_season_weeks`, 14 today) has a result.
--   * Closes at 8:15 PM on the Thursday of the first postseason week (week 15),
--     wall-clock in `seasons.timezone`.
--   * An admin can force it open or closed (`submissions_override`); null is
--     automatic. A forced open ignores the deadline and the scores, a forced
--     close ignores both too, which is what "manually" means.
--   * `submission_deadline` stays as an explicit deadline that wins over the
--     derived one when set. It is nullable now with no default; null means the
--     derived Thursday.
--
-- It also fixes `submit_playoff_picks`, whose ON CONFLICT (user_id, matchup_id)
-- matched no unique index once the key became (season_id, user_id, matchup_id):
-- every submission raised 42P10.

-- ---------------------------------------------------------------------------
-- 1. Config: the override, and a deadline that can be derived
-- ---------------------------------------------------------------------------

alter table public.playoff_config
  add column if not exists submissions_override text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'playoff_config_submissions_override_check'
  ) then
    alter table public.playoff_config
      add constraint playoff_config_submissions_override_check
      check (submissions_override in ('open', 'closed'));
  end if;
end $$;

comment on column public.playoff_config.submissions_override is
  'Admin override of the bracket window: open, closed, or null for automatic (opens when the last regular week is scored, closes Thursday 8:15 PM of the first postseason week).';

alter table public.playoff_config alter column submission_deadline drop default;
alter table public.playoff_config alter column submission_deadline drop not null;

comment on column public.playoff_config.submission_deadline is
  'Explicit deadline. Null means the derived one: 8:15 PM, season time zone, Thursday of week regular_season_weeks + 1.';

-- A row that only carries 2025's old default was never given a deadline by
-- anybody. The real 2025 row and any hand-set deadline are left alone.
update public.playoff_config c
set submission_deadline = null
from public.seasons s
where s.id = c.season_id
  and s.year <> 2025
  and c.submission_deadline = '2025-12-13 01:15:00+00'::timestamptz;

-- ---------------------------------------------------------------------------
-- 2. The rule
-- ---------------------------------------------------------------------------

create or replace function public.playoff_bracket_deadline(p_season_id uuid)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select coalesce(
    c.submission_deadline,
    ((s.start_date + (7 * s.regular_season_weeks + 2))::timestamp + time '20:15')
      at time zone coalesce(s.timezone, 'America/New_York')
  )
  from public.seasons s
  left join public.playoff_config c on c.season_id = s.id
  where s.id = p_season_id;
$$;

comment on function public.playoff_bracket_deadline(uuid) is
  'The bracket deadline: playoff_config.submission_deadline, else 8:15 PM (season time zone) on the Thursday of the first postseason week.';

create or replace function public.playoff_bracket_state(p_season_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
  with season as (
    select s.id, s.regular_season_weeks
    from public.seasons s
    where s.id = p_season_id
  ),
  last_week as (
    select count(*) as games,
           count(*) filter (where g.is_completed) as scored
    from public.games g
    join season s on s.id = g.season_id
    where g.week = s.regular_season_weeks
      and g.type = 'regular'
  ),
  parts as (
    select
      (select submissions_override from public.playoff_config where season_id = p_season_id) as override,
      public.playoff_bracket_deadline(p_season_id) as deadline,
      (select regular_season_weeks from season) as opens_after_week,
      (select games > 0 and games = scored from last_week) as scores_in,
      exists (select 1 from season) as season_exists
  )
  select jsonb_build_object(
    'override', p.override,
    'deadline', p.deadline,
    'opens_after_week', p.opens_after_week,
    'scores_in', coalesce(p.scores_in, false),
    'is_open', case
      when not p.season_exists then false
      when p.override = 'open' then true
      when p.override = 'closed' then false
      else coalesce(p.scores_in, false)
           and p.deadline is not null
           and now() < p.deadline
    end,
    'reason', case
      when not p.season_exists then 'no_season'
      when p.override = 'open' then 'forced_open'
      when p.override = 'closed' then 'forced_closed'
      when p.deadline is not null and now() >= p.deadline then 'deadline_passed'
      when not coalesce(p.scores_in, false) then 'awaiting_scores'
      when p.deadline is null then 'no_deadline'
      else 'open'
    end
  )
  from parts p;
$$;

comment on function public.playoff_bracket_state(uuid) is
  'Whether the playoff bracket takes picks, and why. The one definition: submit_playoff_picks and the playoff_picks write policies all read it.';

create or replace function public.playoff_bracket_is_open(p_season_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce((public.playoff_bracket_state(p_season_id) ->> 'is_open')::boolean, false);
$$;

-- The playoff_picks policies have no TO clause, so they are evaluated under
-- anon as well, and a policy calling a function the role cannot execute
-- errors instead of denying.
grant execute on function public.playoff_bracket_deadline(uuid) to anon, authenticated, service_role;
grant execute on function public.playoff_bracket_state(uuid) to anon, authenticated, service_role;
grant execute on function public.playoff_bracket_is_open(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The write paths read it
-- ---------------------------------------------------------------------------

drop policy if exists "Users can insert own picks" on public.playoff_picks;
create policy "Users can insert own picks" on public.playoff_picks
  for insert with check (
    public.is_approved_member()
    and auth.uid() = user_id
    and public.playoff_bracket_is_open(season_id)
  );

drop policy if exists "Users can update own picks" on public.playoff_picks;
create policy "Users can update own picks" on public.playoff_picks
  for update using (
    public.is_approved_member()
    and auth.uid() = user_id
    and public.playoff_bracket_is_open(season_id)
  );

create or replace function public.submit_playoff_picks(
  p_season_id uuid,
  p_picks jsonb,
  p_championship_point_total double precision default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  pick_record jsonb;
  result_count int := 0;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to submit picks.'
      using errcode = '42501';
  end if;

  if not public.is_approved_member() then
    raise exception 'Your account has not been approved yet.'
      using errcode = '42501';
  end if;

  if not public.playoff_bracket_is_open(p_season_id) then
    raise exception 'Bracket submissions are closed.'
      using errcode = '42501';
  end if;

  for pick_record in select * from jsonb_array_elements(p_picks)
  loop
    insert into public.playoff_picks (
      user_id, season_id, matchup_id, game_id,
      predicted_winner_team_id, championship_point_total
    )
    values (
      auth.uid(),
      p_season_id,
      pick_record->>'matchup_id',
      (pick_record->>'game_id')::uuid,
      (pick_record->>'predicted_winner_team_id')::uuid,
      case
        when pick_record->>'matchup_id' = 'championship'
        then coalesce((pick_record->>'championship_point_total')::float8, p_championship_point_total)
        else null
      end
    )
    on conflict (season_id, user_id, matchup_id)
    do update set
      predicted_winner_team_id = excluded.predicted_winner_team_id,
      game_id = excluded.game_id,
      championship_point_total = excluded.championship_point_total,
      updated_at = now();

    result_count := result_count + 1;
  end loop;

  return jsonb_build_object('success', true, 'picks_submitted', result_count);
end;
$$;

alter function public.submit_playoff_picks(uuid, jsonb, double precision) owner to postgres;

comment on function public.submit_playoff_picks(uuid, jsonb, double precision) is
  'Upsert the caller''s playoff bracket picks. Requires a signed-in, approved account and an open bracket (playoff_bracket_state).';

revoke all on function public.submit_playoff_picks(uuid, jsonb, double precision) from public;
revoke all on function public.submit_playoff_picks(uuid, jsonb, double precision) from anon;
grant execute on function public.submit_playoff_picks(uuid, jsonb, double precision) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The compat view carries the new column
-- ---------------------------------------------------------------------------

create or replace view public.playoffs_2025_config with (security_invoker = true) as
  select id, season_id, submission_deadline, results_released, bracket_data,
         created_at, updated_at, submissions_override
  from public.playoff_config;
