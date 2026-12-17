#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=./utils.sh
. "$(pwd)"/scripts/utils.sh

yarn version "${1:-patch}" --immediate
version=$(get_version)
printf "export const version = '%s';\n" "$version" > ./client/version.ts
