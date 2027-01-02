#!/bin/sh
# PlatformIO Core for the firmware: `sh tools/pio.sh run -d firmware/g474` (the repository's tools/pio.sh links the sources, then
# runs this). The core is pinned here and run through uv's tool cache (no hand-made venv under $HOME); the platform, framework and
# compiler are pinned in platformio.ini. PlatformIO's own package cache (~/.platformio) is shared state, not a project input.
set -eu
PIO_VERSION=6.1.19
exec uvx --from "platformio==$PIO_VERSION" pio "$@"
