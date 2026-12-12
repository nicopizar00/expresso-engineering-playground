"""Wrapper around `docker compose` that always passes -f and handles
profile flags correctly (profiles are global flags BEFORE the subcommand,
not after — some compose versions reject the trailing form). See
playground.mjs:851 for the same workaround.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Dict, Iterable, List, Mapping, Optional, Sequence

from pg import revision
from pg.paths import COMPOSE_DEV_FILE, COMPOSE_FILE

# Subcommands that can build an image. They carry the source revisions that
# label it (pg.revision); read-only commands skip the hashing.
_BUILDING = frozenset({"build", "create", "run", "up", "watch"})

Revisions = Mapping[str, Optional[str]]


def env(revisions: Optional[Revisions] = None) -> Dict[str, str]:
    """The process environment plus each app image's source revision:
    `revisions` when given, else hashed now, so an edit made since an
    earlier command reaches this one's label."""
    if revisions is None:
        revisions = revision.tree_revisions()
    return {**os.environ, **revision.revision_env(revisions)}


def _env_for(args: Sequence[str], revisions: Optional[Revisions]) -> Optional[Dict[str, str]]:
    return env(revisions) if args and args[0] in _BUILDING else None


def _flatten_profiles(profiles: Optional[Iterable[str]]) -> List[str]:
    if not profiles:
        return []
    flags: List[str] = []
    for name in profiles:
        flags.extend(["--profile", name])
    return flags


def base_cmd(
    *,
    profiles: Optional[Iterable[str]] = None,
    extra_files: Optional[Sequence[Path]] = None,
) -> List[str]:
    cmd = ["docker", "compose"]
    cmd.extend(_flatten_profiles(profiles))
    cmd.extend(["-f", str(COMPOSE_FILE)])
    for path in extra_files or ():
        cmd.extend(["-f", str(path)])
    return cmd


def run(
    args: Sequence[str],
    *,
    profiles: Optional[Iterable[str]] = None,
    extra_files: Optional[Sequence[Path]] = None,
    check: bool = True,
    revisions: Optional[Revisions] = None,
) -> int:
    """`revisions` labels any image this command builds; by default the
    working tree is hashed when the command runs."""
    cmd = base_cmd(profiles=profiles, extra_files=extra_files) + list(args)
    result = subprocess.run(cmd, check=False, env=_env_for(args, revisions))
    if check and result.returncode != 0:
        raise SystemExit(result.returncode)
    return result.returncode


def capture(
    args: Sequence[str],
    *,
    profiles: Optional[Iterable[str]] = None,
    extra_files: Optional[Sequence[Path]] = None,
) -> subprocess.CompletedProcess:
    cmd = base_cmd(profiles=profiles, extra_files=extra_files) + list(args)
    return subprocess.run(
        cmd, capture_output=True, text=True, check=False, env=_env_for(args, None)
    )


def images(*, profiles: Optional[Iterable[str]] = None) -> Dict[str, str]:
    """Service name to the image `compose up` runs: its `image:`, or
    `<project>-<service>` for a service Compose builds. Empty when the
    config cannot be read."""
    result = capture(["config", "--format", "json"], profiles=profiles)
    if result.returncode != 0:
        return {}
    try:
        config = json.loads(result.stdout)
    except ValueError:
        return {}
    project = config.get("name", "")
    return {
        name: service.get("image") or f"{project}-{name}"
        for name, service in config.get("services", {}).items()
    }


def run_bff_dev(args: Sequence[str], *, check: bool = True) -> int:
    """One-off BFF container using the dev-stage image. `--build` rebuilds
    it from the current tree (cached layers make this cheap) so seed.ts and
    new migrations are never stale."""
    cmd = (
        base_cmd(extra_files=[COMPOSE_DEV_FILE])
        + ["run", "--rm", "--build", "--no-deps", "bff"]
        + list(args)
    )
    result = subprocess.run(cmd, check=False, env=env())
    if check and result.returncode != 0:
        raise SystemExit(result.returncode)
    return result.returncode


def docker_available() -> bool:
    if not shutil.which("docker"):
        return False
    info = subprocess.run(["docker", "info"], capture_output=True, text=True, check=False)
    return info.returncode == 0


def compose_available() -> bool:
    if not shutil.which("docker"):
        return False
    ver = subprocess.run(
        ["docker", "compose", "version"],
        capture_output=True,
        text=True,
        check=False,
    )
    return ver.returncode == 0
