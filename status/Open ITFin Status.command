#!/bin/bash
if [[ "${1:-}" == "--stop" ]]; then
  exec /bin/bash "$(dirname "$0")/Stop ITFin Status.command"
fi
exec /bin/bash "$(cd "$(dirname "$0")" && pwd)/toggle.sh"