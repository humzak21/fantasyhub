-- League chat settings: what `20261130120000_league_chat_claude.sql` makes true.
--
--   * there is one row, and it starts on Claude Sonnet 5.5;
--   * anyone can read it, so the chat window can name its model;
--   * only an admin can change the model, and the change is stamped with who;
--   * a value that is not a Claude model id is refused.
--
-- Everything is rolled back.

begin;

create extension if not exists pgtap with schema extensions;

select plan(7);

insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin@example.com'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'member@example.com');
insert into public.league_admins (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

select is(
  (select claude_model from public.league_chat_settings),
  'claude-sonnet-5-5',
  'the chat starts on Claude Sonnet 5.5'
);

set local role anon;
select is(
  (select count(*)::int from public.league_chat_settings),
  1,
  'a visitor can read the one settings row'
);
reset role;

set local request.jwt.claims to
  '{"role":"authenticated","sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}';
set local role authenticated;
update public.league_chat_settings set claude_model = 'claude-opus-5-5';
reset role;

select is(
  (select claude_model from public.league_chat_settings),
  'claude-sonnet-5-5',
  'a member''s update changes nothing'
);

set local request.jwt.claims to
  '{"role":"authenticated","sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}';
set local role authenticated;
update public.league_chat_settings set claude_model = 'claude-opus-5-5';

select throws_ok(
  $$ update public.league_chat_settings set updated_by = null $$,
  '42501', null,
  'an admin can change the model and nothing else'
);
reset role;

select is(
  (select claude_model from public.league_chat_settings),
  'claude-opus-5-5',
  'an admin can change the model'
);

select is(
  (select updated_by from public.league_chat_settings),
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
  'the change is stamped with the admin who made it'
);

select throws_ok(
  $$ update public.league_chat_settings set claude_model = 'gpt-5' $$,
  '23514', null,
  'a value that is not a Claude model id is refused'
);

select * from finish();

rollback;
