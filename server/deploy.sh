#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! $1 =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]; then
  echo "Usage: bash server/deploy.sh HOST" >&2
  exit 2
fi

server_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
tar -C "$server_dir" -cf - pb_hooks pb_migrations |
  ssh -o BatchMode=yes "root@$1" '
    set -eu
    cd "$HOME/salary-server"
    exec 9>.deploy.lock
    flock -x 9
    stage=$(mktemp -d .deploy.XXXXXXXX)
    trap "rm -rf -- \"$stage\"" EXIT
    mkdir "$stage/incoming" "$stage/previous"
    tar -xf - -C "$stage/incoming"
    test -f "$stage/incoming/pb_hooks/payroll.pb.js"
    test -f "$stage/incoming/pb_migrations/1_init_payroll.js"

    rollback() {
      result=$?
      trap - EXIT
      set +e
      for dir in pb_hooks pb_migrations; do
        if [ ! -e "$stage/incoming/$dir" ]; then
          rm -rf -- "$dir"
        fi
        if [ -e "$stage/previous/$dir" ]; then
          mv -- "$stage/previous/$dir" "$dir" || exit 1
        fi
      done
      rm -rf -- "$stage"
      exit "$result"
    }
    trap rollback EXIT
    for dir in pb_hooks pb_migrations; do
      if [ -e "$dir" ]; then
        mv -- "$dir" "$stage/previous/$dir"
      fi
      mv -- "$stage/incoming/$dir" "$dir"
    done
    trap "rm -rf -- \"$stage\"" EXIT

    pm2 restart salary-server
    for attempt in 1 2 3 4 5; do
      if curl -fsS --max-time 5 http://127.0.0.1:8090/api/health; then
        exit 0
      fi
      sleep 1
    done
    exit 1
  '
