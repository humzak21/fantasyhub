-- The playoff bracket opens when the last regular week is scored and closes
-- at 8:15 PM ET on the Thursday of the first postseason week, unless an admin
-- forces it. Everything is rolled back.

begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

-- A made-up year on the real 2026 calendar: week 1 starts Tuesday 2026-09-08,
-- 14 regular weeks, so week 15's Thursday is 2026-12-17 and the deadline is
-- 2026-12-18 01:15 UTC.
insert into public.seasons (id, year, name, is_active, start_date, timezone, regular_season_weeks)
values ('00000000-0000-0000-0000-0000000b0001', 1908, 'Bracket window test', false, '2026-09-08', 'America/New_York', 14);

insert into public.teams (id, season_id, name, owner)
values ('00000000-0000-0000-0000-0000000b0101', '00000000-0000-0000-0000-0000000b0001', 'A', 'Owner A'),
       ('00000000-0000-0000-0000-0000000b0102', '00000000-0000-0000-0000-0000000b0001', 'B', 'Owner B');

insert into public.games (id, season_id, week, type, team1_id, team2_id)
values ('00000000-0000-0000-0000-0000000b0201', '00000000-0000-0000-0000-0000000b0001', 14, 'regular',
        '00000000-0000-0000-0000-0000000b0101', '00000000-0000-0000-0000-0000000b0102');

create function pg_temp.state()
returns jsonb language sql as $$
  select public.playoff_bracket_state('00000000-0000-0000-0000-0000000b0001');
$$;

select is(public.playoff_bracket_deadline('00000000-0000-0000-0000-0000000b0001'),
  '2026-12-18 01:15:00+00'::timestamptz,
  'the deadline is 8:15 PM ET on the Thursday of week 15');

-- now() is fixed for the transaction, so the tests move the deadline rather
-- than the clock: an explicit one a day away.
insert into public.playoff_config (season_id, submission_deadline)
values ('00000000-0000-0000-0000-0000000b0001', now() + interval '1 day');

select is(pg_temp.state() ->> 'reason', 'awaiting_scores', 'closed until week 14 is scored');
select is((pg_temp.state() ->> 'is_open')::boolean, false, 'not open without scores');

update public.games set team1_score = 100, team2_score = 90 where id = '00000000-0000-0000-0000-0000000b0201';
select is((pg_temp.state() ->> 'is_open')::boolean, true, 'opens on its own once week 14 is scored');

update public.playoff_config set submission_deadline = now() - interval '1 minute'
where season_id = '00000000-0000-0000-0000-0000000b0001';
select is(pg_temp.state() ->> 'reason', 'deadline_passed', 'closes at the deadline');

update public.playoff_config set submissions_override = 'open'
where season_id = '00000000-0000-0000-0000-0000000b0001';
select is((pg_temp.state() ->> 'is_open')::boolean, true, 'an admin can force it open after the deadline');

update public.playoff_config set submissions_override = 'closed', submission_deadline = now() + interval '1 day'
where season_id = '00000000-0000-0000-0000-0000000b0001';
select is((pg_temp.state() ->> 'is_open')::boolean, false, 'an admin can force it closed before the deadline');

update public.playoff_config set submissions_override = null
where season_id = '00000000-0000-0000-0000-0000000b0001';

select throws_ok(
  $$ update public.playoff_config set submissions_override = 'later' where season_id = '00000000-0000-0000-0000-0000000b0001' $$,
  '23514', null, 'the override is open, closed or null');

-- No config row at all: automatic, on the derived deadline.
select is(public.playoff_bracket_state('00000000-0000-0000-0000-000000000000') ->> 'reason', 'no_season',
  'an unknown season is closed');

-- A member submits, twice. This is what caught the old ON CONFLICT target.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000b0301', 'bracket-test@example.com');
insert into public.member_approvals (user_id, status) values ('00000000-0000-0000-0000-0000000b0301', 'approved')
on conflict (user_id) do update set status = 'approved';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000b0301","role":"authenticated"}', true);

select lives_ok(
  $$ select public.submit_playoff_picks('00000000-0000-0000-0000-0000000b0001',
       '[{"matchup_id":"championship","predicted_winner_team_id":"00000000-0000-0000-0000-0000000b0101","championship_point_total":250}]'::jsonb) $$,
  'a member can submit while open');

select lives_ok(
  $$ select public.submit_playoff_picks('00000000-0000-0000-0000-0000000b0001',
       '[{"matchup_id":"championship","predicted_winner_team_id":"00000000-0000-0000-0000-0000000b0102"}]'::jsonb) $$,
  'and resubmit, which updates the pick');

select is(
  (select predicted_winner_team_id from public.playoff_picks
   where season_id = '00000000-0000-0000-0000-0000000b0001' and matchup_id = 'championship'),
  '00000000-0000-0000-0000-0000000b0102'::uuid,
  'one row per matchup, holding the latest pick');

reset role;
update public.playoff_config set submissions_override = 'closed'
where season_id = '00000000-0000-0000-0000-0000000b0001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000b0301","role":"authenticated"}', true);

select throws_ok(
  $$ select public.submit_playoff_picks('00000000-0000-0000-0000-0000000b0001',
       '[{"matchup_id":"semi1","predicted_winner_team_id":"00000000-0000-0000-0000-0000000b0101"}]'::jsonb) $$,
  '42501', 'Bracket submissions are closed.', 'the RPC refuses a closed bracket');

select throws_ok(
  $$ insert into public.playoff_picks (user_id, season_id, matchup_id, predicted_winner_team_id)
     values ('00000000-0000-0000-0000-0000000b0301', '00000000-0000-0000-0000-0000000b0001', 'semi2',
             '00000000-0000-0000-0000-0000000b0101') $$,
  '42501', null, 'and so does a direct insert');

reset role;
set local role anon;
select lives_ok(
  $$ select public.playoff_bracket_state('00000000-0000-0000-0000-0000000b0001') $$,
  'anon can read the state, which the policies need');
select lives_ok(
  $$ select public.playoff_bracket_is_open('00000000-0000-0000-0000-0000000b0001') $$,
  'and the boolean');
reset role;

select * from finish();
rollback;
