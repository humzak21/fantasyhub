-- League chat on Claude: which Claude model answers, chosen by an admin for
-- everybody, and what each question cost in cached tokens.
--
-- `league_chat_settings` is one row. `claude_model` is the model the
-- `league-chat` edge function asks when a member has Claude selected in the
-- chat window (the default engine); a member can switch their own chat to
-- Gemma, which stays on the LLM_* secrets. The model list an admin picks from
-- is `CLAUDE_MODELS` in services/leagueChatModels.js, and the function falls
-- back to the default for anything not on it, so the check here only keeps
-- out what is plainly not a Claude model id.
--
-- Public read like every league table (the chat window names the model it is
-- talking to), `is_admin()` write, the model column only. Who changed it and
-- when is stamped here, not sent by the client.
--
-- Applied on merge by deploy-migrations.yml — never also by hand.

CREATE TABLE IF NOT EXISTS "public"."league_chat_settings" (
    "id" boolean DEFAULT true NOT NULL PRIMARY KEY,
    "claude_model" "text" DEFAULT 'claude-sonnet-5-5' NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid" REFERENCES "auth"."users"("id") ON DELETE SET NULL,
    CONSTRAINT "league_chat_settings_singleton" CHECK ("id"),
    CONSTRAINT "league_chat_settings_claude_model_check" CHECK ("claude_model" ~ '^claude-[a-z0-9-]+$')
);

COMMENT ON TABLE "public"."league_chat_settings" IS
  'The league chat''s settings, one row: the Claude model every member''s chat asks when Claude is selected. Admin-write.';

INSERT INTO "public"."league_chat_settings" ("id") VALUES (true) ON CONFLICT ("id") DO NOTHING;

CREATE OR REPLACE FUNCTION "public"."stamp_league_chat_settings"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "league_chat_settings_stamp" ON "public"."league_chat_settings";
CREATE TRIGGER "league_chat_settings_stamp"
  BEFORE UPDATE ON "public"."league_chat_settings"
  FOR EACH ROW EXECUTE FUNCTION "public"."stamp_league_chat_settings"();

ALTER TABLE "public"."league_chat_settings" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read league_chat_settings" ON "public"."league_chat_settings";
CREATE POLICY "Public read league_chat_settings" ON "public"."league_chat_settings"
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin update league_chat_settings" ON "public"."league_chat_settings";
CREATE POLICY "Admin update league_chat_settings" ON "public"."league_chat_settings"
  FOR UPDATE TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());

REVOKE ALL ON TABLE "public"."league_chat_settings" FROM "anon", "authenticated";
GRANT SELECT ON TABLE "public"."league_chat_settings" TO "anon", "authenticated";
GRANT UPDATE ("claude_model") ON TABLE "public"."league_chat_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."league_chat_settings" TO "service_role";

REVOKE ALL ON FUNCTION "public"."stamp_league_chat_settings"() FROM PUBLIC, "anon", "authenticated";

-- Claude bills cached input separately, so the log keeps both halves:
-- `prompt_tokens` stays the uncached input, as it was for Gemma.
ALTER TABLE "public"."chat_log" ADD COLUMN IF NOT EXISTS "cache_read_tokens" integer;
ALTER TABLE "public"."chat_log" ADD COLUMN IF NOT EXISTS "cache_write_tokens" integer;
