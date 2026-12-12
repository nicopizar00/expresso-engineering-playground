"""Source revisions of the app images.

Each app image carries the label `mini-commerce.source-revision`: a hash of
the files its Dockerfile copies, as they were when it was built. Compose
stamps it from `<SVC>_SOURCE_REVISION`, which pg.compose sets on every command
that can build. `./dev up` rebuilds an image whose label differs from the
working tree, and `./dev status` reports it.

`git ls-files` lists the inputs, so uncommitted and untracked files count and
gitignored ones do not. Outside a git checkout every revision is None and
nothing is rebuilt or reported.
"""

from __future__ import annotations

import hashlib
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from pg.paths import REPO_ROOT

LABEL = "mini-commerce.source-revision"

# Root files the Node images copy before installing dependencies.
_WORKSPACE_FILES = (
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "turbo.json",
    "tsconfig.base.json",
)


@dataclass(frozen=True)
class Source:
    env: str  # Compose variable that stamps the label
    paths: Tuple[str, ...]  # repository paths the Dockerfile copies, Dockerfile included
    up: str  # the ./dev up command that starts the service


SOURCES: Dict[str, Source] = {
    "bff": Source(
        "BFF_SOURCE_REVISION",
        (*_WORKSPACE_FILES, "packages", "apps/bff"),
        "./dev up",
    ),
    "web": Source(
        "WEB_SOURCE_REVISION",
        (*_WORKSPACE_FILES, "packages", "apps/web"),
        "./dev up web",
    ),
    "visualizer-3d": Source(
        "VIZ_SOURCE_REVISION",
        (
            "apps/visualizer-3d/Dockerfile",
            "apps/visualizer-3d/nginx",
            "apps/visualizer-3d/public",
        ),
        "./dev up viz",
    ),
}

_UNLABELLED = ("", "unknown")


def tree_revision(paths: Sequence[str], *, root: Path = REPO_ROOT) -> Optional[str]:
    """12 hex characters of a sha256 over every file under `paths` that git
    tracks or would track, or None when `root` is not a git checkout."""
    try:
        listed = subprocess.run(
            ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", *paths],
            cwd=root,
            capture_output=True,
            check=True,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        return None
    digest = hashlib.sha256()
    for rel in sorted(set(name for name in listed.split(b"\0") if name)):
        path = root / os.fsdecode(rel)
        if not path.is_file():  # deleted from disk, still in the index
            continue
        digest.update(rel + b"\0" + hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()[:12]


def tree_revisions(*, root: Path = REPO_ROOT) -> Dict[str, Optional[str]]:
    return {service: tree_revision(source.paths, root=root) for service, source in SOURCES.items()}


def revision_env(revisions: Mapping[str, Optional[str]]) -> Dict[str, str]:
    """The Compose variables for the revisions that are known."""
    return {SOURCES[service].env: rev for service, rev in revisions.items() if rev}


def needs_build(label: Optional[str], tree: Optional[str]) -> bool:
    """True when an existing image (label not None) was built from source
    other than the working tree. A missing image is left to `compose up`,
    which builds it with the label."""
    return label is not None and tree is not None and label != tree


def stale_services(
    services: Iterable[str],
    trees: Mapping[str, Optional[str]],
    *,
    image_of: Callable[[str], str],
    label_of: Callable[[str], Optional[str]],
) -> List[str]:
    """The services among `services` whose image needs a rebuild."""
    return [
        service
        for service in services
        if service in SOURCES and needs_build(label_of(image_of(service)), trees.get(service))
    ]


def describe(service: str, image: str, label: str, tree: Optional[str]) -> Tuple[str, str]:
    """(level, text) for a running container: level is pass, warn, or info."""
    if image.endswith(":dev"):
        return "info", "dev image; ./dev dev syncs edits while it runs"
    if tree is None:
        return "info", "no working-tree revision (not a git checkout)"
    if label == tree:
        return "pass", "built from the working tree"
    up = SOURCES[service].up
    if label in _UNLABELLED:
        return "warn", f"built before images recorded their source; {up} updates it"
    return "warn", f"built from other source; {up} updates it"


def image_label(image: str) -> Optional[str]:
    """The image's source label, empty when it has none, or None when the
    image does not exist."""
    result = subprocess.run(
        [
            "docker",
            "image",
            "inspect",
            "--format",
            f'{{{{index .Config.Labels "{LABEL}"}}}}',
            image,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        return None
    return result.stdout.strip()


# `docker inspect` format for running containers: service, image, source label.
INSPECT_FORMAT = (
    '{{index .Config.Labels "com.docker.compose.service"}}\t{{.Config.Image}}\t'
    f'{{{{index .Config.Labels "{LABEL}"}}}}'
)


def parse_inspect(text: str) -> List[Tuple[str, str, str]]:
    """(service, image, label) rows from INSPECT_FORMAT output, app images
    only, in SOURCES order."""
    rows: Dict[str, Tuple[str, str, str]] = {}
    for line in text.splitlines():
        service, _, rest = line.partition("\t")
        image, _, label = rest.partition("\t")
        if service in SOURCES:
            rows[service] = (service, image, label.strip())
    return [rows[service] for service in SOURCES if service in rows]
