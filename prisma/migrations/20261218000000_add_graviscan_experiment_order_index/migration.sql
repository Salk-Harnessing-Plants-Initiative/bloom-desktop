-- Index for an experiment's image table, which is ordered by cycle, scanner
-- and plate. Lets each page be read in order instead of sorting every scan of
-- the experiment. Adds an index only, and changes no data.
-- (No semicolons in comments: the app's migration runner splits on them.)
CREATE INDEX IF NOT EXISTS "GraviScan_experiment_id_cycle_number_scanner_id_plate_index_idx" ON "GraviScan"("experiment_id", "cycle_number", "scanner_id", "plate_index");
