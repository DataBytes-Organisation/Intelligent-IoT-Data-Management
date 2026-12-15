-- ============================================================
-- Migration 006: Analysis Run History
--
-- Stores completed unified analytics runs and links their
-- generated alerts to the corresponding run.
-- ============================================================

DO $$
BEGIN
    IF to_regclass('auth_users') IS NULL THEN
        RAISE EXCEPTION 'auth_users does not exist. Apply the base schema first.';
    END IF;

    IF to_regclass('datasets') IS NULL THEN
        RAISE EXCEPTION 'datasets does not exist. Apply 002_dataset_management.sql first.';
    END IF;

    IF to_regclass('analytics_alerts') IS NULL THEN
        RAISE EXCEPTION 'analytics_alerts does not exist. Apply 005_create_analytics_alerts.sql first.';
    END IF;
END $$;

-- One record represents one completed analysis run.
CREATE TABLE IF NOT EXISTS analysis_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES auth_users(id)
        ON DELETE CASCADE,

    dataset_id INTEGER
        REFERENCES datasets(id)
        ON DELETE SET NULL,

    generated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    status TEXT NOT NULL DEFAULT 'success'
        CHECK (status IN ('success', 'partial', 'failed')),

    processed_items INTEGER NOT NULL DEFAULT 0
        CHECK (processed_items >= 0),

    alert_count INTEGER NOT NULL DEFAULT 0
        CHECK (alert_count >= 0),

    summary JSONB NOT NULL DEFAULT '{}'::jsonb,

    analysis_config JSONB NOT NULL DEFAULT '{}'::jsonb,

    result_data JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Associate each generated alert with its originating run.
ALTER TABLE analytics_alerts
    ADD COLUMN IF NOT EXISTS analysis_run_id UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'analytics_alerts'::regclass
          AND conname = 'fk_analytics_alerts_analysis_run'
    ) THEN
        ALTER TABLE analytics_alerts
            ADD CONSTRAINT fk_analytics_alerts_analysis_run
            FOREIGN KEY (analysis_run_id)
            REFERENCES analysis_runs(id)
            ON DELETE CASCADE;
    END IF;
END $$;

-- Efficiently retrieve a user's analysis history.
CREATE INDEX IF NOT EXISTS idx_analysis_runs_user_generated
    ON analysis_runs (user_id, generated_at DESC);

-- Efficiently retrieve runs associated with a dataset.
CREATE INDEX IF NOT EXISTS idx_analysis_runs_dataset_generated
    ON analysis_runs (dataset_id, generated_at DESC);

-- Efficiently retrieve alerts belonging to a particular run.
CREATE INDEX IF NOT EXISTS idx_analytics_alerts_analysis_run
    ON analytics_alerts (analysis_run_id);
