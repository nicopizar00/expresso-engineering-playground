"""Image source revisions: what `./dev up` rebuilds and `./dev status` reports.

Each app image records a hash of the files its Dockerfile copies. These tests
pin the hash, the inputs it covers, the Compose wiring that stamps it, and the
decisions built on it.
"""

from __future__ import annotations

import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import revision  # noqa: E402
from pg.paths import COMPOSE_FILE, REPO_ROOT  # noqa: E402

# Dockerfile and build context of each image, as compose.yaml builds it.
BUILDS = {
    "bff": ("apps/bff/Dockerfile", ""),
    "web": ("apps/web/Dockerfile", ""),
    "visualizer-3d": ("apps/visualizer-3d/Dockerfile", "apps/visualizer-3d"),
}


def _git(root: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


class TreeRevisionTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        _git(self.root, "init", "-q")
        (self.root / "app").mkdir()
        (self.root / "app" / "main.js").write_text("one\n")
        (self.root / "other.txt").write_text("outside\n")
        (self.root / ".gitignore").write_text("app/ignored.log\n")
        _git(self.root, "add", "app/main.js")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def rev(self) -> str:
        return revision.tree_revision(("app",), root=self.root)

    def test_is_twelve_hex_characters_and_stable(self) -> None:
        first = self.rev()
        self.assertRegex(first, r"^[0-9a-f]{12}$")
        self.assertEqual(first, self.rev())

    def test_changes_when_a_file_changes(self) -> None:
        before = self.rev()
        (self.root / "app" / "main.js").write_text("two\n")
        self.assertNotEqual(before, self.rev())

    def test_counts_untracked_files(self) -> None:
        before = self.rev()
        (self.root / "app" / "new.js").write_text("new\n")
        self.assertNotEqual(before, self.rev())

    def test_ignores_gitignored_files(self) -> None:
        before = self.rev()
        (self.root / "app" / "ignored.log").write_text("noise\n")
        self.assertEqual(before, self.rev())

    def test_ignores_files_outside_its_paths(self) -> None:
        before = self.rev()
        (self.root / "other.txt").write_text("changed\n")
        self.assertEqual(before, self.rev())

    def test_skips_a_tracked_file_deleted_from_disk(self) -> None:
        before = self.rev()
        (self.root / "app" / "main.js").unlink()
        self.assertNotEqual(before, self.rev())

    def test_is_none_outside_a_git_checkout(self) -> None:
        with tempfile.TemporaryDirectory() as bare:
            self.assertIsNone(revision.tree_revision(("app",), root=Path(bare)))


class SourceCoverageTests(unittest.TestCase):
    """A COPY the hash does not cover would let a stale image pass as current."""

    def test_every_built_image_has_a_source(self) -> None:
        self.assertEqual(set(revision.SOURCES), set(BUILDS))

    def test_every_copy_source_is_hashed(self) -> None:
        for service, (dockerfile, context) in BUILDS.items():
            covered = revision.SOURCES[service].paths
            sources = [dockerfile]
            for line in (REPO_ROOT / dockerfile).read_text().splitlines():
                tokens = line.split()
                if not tokens or tokens[0] != "COPY":
                    continue
                args = tokens[1:]
                if any(arg.startswith("--from") for arg in args):
                    continue
                args = [arg for arg in args if not arg.startswith("--")]
                for src in args[:-1]:
                    src = src.rstrip("/").removeprefix("./")
                    sources.append(f"{context}/{src}" if context else src)
            for src in sources:
                with self.subTest(service=service, source=src):
                    self.assertTrue(
                        any(src == path or src.startswith(path + "/") for path in covered),
                        f"{src} is copied into {service} but not hashed",
                    )


class ComposeWiringTests(unittest.TestCase):
    def test_each_image_is_labelled_from_its_variable(self) -> None:
        services = yaml.safe_load(COMPOSE_FILE.read_text())["services"]
        for service, source in revision.SOURCES.items():
            with self.subTest(service=service):
                labels = services[service]["build"]["labels"]
                self.assertEqual(labels[revision.LABEL], f"${{{source.env}:-unknown}}")


class ParseInspectTests(unittest.TestCase):
    def test_rows_follow_the_sources_order(self) -> None:
        text = (
            "visualizer-3d\tdocker-visualizer-3d\tv1\n"
            "postgres\tpostgres:16-alpine\t\n"
            "bff\tdocker-bff\t\n"
        )
        self.assertEqual(
            revision.parse_inspect(text),
            [("bff", "docker-bff", ""), ("visualizer-3d", "docker-visualizer-3d", "v1")],
        )


class RevisionEnvTests(unittest.TestCase):
    def test_maps_known_revisions_to_their_variables(self) -> None:
        env = revision.revision_env({"bff": "aaa", "web": None, "visualizer-3d": "ccc"})
        self.assertEqual(env, {"BFF_SOURCE_REVISION": "aaa", "VIZ_SOURCE_REVISION": "ccc"})


class NeedsBuildTests(unittest.TestCase):
    def test_current_image_is_kept(self) -> None:
        self.assertFalse(revision.needs_build("abc", "abc"))

    def test_image_from_other_source_is_rebuilt(self) -> None:
        self.assertTrue(revision.needs_build("old", "abc"))

    def test_unlabelled_image_is_rebuilt(self) -> None:
        for label in ("", "unknown"):
            with self.subTest(label=label):
                self.assertTrue(revision.needs_build(label, "abc"))

    def test_missing_image_is_left_to_compose(self) -> None:
        self.assertFalse(revision.needs_build(None, "abc"))

    def test_unknown_tree_builds_nothing(self) -> None:
        self.assertFalse(revision.needs_build("old", None))

    def test_stale_services_keeps_only_images_to_rebuild(self) -> None:
        trees = {"bff": "b1", "web": "w2", "visualizer-3d": "v1"}
        labels = {"docker-bff": "b1", "docker-web": "w1"}  # no visualizer image yet
        stale = revision.stale_services(
            ["bff", "web", "visualizer-3d", "postgres"],
            trees,
            image_of=lambda service: f"docker-{service}",
            label_of=labels.get,
        )
        self.assertEqual(stale, ["web"])


class DescribeTests(unittest.TestCase):
    def test_current_image_passes(self) -> None:
        self.assertEqual(
            revision.describe("web", "docker-web", "abc", "abc"),
            ("pass", "built from the working tree"),
        )

    def test_other_source_warns_with_the_up_command(self) -> None:
        level, text = revision.describe("visualizer-3d", "docker-visualizer-3d", "old", "abc")
        self.assertEqual(level, "warn")
        self.assertIn("built from other source", text)
        self.assertIn("./dev up viz", text)

    def test_unlabelled_image_warns(self) -> None:
        level, text = revision.describe("bff", "docker-bff", "", "abc")
        self.assertEqual(level, "warn")
        self.assertIn("before images recorded their source", text)
        self.assertTrue(re.search(r"\./dev up updates", text), text)

    def test_dev_image_is_synced_not_compared(self) -> None:
        level, text = revision.describe("web", "mini-commerce/web:dev", "old", "abc")
        self.assertEqual(level, "info")
        self.assertIn("./dev dev", text)

    def test_unknown_tree_is_reported(self) -> None:
        level, _ = revision.describe("web", "docker-web", "abc", None)
        self.assertEqual(level, "info")


if __name__ == "__main__":
    unittest.main()
