#!/bin/bash
# Packaged App Database Integration Test (Full)
#
# This script verifies that the database works correctly in the packaged
# Electron application. It follows the production workflow:
#
# 1. Apply schema externally via `prisma migrate deploy` (BEFORE app launch)
# 2. Launch the packaged app (which finds existing schema)
# 3. Verify the app initializes successfully
# 4. Verify all expected tables exist
#
# This mirrors the real production workflow where users run migrations
# before first use, as documented in the spec.
#
# Exit codes:
# 0 - Success: Database initialized and schema verified
# 1 - Failure: Database initialization or verification failed

set -e

# Load test utilities
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib/test-utils.sh"
source "$SCRIPT_DIR/lib/verify-database.sh"

# Configuration
TIMEOUT=30  # seconds
PLATFORM=$(uname -s)

# Never touch a real database. Everything this test creates lives in a new,
# empty directory: the app gets its own test database through
# BLOOM_DATABASE_URL (it reads that before its default ~/.bloom/data/bloom.db),
# and HOME points there too, so the app doesn't read a real ~/.bloom/.env.
# The directory is new, so there is nothing to delete first, and the log and
# diagnostic files go there too. It is left in place after the run.
REAL_HOME="$HOME"
TMP_ROOT="${TMPDIR:-/tmp}"
TEST_DIR="$(mktemp -d "${TMP_ROOT%/}/bloom-package-test.XXXXXX")"
DB_PATH="$TEST_DIR/bloom-package-test.db"
export BLOOM_DATABASE_URL="file:$DB_PATH"
export HOME="$TEST_DIR"
LOG_FILE="$TEST_DIR/app.log"
SCREENSHOT_FILE="$TEST_DIR/screen.png"
# In CI, tell later steps where the screenshot is (uploaded on failure).
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "BLOOM_PACKAGE_TEST_DIR=$TEST_DIR" >> "$GITHUB_ENV"
fi

# Platform-specific app path
if [ "$PLATFORM" = "Darwin" ]; then
  APP_PATH="out/Bloom Desktop-darwin-arm64/Bloom Desktop.app/Contents/MacOS/Bloom Desktop"
elif [ "$PLATFORM" = "Linux" ]; then
  # forge.config.ts sets executableName to the app name ("Bloom Desktop" for
  # the full app); older docs give bloom-desktop. Use whichever exists.
  APP_PATH="out/Bloom Desktop-linux-x64/Bloom Desktop"
  if [ ! -f "$APP_PATH" ] && [ -f "out/Bloom Desktop-linux-x64/bloom-desktop" ]; then
    APP_PATH="out/Bloom Desktop-linux-x64/bloom-desktop"
  fi
else
  echo "[ERROR] Unsupported platform: $PLATFORM"
  exit 1
fi

echo "========================================="
echo "Packaged App Database Integration Test"
echo "========================================="
echo ""
echo "Platform: $PLATFORM"
echo "App path: $APP_PATH"
echo "Database path: $DB_PATH"
echo "Timeout: ${TIMEOUT}s"
echo ""

# Check if packaged app exists
if [ ! -f "$APP_PATH" ] && [ ! -d "$APP_PATH" ]; then
  echo "[ERROR] Packaged app not found at: $APP_PATH"
  echo "   Run 'npm run package' first"
  exit 1
fi

echo "[PASS] Found packaged app"
echo ""


# =========================================
# Step 1: Apply schema externally (BEFORE app launch)
# =========================================
# This is the key step - in production, users must run migrations
# before first use because packaged apps cannot run Prisma CLI.
echo "Step 1: Applying database schema externally"
echo "----------------------------------------"
echo "  Working directory: $(pwd)"
echo "  Database path: $DB_PATH"
echo ""

# Ensure parent directory exists
mkdir -p "$(dirname "$DB_PATH")"

echo "Running: BLOOM_DATABASE_URL='file:$DB_PATH' npx prisma migrate deploy"
echo ""

if BLOOM_DATABASE_URL="file:$DB_PATH" npx prisma migrate deploy; then
  echo ""
  echo "[PASS] Prisma migrations completed successfully"
else
  MIGRATION_EXIT_CODE=$?
  echo ""
  echo "[FAIL] Prisma migrations failed with exit code: $MIGRATION_EXIT_CODE"
  echo ""
  echo "Diagnostics:"
  echo "  - Schema file exists: $([ -f prisma/schema.prisma ] && echo YES || echo NO)"
  echo "  - Migrations dir exists: $([ -d prisma/migrations ] && echo YES || echo NO)"
  echo "  - Parent dir exists: $([ -d "$(dirname "$DB_PATH")" ] && echo YES || echo NO)"
  exit 1
fi

# Verify database file was created by migration
if [ ! -f "$DB_PATH" ]; then
  echo "[FAIL] Database file not created by migration at: $DB_PATH"
  echo ""
  echo "Directory contents:"
  ls -la "$(dirname "$DB_PATH")" 2>/dev/null || echo "Directory does not exist"
  exit 1
fi

echo "[PASS] Database file created: $DB_PATH"
echo ""

# Verify schema was applied correctly
echo "Verifying database schema after migration..."
if verify_schema "$DB_PATH"; then
  echo "[PASS] All expected tables exist after migration"
else
  echo "[FAIL] Database schema verification failed after migration"
  exit 1
fi

echo ""

# =========================================
# Step 2: Launch packaged app
# =========================================
echo "Step 2: Launching packaged app"
echo "----------------------------------------"
echo "(This will run for up to ${TIMEOUT} seconds)"
echo ""

# Run app in background and capture output, with Electron's own logging on.
ELECTRON_ENABLE_LOGGING=1 ELECTRON_ENABLE_STACK_DUMPING=1 \
  "$APP_PATH" > "$LOG_FILE" 2>&1 &
APP_PID=$!

# Wait for app to initialize (max TIMEOUT seconds)
echo "Waiting for database initialization..."
ELAPSED=0
INITIALIZED=false

while [ $ELAPSED -lt $TIMEOUT ]; do
  if [ -f "$LOG_FILE" ]; then
    # Check for successful initialization
    if grep -q "\[Main\] Database initialized and handlers registered" "$LOG_FILE"; then
      INITIALIZED=true
      break
    fi

    # Check for critical errors
    if check_log_for_errors "$LOG_FILE"; then
      :  # No errors, continue
    else
      kill $APP_PID 2>/dev/null || true
      echo ""
      echo "App output:"
      echo "------------------------"
      cat "$LOG_FILE"
      exit 1
    fi
  fi

  sleep 1
  ELAPSED=$((ELAPSED + 1))

  # Show progress every 5 seconds
  show_progress $ELAPSED $TIMEOUT
done

# Whether the app was still running, or had already exited, says whether
# it hung or crashed.
SAMPLE_FILE="$TEST_DIR/sample.txt"
if kill -0 $APP_PID 2>/dev/null; then
  APP_STATE="still running"
  if [ "$INITIALIZED" != true ] && [ "$PLATFORM" = "Darwin" ]; then
    # An error thrown while the app loads is shown in a dialog that waits
    # for a click. Save a picture of the screen (uploaded with the CI run)
    # and try to read the dialog's text.
    screencapture -x "$SCREENSHOT_FILE" 2>/dev/null || true
    osascript -e 'tell application "System Events" to get value of every static text of every window of (first process whose unix id is '"$APP_PID"')' \
      > "$TEST_DIR/dialog.txt" 2>&1 || true
    # Record what each thread of the hung app is doing.
    sample $APP_PID 5 -file "$SAMPLE_FILE" >/dev/null 2>&1 || true
    # Electron's helper processes, and any dialog it opened.
    ps -ax -o pid,ppid,stat,etime,command | grep -i "bloom" | grep -v grep \
      > "$TEST_DIR/ps.txt" || true
  fi
else
  APP_STATE="already exited"
fi

# Kill the app
echo ""
echo "Stopping app..."
kill $APP_PID 2>/dev/null || true
wait $APP_PID 2>/dev/null || true

echo ""
echo "========================================="
echo "Test Results"
echo "========================================="
echo ""

if [ "$INITIALIZED" != true ]; then
  echo "[FAIL] Timeout: Database did not initialize within ${TIMEOUT}s"
  echo "The app was ${APP_STATE} at the timeout."
  echo ""
  echo "App output:"
  echo "------------------------"
  cat "$LOG_FILE"
  echo ""
  if [ -s "$TEST_DIR/ps.txt" ]; then
    echo "App processes at the timeout:"
    echo "------------------------"
    cat "$TEST_DIR/ps.txt"
    echo ""
  fi
  if [ -s "$TEST_DIR/dialog.txt" ]; then
    echo "Text in the app's dialog:"
    echo "------------------------"
    cat "$TEST_DIR/dialog.txt"
    echo ""
  fi
  if [ -s "$SAMPLE_FILE" ]; then
    # The main thread's stack shows where the app is waiting.
    echo "Where the app was waiting (macOS sample, main thread first):"
    echo "------------------------"
    head -150 "$SAMPLE_FILE"
    echo ""
  fi
  if [ "$PLATFORM" = "Darwin" ]; then
    # A crash leaves a report here; show the start of the newest one.
    REPORT=$(ls -t "$REAL_HOME/Library/Logs/DiagnosticReports/"*Bloom* 2>/dev/null | head -1 || true)
    if [ -n "$REPORT" ]; then
      echo "Crash report: $REPORT"
      echo "------------------------"
      head -80 "$REPORT"
      echo ""
    fi
  fi
  exit 1
fi

echo "[PASS] Database initialization detected"
echo ""

# Verify database file still exists and has correct schema
if [ ! -f "$DB_PATH" ]; then
  echo "[FAIL] Database file not found at: $DB_PATH"
  echo ""
  echo "Database initialization logs:"
  echo "------------------------"
  grep -E "\[Database\]" "$LOG_FILE" || true
  echo ""
  exit 1
fi

echo "[PASS] Database file exists: $DB_PATH"
echo ""

# Final schema verification
echo "Final schema verification..."
if verify_schema "$DB_PATH"; then
  echo "[PASS] All expected tables exist"
else
  echo "[FAIL] Database schema verification failed"
  exit 1
fi

echo ""

# Note: Foreign keys are a per-connection setting in SQLite, not persisted in the file.
# They are enabled in the application's Prisma client connection, but checking them
# via sqlite3 CLI would require enabling them first in that separate connection.
# The important thing is that the schema has FK constraints defined, which we verify
# by ensuring all tables exist with the correct structure.

# Show database info
echo "Database info:"
echo "------------------------"
show_database_info "$DB_PATH"
echo ""

# Show key initialization logs
echo "Initialization logs:"
echo "------------------------"
if grep -q "\[Database\] Production mode" "$LOG_FILE"; then
  echo "  [PASS] Production mode detected"
fi

if grep -q "\[Database\] Created symlink" "$LOG_FILE"; then
  echo "  [PASS] node_modules symlink created"
fi

if grep -q "\[Database\] Initialized at:" "$LOG_FILE"; then
  echo "  [PASS] Database initialized"
  grep "\[Database\] Initialized at:" "$LOG_FILE" | head -1
fi

if grep -q "\[DB\] Registered all database IPC handlers" "$LOG_FILE"; then
  echo "  [PASS] Database handlers registered"
fi

# Verify the app detected the database as "current" (not "missing")
if grep -q "\[Database\] State: current" "$LOG_FILE"; then
  echo "  [PASS] Database state detected as 'current'"
else
  echo "  [INFO] Database state log not found (may be OK if using different log format)"
fi

# The app must have opened this test's database, not a default one.
if grep "\[Database\] Using BLOOM_DATABASE_URL" "$LOG_FILE" | grep -qF "$DB_PATH"; then
  echo "  [PASS] App opened the test database"
  grep "\[Database\] Using BLOOM_DATABASE_URL" "$LOG_FILE" | head -1
else
  echo "[FAIL] The app didn't report opening the test database ($DB_PATH)"
  grep "\[Database\]" "$LOG_FILE" | head -5 || true
  exit 1
fi

echo ""
echo "[PASS] All tests passed!"
echo "Test files kept in: $TEST_DIR"
echo ""

exit 0
