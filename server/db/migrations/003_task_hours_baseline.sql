-- Preserve task hours that predate time-entry tracking.
--
-- legacy_real_hours is the explicit, auditable portion of tasks.real_hours
-- that is not represented by time_entries. The invariant enforced below is:
--
--   tasks.real_hours = tasks.legacy_real_hours + SUM(time_entries.hours)
--
-- Existing rows are initialized with the residual of real_hours after the
-- currently stored entries are accounted for. Rows imported after this
-- migration are initialized by the task trigger, so the backup importer keeps
-- real_hours without silently turning legacy hours into zero.

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS legacy_real_hours numeric(12, 2);

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS legacy_hours_initialized_at timestamptz;

UPDATE tasks AS task
SET legacy_real_hours = GREATEST(
      COALESCE(task.real_hours, 0) - COALESCE((
        SELECT SUM(entry.hours)
        FROM time_entries AS entry
        WHERE entry.task_id = task.id
      ), 0),
      0
    ),
    real_hours = GREATEST(
      COALESCE(task.real_hours, 0),
      COALESCE((
        SELECT SUM(entry.hours)
        FROM time_entries AS entry
        WHERE entry.task_id = task.id
      ), 0)
    ),
    legacy_hours_initialized_at = now()
WHERE task.legacy_hours_initialized_at IS NULL;

ALTER TABLE tasks
  ALTER COLUMN legacy_real_hours SET DEFAULT 0;

ALTER TABLE tasks
  ALTER COLUMN legacy_real_hours SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'tasks_legacy_real_hours_nonnegative'
      AND conrelid = 'tasks'::regclass
  ) THEN
    ALTER TABLE tasks
      ADD CONSTRAINT tasks_legacy_real_hours_nonnegative
      CHECK (legacy_real_hours >= 0);
  END IF;
END;
$$;

-- A task can be created with legacy real_hours (notably by the backup
-- importer). In that case the value becomes the explicit baseline. A later
-- explicit real_hours update is treated as setting the desired total: the
-- residual not represented by entries becomes the new baseline.
CREATE OR REPLACE FUNCTION set_task_legacy_hours()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  entries_total numeric(12, 2) := 0;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.legacy_hours_initialized_at IS NULL THEN
      SELECT COALESCE(SUM(entry.hours), 0)
      INTO entries_total
      FROM time_entries AS entry
      WHERE entry.task_id = NEW.id;

      NEW.legacy_real_hours := GREATEST(
        COALESCE(NEW.real_hours, 0) - entries_total,
        0
      );
      NEW.legacy_hours_initialized_at := now();
    END IF;

    NEW.real_hours := NEW.legacy_real_hours + entries_total;
    RETURN NEW;
  END IF;

  IF NEW.real_hours IS DISTINCT FROM OLD.real_hours THEN
    SELECT COALESCE(SUM(entry.hours), 0)
    INTO entries_total
    FROM time_entries AS entry
    WHERE entry.task_id = NEW.id;

    NEW.legacy_real_hours := GREATEST(
      COALESCE(NEW.real_hours, 0) - entries_total,
      0
    );
    NEW.legacy_hours_initialized_at := COALESCE(
      NEW.legacy_hours_initialized_at,
      now()
    );
    NEW.real_hours := NEW.legacy_real_hours + entries_total;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tasks_set_legacy_hours ON tasks;
CREATE TRIGGER tasks_set_legacy_hours
BEFORE INSERT OR UPDATE OF real_hours ON tasks
FOR EACH ROW
EXECUTE FUNCTION set_task_legacy_hours();

-- Recalculate a task after a time-entry change. The task row is locked before
-- the entries are summed, so concurrent mutations of the same task serialize
-- and the final total contains every committed entry.
CREATE OR REPLACE FUNCTION refresh_task_real_hours(target_task_id text)
RETURNS numeric
LANGUAGE plpgsql
AS $$
DECLARE
  baseline numeric(12, 2) := 0;
  entries_total numeric(12, 2) := 0;
  refreshed_total numeric(12, 2) := 0;
BEGIN
  IF target_task_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT task.legacy_real_hours
  INTO baseline
  FROM tasks AS task
  WHERE task.id = target_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(SUM(entry.hours), 0)
  INTO entries_total
  FROM time_entries AS entry
  WHERE entry.task_id = target_task_id;

  refreshed_total := COALESCE(baseline, 0) + entries_total;

  UPDATE tasks
  SET real_hours = refreshed_total,
      updated_date = now()
  WHERE id = target_task_id;

  RETURN refreshed_total;
END;
$$;

CREATE OR REPLACE FUNCTION sync_task_real_hours_from_time_entry()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM refresh_task_real_hours(NEW.task_id);
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_task_real_hours(OLD.task_id);
    RETURN OLD;
  END IF;

  IF OLD.task_id IS NOT DISTINCT FROM NEW.task_id THEN
    PERFORM refresh_task_real_hours(NEW.task_id);
    RETURN NEW;
  END IF;

  -- Lock task rows in a stable order when an entry moves between tasks. This
  -- prevents opposite-direction moves from deadlocking each other.
  IF OLD.task_id COLLATE "C" < NEW.task_id COLLATE "C" THEN
    PERFORM refresh_task_real_hours(OLD.task_id);
    PERFORM refresh_task_real_hours(NEW.task_id);
  ELSE
    PERFORM refresh_task_real_hours(NEW.task_id);
    PERFORM refresh_task_real_hours(OLD.task_id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS time_entries_sync_task_real_hours ON time_entries;
CREATE TRIGGER time_entries_sync_task_real_hours
AFTER INSERT OR DELETE OR UPDATE OF hours, task_id ON time_entries
FOR EACH ROW
EXECUTE FUNCTION sync_task_real_hours_from_time_entry();
