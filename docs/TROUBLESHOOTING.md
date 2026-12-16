# Hardware & Packaged App Troubleshooting

Consolidated troubleshooting guide for CylinderScan hardware (Basler camera, NI-DAQ turntable) and the packaged app's database integration. Previously scattered across `CAMERA_TESTING.md`, `DAQ_TESTING.md`, `SCANNER_TESTING.md`, and `PACKAGED_APP_TESTING.md` — this doc is now the canonical source; those docs link here instead of duplicating the content.

## Camera

### "Camera module not available"

This means the Python camera modules weren't included in the build.

**Solution:**

```bash
# Verify the camera modules are in python/hardware/
ls python/hardware/

# Rebuild with the updated spec file
npm run build:python
```

### "Python process startup timeout" in Development Mode

If `npm start` shows timeout errors, the Python executable may be taking >5s to start (common with PyInstaller on macOS).

**Fixed in latest version**: Timeout increased to 15s. Update to latest code:

```bash
git pull
npm start
```

### "Camera command error: missing required arguments"

This happens if you call `capture()` or `configure()` before connecting to the camera.

**Solution**: Always connect before capturing:

```javascript
// ✅ Correct workflow
await window.electron.camera.connect(settings);
const image = await window.electron.camera.capture();
```

### Camera capture returns error in integration test

If you're writing custom tests, ensure the camera instance persists between commands. The Python IPC handler maintains camera state between calls, so you must:

1. Connect once: `{"command":"camera","action":"connect",...}`
2. Capture using same process: `{"command":"camera","action":"capture"}`
3. Don't create new process between commands

### No Images Captured / Blank Images

Make sure the camera is connected before capturing:

```javascript
// ❌ Wrong - camera not connected
const image = await window.electron.camera.capture();

// ✅ Correct - connect first
await window.electron.camera.connect(settings);
const image = await window.electron.camera.capture();
```

### Integration Test Works But Dev Mode Fails

This is usually a webpack bundling issue. Try:

```bash
# Clean rebuild
rm -rf .webpack node_modules/.cache
npm start
```

## DAQ

### "Unknown command: daq"

**Solution**: Rebuild the Python executable to include DAQ handlers:

```bash
npm run build:python
```

### "DAQ not initialized"

**Solution**: Call `initialize()` before other DAQ operations:

```javascript
await window.electron.daq.initialize({
  /* settings */
});
```

### Position doesn't update

**Solution**: Check that operations return `success: true`:

```javascript
const result = await window.electron.daq.rotate(90);
if (!result.success) {
  console.error('Rotation failed:', result.error);
}
```

### Real DAQ not detected

**Solution**: Verify:

1. NI-DAQmx drivers are installed
2. Device is connected and powered
3. Device name matches your hardware
4. `BLOOM_USE_MOCK_DAQ=false` is set

## Scanner

### "Unknown command: scanner"

**Solution**: Rebuild the Python executable to include scanner handlers:

```bash
npm run build:python
```

### "Scanner not initialized"

**Solution**: Call `initialize()` before other scanner operations:

```javascript
await window.electron.scanner.initialize({
  camera: {
    /* settings */
  },
  daq: {
    /* settings */
  },
  num_frames: 72,
  output_path: './scans',
});
```

### Scan captures fewer frames than expected

**Solution**: Check that scanner completed successfully:

```javascript
const result = await window.electron.scanner.scan();
if (!result.success) {
  console.error('Scan failed:', result.error);
}
console.log(`Captured ${result.frames_captured}/${num_frames} frames`);
```

### Position doesn't return to zero after scan

**Solution**: A complete scan is one full turn, which ends exactly at 0°; nothing moves after it. If the position is not zero, the scan stopped part-way. Check the scan's error:

```javascript
const status = await window.electron.scanner.getStatus();
if (status.position !== 0) {
  console.error(`Scanner not at home: ${status.position}°`);
}
```

### Real hardware not detected

**Solution**: Verify:

1. **Camera**: Pylon SDK installed, camera connected and powered
2. **DAQ**: NI-DAQmx drivers installed, device connected
3. **Environment**: `BLOOM_USE_MOCK_HARDWARE=false` is set
4. **Settings**: Device names match your hardware

## Packaged App Database

### Database Not Initializing

**Symptom:** App starts but no database logs appear

**Solution:**

1. Check that schema is applied: `BLOOM_DATABASE_URL="file:$HOME/.bloom/data/bloom.db" npx prisma db push`
2. Verify database file exists: `ls -la ~/.bloom/data/bloom.db`
3. Run with logs: `"out/.../Bloom Desktop" 2>&1 | grep Database`

### Foreign Key Constraint Error

**Symptom:** Error when saving scan: `Foreign key constraint violated`

**Cause:** The Experiment ID or Phenotyper ID doesn't exist in the database

**Solution:**

1. Open Prisma Studio: `BLOOM_DATABASE_URL="file:$HOME/.bloom/data/bloom.db" npx prisma studio`
2. Verify the Experiment and Phenotyper exist
3. Copy the exact UUID `id` values (not human-readable names)
4. Use those UUIDs in the Capture Scan form

### No Images Saved

**Symptom:** Scan is saved but Image table is empty

**Cause:** Mock scanner doesn't create actual image files when `num_frames = 0`

**Expected Behavior:** This is normal for mock mode. Real hardware scans will create `.png`/`.jpg`/`.tiff` files that get saved to the database.

**To Verify it Works:** Check the logs for:

```
[Scanner] Saving scan to database: { ..., frames: 0, ... }
[Scanner] Successfully saved scan to database: { scan_id: '...', image_count: 0 }
```

### Prisma Studio Shows Empty Database

**Cause:** You're viewing the dev database (`prisma/dev.db`) instead of the production database

**Solution:** Always specify the production database URL:

```bash
BLOOM_DATABASE_URL="file:$HOME/.bloom/data/bloom.db" npx prisma studio
```

### Packaged App Not Found

**Symptom:** `out/` directory doesn't exist or is empty

**Solution:** Run the packaging command:

```bash
npm run package
```

Wait 1-2 minutes for it to complete.

### Old Package (Changes Not Reflected)

**Symptom:** Code changes don't appear in the packaged app

**Solution:** Rebuild the package after every code change:

```bash
npm run package
```

The packaged app is a snapshot. Unlike `npm run dev`, it doesn't auto-reload.

## Bloom Uploads

### "This scan is already in Bloom, so it can't be deleted here"

**Symptom:** The Delete button for a scan is greyed out, and its label says the scan is already in Bloom.

**Cause:** Some of the scan's frames are uploaded (or uploading). Deleting in Bloom Desktop only hides the scan on the station; Bloom would keep it. So a scan that is in Bloom has to be removed in Bloom first, by an admin.

**Redoing a plant the same day:** Bloom keeps one scan per plant per day, so a redo can't reach Bloom while the first scan is there. If the redo was already uploaded, its frames show "failed" with "Bloom still has the scan of this plant you deleted…" or "Bloom already has a scan of this plant from the same day…".

**Solution (admin):**

1. In Bloom (Supabase), find the `cyl_scans` row for the plant and date. Check it is the scan to remove, then delete it. Its `cyl_images` rows go with it. The image files stay in storage.
2. Close Bloom Desktop on the station, and back up the database: copy `~/.bloom/data/bloom.db` (Windows: `C:\Users\<username>\.bloom\data\bloom.db`) to a new file name.
3. Find the scan's id and set its frames back to `pending`, with `sqlite3` on the database:

   ```sql
   SELECT s."id", s."plant_id", datetime(s."capture_date" / 1000, 'unixepoch') AS captured_utc, e."name"
   FROM "Scan" s JOIN "Experiment" e ON e."id" = s."experiment_id"
   WHERE s."plant_id" = '<barcode>' AND s."deleted" = 0;

   UPDATE "Image" SET "status" = 'pending' WHERE "scan_id" = '<scan id>';
   ```

4. Start Bloom Desktop and delete the scan in Browse Scans. Deleting it in the app also marks its `metadata.json` deleted.
5. Scan the plant again with the same barcode, or, if the redo was already captured, press Upload on it.

## Related Documentation

- [Camera Testing Guide](CAMERA_TESTING.md)
- [DAQ Testing Guide](DAQ_TESTING.md)
- [Scanner Testing Guide](SCANNER_TESTING.md)
- [Packaged App Testing Guide](PACKAGED_APP_TESTING.md)
- [Configuration Reference](CONFIGURATION.md)
