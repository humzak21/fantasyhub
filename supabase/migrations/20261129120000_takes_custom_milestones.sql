-- A take can resolve on a date of the author's choosing, or at a milestone
-- they describe in their own words ("Before the next NFL season", "By 2028").
--
-- Until now a take resolved at a fantasy week or at one of the season's two
-- ends, which leaves nowhere to put a take about the trade deadline, the
-- draft, or a career. Two new `target_type` values, each with its own column:
--
--   * `date`   -> `target_date`, a calendar date. The board sorts it among the
--                 weeks by the week it falls in, and after the season by date.
--   * `custom` -> `target_label`, free text of at most 80 characters, trimmed.
--                 The board sorts these last: nothing says when they arrive.
--
-- Each column is set if and only if its type is chosen, the same biconditional
-- `takes_target_week_check` holds for a week, so a row can never carry two
-- milestones and an author can never leave one blank.
--
-- The milestone stays fixed for the author once posted, so
-- `takes_guard_author_update()` gains the two columns, and `log_take_event()`
-- records them in `changes.milestone` (`date` / `fromDate`, `label` /
-- `fromLabel`) and counts a move of either as an admin act.
-- `src/components/takes/milestones.js` is the client mirror.

ALTER TABLE "public"."takes"
  ADD COLUMN IF NOT EXISTS "target_date" date,
  ADD COLUMN IF NOT EXISTS "target_label" text;

COMMENT ON COLUMN "public"."takes"."target_date" IS
  'Set if and only if target_type = ''date'': the calendar day the take resolves on.';
COMMENT ON COLUMN "public"."takes"."target_label" IS
  'Set if and only if target_type = ''custom'': the author''s own words for when the take resolves, e.g. ''Before the next NFL season''. Trimmed, 1-80 characters.';

ALTER TABLE "public"."takes" DROP CONSTRAINT IF EXISTS "takes_target_type_check";
ALTER TABLE "public"."takes"
  ADD CONSTRAINT "takes_target_type_check"
  CHECK (("target_type" = ANY (ARRAY[
    'week'::"text", 'end_of_regular_season'::"text", 'end_of_season'::"text",
    'date'::"text", 'custom'::"text"])));

ALTER TABLE "public"."takes" DROP CONSTRAINT IF EXISTS "takes_target_date_check";
ALTER TABLE "public"."takes"
  ADD CONSTRAINT "takes_target_date_check"
  CHECK ((("target_type" = 'date'::"text") = ("target_date" IS NOT NULL)));

ALTER TABLE "public"."takes" DROP CONSTRAINT IF EXISTS "takes_target_label_check";
ALTER TABLE "public"."takes"
  ADD CONSTRAINT "takes_target_label_check"
  CHECK ((("target_type" = 'custom'::"text") = ("target_label" IS NOT NULL))
         AND ("target_label" IS NULL
              OR ("target_label" = btrim("target_label")
                  AND char_length("target_label") BETWEEN 1 AND 80)));

-- ---------------------------------------------------------------------------
-- The author may not move the milestone, however it is spelled
-- ---------------------------------------------------------------------------
-- The 20260831150000 function with the two new columns in its list.

CREATE OR REPLACE FUNCTION "public"."takes_guard_author_update"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  BEGIN
    IF public.can_write_league() THEN
      RETURN NEW;
    END IF;

    -- Everything an author may not move. `body` and `wager` are the two
    -- columns deliberately missing from this list.
    IF NEW.season_id    IS DISTINCT FROM OLD.season_id
    OR NEW.user_id      IS DISTINCT FROM OLD.user_id
    OR NEW.target_type  IS DISTINCT FROM OLD.target_type
    OR NEW.target_week  IS DISTINCT FROM OLD.target_week
    OR NEW.target_date  IS DISTINCT FROM OLD.target_date
    OR NEW.target_label IS DISTINCT FROM OLD.target_label
    OR NEW.status       IS DISTINCT FROM OLD.status
    OR NEW.resolved_at  IS DISTINCT FROM OLD.resolved_at
    OR NEW.resolved_by  IS DISTINCT FROM OLD.resolved_by
    OR NEW.created_at   IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Only the body and wager of a take may be edited'
        USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
  END;
  $$;

ALTER FUNCTION "public"."takes_guard_author_update"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION "public"."takes_guard_author_update"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."takes_guard_author_update"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."takes_guard_author_update"() FROM "authenticated";

-- ---------------------------------------------------------------------------
-- The log records the new milestone columns
-- ---------------------------------------------------------------------------
-- The 20260915190000 function, with `date` and `label` beside `week` in the
-- milestone diff and in the member-edit predicate. Nothing else changes.

CREATE OR REPLACE FUNCTION "public"."log_take_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  DECLARE
    v_actor       uuid := auth.uid();
    v_admin       boolean := public.is_admin();
    v_changes     jsonb := '{}'::jsonb;
    v_at          timestamptz;
    v_member_edit boolean;
  BEGIN
    IF TG_OP = 'INSERT' THEN
      INSERT INTO public.take_events
        (take_id, season_id, event_type, actor_id, changes, created_at, acted_as_admin)
      VALUES
        (NEW.id, NEW.season_id, 'posted', COALESCE(v_actor, NEW.user_id),
         jsonb_build_object(
           'body',      jsonb_build_object('to', NEW.body),
           'wager',     jsonb_build_object('to', NEW.wager),
           'milestone', jsonb_build_object(
             'to', NEW.target_type, 'week', NEW.target_week,
             'date', NEW.target_date, 'label', NEW.target_label)),
         COALESCE(NEW.created_at, now()),
         v_admin AND (v_actor IS DISTINCT FROM NEW.user_id OR NEW.status <> 'pending'));
      RETURN NEW;
    END IF;

    IF NEW.body IS DISTINCT FROM OLD.body THEN
      v_changes := v_changes ||
        jsonb_build_object('body', jsonb_build_object('from', OLD.body, 'to', NEW.body));
    END IF;

    IF NEW.wager IS DISTINCT FROM OLD.wager THEN
      v_changes := v_changes ||
        jsonb_build_object('wager', jsonb_build_object('from', OLD.wager, 'to', NEW.wager));
    END IF;

    IF NEW.target_type  IS DISTINCT FROM OLD.target_type
    OR NEW.target_week  IS DISTINCT FROM OLD.target_week
    OR NEW.target_date  IS DISTINCT FROM OLD.target_date
    OR NEW.target_label IS DISTINCT FROM OLD.target_label THEN
      v_changes := v_changes || jsonb_build_object('milestone', jsonb_build_object(
        'from',      OLD.target_type,  'fromWeek', OLD.target_week,
        'fromDate',  OLD.target_date,  'fromLabel', OLD.target_label,
        'to',        NEW.target_type,  'week',     NEW.target_week,
        'date',      NEW.target_date,  'label',    NEW.target_label));
    END IF;

    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      v_changes := v_changes ||
        jsonb_build_object('author', jsonb_build_object('from', OLD.user_id, 'to', NEW.user_id));
    END IF;

    IF v_changes <> '{}'::jsonb THEN
      -- The `takes author edit` policy plus `takes_guard_author_update()`,
      -- restated over OLD and NEW: what this statement would have been allowed
      -- to do had the caller not been the admin.
      v_member_edit := v_actor IS NOT NULL
        AND v_actor = OLD.user_id
        AND NEW.user_id = OLD.user_id
        AND OLD.status = 'pending'
        AND NEW.status = 'pending'
        AND now() < OLD.created_at + interval '72 hours'
        AND NEW.target_type  IS NOT DISTINCT FROM OLD.target_type
        AND NEW.target_week  IS NOT DISTINCT FROM OLD.target_week
        AND NEW.target_date  IS NOT DISTINCT FROM OLD.target_date
        AND NEW.target_label IS NOT DISTINCT FROM OLD.target_label;

      v_at := CASE WHEN NEW.edited_at IS DISTINCT FROM OLD.edited_at
                   THEN NEW.edited_at ELSE now() END;

      INSERT INTO public.take_events
        (take_id, season_id, event_type, actor_id, changes, created_at, acted_as_admin)
      VALUES
        (NEW.id, NEW.season_id, 'edited', COALESCE(v_actor, NEW.user_id), v_changes,
         COALESCE(v_at, now()),
         v_admin AND NOT v_member_edit);
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NEW.status = 'pending' THEN
        INSERT INTO public.take_events
          (take_id, season_id, event_type, actor_id, changes, created_at, acted_as_admin)
        VALUES
          (NEW.id, NEW.season_id, 'reopened', COALESCE(v_actor, OLD.resolved_by),
           jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status)),
           now(),
           v_admin);
      ELSE
        v_at := CASE WHEN NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
                     THEN NEW.resolved_at ELSE now() END;

        INSERT INTO public.take_events
          (take_id, season_id, event_type, actor_id, changes, created_at, acted_as_admin)
        VALUES
          (NEW.id, NEW.season_id, 'graded', COALESCE(NEW.resolved_by, v_actor),
           jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status)),
           COALESCE(v_at, now()),
           v_admin);
      END IF;
    END IF;

    RETURN NEW;
  END;
  $$;

ALTER FUNCTION "public"."log_take_event"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION "public"."log_take_event"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."log_take_event"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."log_take_event"() FROM "authenticated";

COMMENT ON COLUMN "public"."take_events"."changes" IS
  'What moved, as {field: {from, to}}: body, wager, milestone ({from, fromWeek, fromDate, fromLabel, to, week, date, label}), author (user ids), status. Old values exist only inside the trigger, so this is the one chance to capture them. Backfilled rows carry {"backfilled": true} instead and no diff -- they predate the log and inventing a "from" would be fabrication.';
