-- BE-06: Identify each scheduled analysis interval.
ALTER TABLE analysis_runs
    ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ;

-- A scheduled interval can only be saved once per user and dataset.
CREATE UNIQUE INDEX IF NOT EXISTS idx_analysis_runs_scheduled_slot
    ON analysis_runs (user_id, dataset_id, scheduled_for)
    WHERE scheduled_for IS NOT NULL;
