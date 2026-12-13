#!/bin/sh
# Resolves SCENARIO (if set) for runs, then adds the Punch metric tags.
#
# Repo-owned copy mirroring vendor/punch/scripts/k6-wrapper.sh's pattern --
# see docs/specs/punch-submodule-integration.md INT-005 for why this repo
# keeps its own k6 image/build files instead of parameterizing punch's.
set -e

SCRIPTS_DIR="${K6_SCRIPTS_DIR:-/scripts/scenarios}"

echo "👊 Punch k6-wrapper" >&2

resolve_script() {
  case "$1" in
    http-purchase|browser-purchase|http-cart|browser-cart|http-orders)
      echo "${SCRIPTS_DIR}/$1/$1.js" ;;
    *) return 1 ;;
  esac
}

if [ "${1-run}" = run ] && [ -n "${SCENARIO:-}" ]; then
  if ! script_path=$(resolve_script "$SCENARIO"); then
    echo "❌ k6-wrapper: unknown SCENARIO '${SCENARIO}' (expected: http-purchase, browser-purchase, http-cart, browser-cart, http-orders)" >&2
    exit 1
  fi

  if [ "$#" -ge 2 ]; then
    echo "⚠️  SCENARIO=${SCENARIO} overrides requested script '$2' -> ${script_path}" >&2
  else
    echo "ℹ️  SCENARIO=${SCENARIO} -> ${script_path}" >&2
  fi

  if [ "$#" -ge 2 ]; then
    shift 2
    set -- run "$script_path" "$@"
  else
    set -- run "$script_path"
  fi
elif [ "${1:-}" = run ]; then
  echo "ℹ️  no SCENARIO set, using script from compose command" >&2
fi

if [ "${1:-}" = run ]; then
  case "${2:-}" in
    ''|-*) ;;
    *)
      shift
      job_name=${1##*/}
      job_name=${job_name%.js}
      run_id="$(date -u +%Y%m%dT%H%M%SZ)-$(hostname | cut -c1-6)"
      set -- run --tag "punch_job=$job_name" --tag "punch_run_id=$run_id" "$@"
      ;;
  esac
fi

echo "✅ launching: k6 $*" >&2
exec k6 "$@"
