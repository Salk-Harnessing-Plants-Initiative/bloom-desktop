#!/bin/bash
# Packaged App Database Integration Test (older entry point)
#
# Kept so existing instructions that name this script still work. It runs
# test-package-database-full.sh (npm run test:package:database), which tests
# the packaged app on its own throwaway test database and never touches a
# real ~/.bloom/data/bloom.db. This script used to delete that file first.

set -e
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/test-package-database-full.sh" "$@"
