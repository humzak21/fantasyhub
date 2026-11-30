-- A take can resolve on a date or at a milestone in the author's own words
-- (20261129120000_takes_custom_milestones.sql).
--
-- Asserts the three biconditional target checks (each milestone column set
-- exactly when its type is chosen), the label's trim and length, that an author
-- cannot move a date or a label once posted, and that the log records both.
--
-- Everything is rolled back. The season is a year no real season can hold.

begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

insert into auth.users (id, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin@example.com'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'author@example.com');

-- aaaa is the admin: a league_admins row, not an email claim.
insert into public.league_admins (user_id)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict (user_id) do nothing;

insert into public.member_approvals (user_id, status)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'approved')
on conflict (user_id) do update set status = excluded.status;

insert into public.seasons (id, year, start_date, timezone)
values ('11111111-1111-4111-8111-111111111111', 1903, date '2026-09-08', 'America/New_York');

set local request.jwt.claims to
  '{"role":"authenticated","sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","email":"author@example.com"}';
set local role authenticated;

select lives_ok(
  $$insert into public.takes (id, season_id, body, target_type, target_date)
    values ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111',
            'A first moves by the deadline', 'date', date '2026-12-02')$$,
  'a member posts a take on a date');

select lives_ok(
  $$insert into public.takes (id, season_id, body, target_type, target_label)
    values ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111',
            'Jits wins a title', 'custom', 'Before the next NFL season')$$,
  'a member posts a take in their own words');

select throws_ok(
  $$insert into public.takes (season_id, body, target_type)
    values ('11111111-1111-4111-8111-111111111111', 'x', 'date')$$,
  '23514', null, 'a date take needs its date');

select throws_ok(
  $$insert into public.takes (season_id, body, target_type)
    values ('11111111-1111-4111-8111-111111111111', 'x', 'custom')$$,
  '23514', null, 'a custom take needs its words');

select throws_ok(
  $$insert into public.takes (season_id, body, target_type, target_date)
    values ('11111111-1111-4111-8111-111111111111', 'x', 'end_of_season', date '2026-12-02')$$,
  '23514', null, 'a date cannot ride along on another milestone');

select throws_ok(
  $$insert into public.takes (season_id, body, target_type, target_week, target_label)
    values ('11111111-1111-4111-8111-111111111111', 'x', 'week', 3, 'By 2028')$$,
  '23514', null, 'words cannot ride along on a week');

select throws_ok(
  $$insert into public.takes (season_id, body, target_type, target_label)
    values ('11111111-1111-4111-8111-111111111111', 'x', 'custom', '  By 2028  ')$$,
  '23514', null, 'the words are stored trimmed');

select throws_ok(
  $$insert into public.takes (season_id, body, target_type, target_label)
    values ('11111111-1111-4111-8111-111111111111', 'x', 'custom', repeat('x', 81))$$,
  '23514', null, 'the words are 80 characters at most');

select throws_ok(
  $$update public.takes set target_date = date '2026-12-09'
    where id = '22222222-2222-4222-8222-222222222222'$$,
  '23514', null, 'the author cannot move the date');

select throws_ok(
  $$update public.takes set target_label = 'By 2030'
    where id = '33333333-3333-4333-8333-333333333333'$$,
  '23514', null, 'the author cannot reword the milestone');

reset role;

select is(
  (select changes -> 'milestone' ->> 'label' from public.take_events
    where take_id = '33333333-3333-4333-8333-333333333333' and event_type = 'posted'),
  'Before the next NFL season', 'the log records the words a take was posted with');

-- The admin may move the milestone, and the log keeps both sides.
set local request.jwt.claims to
  '{"role":"authenticated","sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}';
set local role authenticated;

update public.takes
set target_type = 'custom', target_date = null, target_label = 'By the draft'
where id = '22222222-2222-4222-8222-222222222222';

reset role;

select is(
  (select changes -> 'milestone' ->> 'fromDate' || ' -> ' || (changes -> 'milestone' ->> 'label')
     from public.take_events
    where take_id = '22222222-2222-4222-8222-222222222222' and event_type = 'edited'),
  '2026-12-02 -> By the draft', 'a moved milestone is logged from its date to its words');

select * from finish();

rollback;
