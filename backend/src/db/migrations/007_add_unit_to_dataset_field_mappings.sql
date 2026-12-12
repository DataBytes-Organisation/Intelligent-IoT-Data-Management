-- ============================================================
-- Add optional unit metadata for dataset field mappings
-- (weather domain template / FE-07 display support)
-- ============================================================

ALTER TABLE dataset_field_mappings
  ADD COLUMN IF NOT EXISTS unit TEXT;

COMMENT ON COLUMN dataset_field_mappings.unit IS
  'Display unit for the mapped metric, e.g. °C, %, hPa, km/h';
