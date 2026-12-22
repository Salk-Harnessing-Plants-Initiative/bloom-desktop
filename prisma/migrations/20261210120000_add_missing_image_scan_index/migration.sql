-- A database converted from the pilot app has no index on Image.scan_id: the pilot
-- databases have none, the first migration that creates it is marked as done by the
-- converter, and the Image table is never rebuilt. Without it, finding one scan's
-- images reads the whole Image table. IF NOT EXISTS: other databases already have it.
CREATE INDEX IF NOT EXISTS "Image_scan_id_idx" ON "Image"("scan_id");
