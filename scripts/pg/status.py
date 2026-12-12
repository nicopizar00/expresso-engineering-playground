"""status — render running container state for every profile we know about.
Mirrors ./dev:249 (the bash version) more than playground.mjs:526 because
we want to see exited services from the web/viz/admin/obs profiles too.
"""

from __future__ import annotations

import subprocess

from pg import compose, revision
from pg.ansi import header, info, pass_, warn

_ALL_PROFILES = ["web", "viz", "admin", "obs"]
_REPORT = {"pass": pass_, "warn": warn, "info": info}


def _image_sources() -> None:
    """Whether each running app container was built from the working tree."""
    ids = compose.capture(["ps", "-q", *revision.SOURCES], profiles=_ALL_PROFILES)
    container_ids = (ids.stdout or "").split() if ids.returncode == 0 else []
    if not container_ids:
        return
    inspected = subprocess.run(
        ["docker", "inspect", "--format", revision.INSPECT_FORMAT, *container_ids],
        capture_output=True,
        text=True,
        check=False,
    )
    rows = revision.parse_inspect(inspected.stdout or "")
    if not rows:
        return
    trees = revision.tree_revisions()
    header("Image sources")
    for service, image, label in rows:
        level, text = revision.describe(service, image, label, trees.get(service))
        _REPORT[level](f"{service:<14} {text}")


def run() -> int:
    header("Service Status")
    listing = compose.capture(["ps", "-a"], profiles=_ALL_PROFILES)
    if listing.returncode != 0:
        warn("Could not reach Docker. Is Docker Desktop running?")
        print()
        return 0
    output = listing.stdout.strip()
    if not output:
        info("No services running. Run ./dev up to start.")
    else:
        print(output)
        _image_sources()
    print()
    return 0
