-- =============================================================================
-- ProjectBible: The Auto-Read Alarm remembers which reading plan it reads
-- Migration 021: plan_id on wake_alarms
-- =============================================================================
-- Run this in your Supabase SQL Editor (Dashboard > SQL Editor) BEFORE the new
-- app ships: saving an alarm sends this column, and the save fails without it.
-- Safe to run more than once. Written without any $ sign, like 015.
--
-- The alarm's "What to read" menu lists each reading plan by name. The plan
-- picked is kept here so a new device reads the same plan. It is the plan's
-- own id from reading_plans (TEXT there too). Not a foreign key: a finished or
-- removed plan leaves the id behind, and the alarm then reads from where you
-- left off.
--
-- Null with source 'plan' is an alarm saved before plans could be chosen. It
-- reads the newest plan, as it always did. The sender functions do not read
-- this column.
-- =============================================================================

ALTER TABLE public.wake_alarms
  ADD COLUMN IF NOT EXISTS plan_id TEXT;

-- Should show one row: plan_id, text.
SELECT column_name, data_type
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'wake_alarms' AND column_name = 'plan_id';
