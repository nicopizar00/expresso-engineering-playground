"""Source revisions of the app images.

Each app image carries the label `mini-commerce.source-revision`: a hash of
the files its Dockerfile copies, as they were when it was built. Compose
stamps it from `<SVC>_SOURCE_REVISION`, which pg.compose sets on every command
that can build. `./dev up` rebuilds an image whose label differs from the
working tree, and `./dev status` reports it.

The hash covers what Docker sends: every file under those paths that the
build context's `.dockerignore` keeps, matched the way Docker matches it, plus
the `.dockerignore` itself. Git plays no part, so a git-ignored file that
Docker sends counts, and uncommitted edits count. A revision is None only
when the files cannot be read; then nothing is rebuilt or reported.
"""

from __future__ import annotations

import hashlib
import os
import posixpath
import re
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
    context: str  # repository path of the build context ("" for the root)
    paths: Tuple[str, ...]  # repository paths the Dockerfile copies, Dockerfile included
    up: str  # the ./dev up command that starts the service


SOURCES: Dict[str, Source] = {
    "bff": Source(
        "BFF_SOURCE_REVISION",
        "",
        (*_WORKSPACE_FILES, "packages", "apps/bff"),
        "./dev up",
    ),
    "web": Source(
        "WEB_SOURCE_REVISION",
        "",
        (*_WORKSPACE_FILES, "packages", "apps/web"),
        "./dev up web",
    ),
    "visualizer-3d": Source(
        "VIZ_SOURCE_REVISION",
        "apps/visualizer-3d",
        (
            "apps/visualizer-3d/Dockerfile",
            "apps/visualizer-3d/nginx",
            "apps/visualizer-3d/public",
        ),
        "./dev up viz",
    ),
}

_UNLABELLED = ("", "unknown")


@dataclass(frozen=True)
class _Pattern:
    regex: "re.Pattern[str]"
    negated: bool
    text: str


def _compile(pattern: str) -> "re.Pattern[str]":
    """Docker's translation: `*` and `?` stay inside one path segment, `**`
    spans segments, and the match is anchored at the context root."""
    out = "^"
    i = 0
    while i < len(pattern):
        ch = pattern[i]
        if ch == "*" and pattern[i + 1 : i + 2] == "*":
            i += 1
            if pattern[i + 1 : i + 2] == "/":
                i += 1
            out += ".*" if i + 1 >= len(pattern) else "(.*/)?"
        elif ch == "*":
            out += "[^/]*"
        elif ch == "?":
            out += "[^/]"
        elif ch == "\\" and i + 1 < len(pattern):
            i += 1
            out += re.escape(pattern[i])
        else:
            out += re.escape(ch)
        i += 1
    return re.compile(out + "$")


def dockerignore_patterns(text: str) -> List[_Pattern]:
    patterns: List[_Pattern] = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        negated = line.startswith("!")
        if negated:
            line = line[1:].strip()
        line = posixpath.normpath(line).lstrip("/")
        if line in ("", "."):
            continue
        patterns.append(_Pattern(_compile(line), negated, line))
    return patterns


def excluded(path: str, patterns: Sequence[_Pattern]) -> bool:
    """Whether Docker leaves `path` (relative to the context, `/`-separated)
    out of the context: a pattern matching the path or one of its parent
    directories decides, and the last deciding pattern wins."""
    parts = path.split("/")
    candidates = ["/".join(parts[: i + 1]) for i in range(len(parts))]
    matched = False
    for pattern in patterns:
        if pattern.negated != matched:
            continue
        if any(pattern.regex.match(candidate) for candidate in candidates):
            matched = not pattern.negated
    return matched


def _prunable(path: str, patterns: Sequence[_Pattern]) -> bool:
    """An excluded directory no `!` pattern could reach into."""
    if not excluded(path, patterns):
        return False
    return not any(
        p.negated and (p.text.startswith(path + "/") or any(c in p.text for c in "*?["))
        for p in patterns
    )


def tree_revision(
    paths: Sequence[str], *, context: str = "", root: Path = REPO_ROOT
) -> Optional[str]:
    """12 hex characters of a sha256 over the files under `paths` (repository
    paths inside `context`) that the context's .dockerignore keeps, and over
    that .dockerignore; None when they cannot be read."""
    base = root / context
    try:
        ignore_file = base / ".dockerignore"
        ignore = ignore_file.read_bytes() if ignore_file.is_file() else b""
        patterns = dockerignore_patterns(ignore.decode())
        files = set()
        for path in paths:
            start = root / path
            if start.is_file() or start.is_symlink():
                files.add(start)
                continue
            for dirpath, dirnames, filenames in os.walk(start):
                rel_dir = Path(dirpath).relative_to(base).as_posix()
                dirnames[:] = [d for d in dirnames if not _prunable(f"{rel_dir}/{d}", patterns)]
                files.update(Path(dirpath) / name for name in filenames)
        digest = hashlib.sha256(b".dockerignore\0" + hashlib.sha256(ignore).digest())
        for path in sorted(files):
            rel = path.relative_to(base).as_posix()
            if excluded(rel, patterns):
                continue
            data = os.readlink(path).encode() if path.is_symlink() else path.read_bytes()
            digest.update(rel.encode() + b"\0" + hashlib.sha256(data).digest())
    except OSError:
        return None
    return digest.hexdigest()[:12]


def tree_revisions(*, root: Path = REPO_ROOT) -> Dict[str, Optional[str]]:
    return {
        service: tree_revision(source.paths, context=source.context, root=root)
        for service, source in SOURCES.items()
    }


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
        return "info", "no working-tree revision (source files unreadable)"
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
