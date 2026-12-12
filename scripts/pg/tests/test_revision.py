"""Image source revisions: what `./dev up` rebuilds and `./dev status` reports.

Each app image records a hash of the files its Dockerfile copies, as Docker
sends them. These tests pin the hash, the inputs it covers, the Compose
wiring that stamps it, and the decisions built on it.
"""

from __future__ import annotations

import re
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import revision  # noqa: E402
from pg.paths import COMPOSE_FILE, REPO_ROOT  # noqa: E402

# Dockerfile of each image.
DOCKERFILES = {
    "bff": "apps/bff/Dockerfile",
    "web": "apps/web/Dockerfile",
    "visualizer-3d": "apps/visualizer-3d/Dockerfile",
}


class DockerignoreTests(unittest.TestCase):
    """Docker's matching: patterns anchor at the context root, `**` spans
    directories, a matching directory excludes everything below it, and the
    last matching pattern wins."""

    def excluded(self, ignore: str, path: str) -> bool:
        return revision.excluded(path, revision.dockerignore_patterns(ignore))

    def test_double_star_matches_at_any_depth(self) -> None:
        self.assertTrue(self.excluded("**/node_modules", "node_modules/a.js"))
        self.assertTrue(self.excluded("**/node_modules", "apps/web/node_modules/x/y.js"))

    def test_plain_pattern_matches_only_at_the_root(self) -> None:
        self.assertTrue(self.excluded("*.log", "debug.log"))
        self.assertFalse(self.excluded("*.log", "app/debug.log"))
        self.assertFalse(self.excluded(".DS_Store", "public/.DS_Store"))

    def test_directory_excludes_its_contents(self) -> None:
        self.assertTrue(self.excluded("docs", "docs/a/b.md"))
        self.assertTrue(self.excluded("/docs", "docs/a.md"))

    def test_last_match_wins(self) -> None:
        ignore = "**/.env.*\n!.env.example\n"
        self.assertFalse(self.excluded(ignore, ".env.example"))
        self.assertTrue(self.excluded(ignore, "apps/web/.env.example"))
        self.assertTrue(self.excluded(ignore, ".env.local"))

    def test_comments_and_blank_lines_are_ignored(self) -> None:
        self.assertFalse(self.excluded("# a.js\n\n", "a.js"))


class RepositoryDockerignoreTests(unittest.TestCase):
    """Host caches stay out of the images, and out of the hash: otherwise a
    local typecheck or a Finder visit would make ./dev up rebuild."""

    def excluded(self, context: str, path: str) -> bool:
        ignore = (REPO_ROOT / context / ".dockerignore").read_text()
        return revision.excluded(path, revision.dockerignore_patterns(ignore))

    def test_typescript_build_info_is_not_sent(self) -> None:
        self.assertTrue(self.excluded("", "apps/web/tsconfig.tsbuildinfo"))

    def test_finder_files_are_not_sent(self) -> None:
        self.assertTrue(self.excluded("", "apps/web/src/.DS_Store"))
        self.assertTrue(self.excluded("apps/visualizer-3d", "public/.DS_Store"))


class TreeRevisionTests(unittest.TestCase):
    """The hash covers what Docker sends: the paths a Dockerfile copies, as
    filtered by the context's .dockerignore, and that file itself."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.write(".dockerignore", "**/node_modules\n*.log\n!keep.log\n")
        self.write(".gitignore", "app/cache.txt\n")
        self.write("app/main.js", "one\n")
        self.write("app/node_modules/dep.js", "dep\n")
        self.write("root.log", "root\n")
        self.write("keep.log", "keep\n")
        self.write("other.txt", "outside\n")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def write(self, rel: str, text: str) -> None:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def rev(self) -> str:
        return revision.tree_revision(("app", "root.log", "keep.log"), root=self.root)

    def assertChangedBy(self, rel: str, text: str) -> None:
        before = self.rev()
        self.write(rel, text)
        self.assertNotEqual(before, self.rev(), rel)

    def assertUnchangedBy(self, rel: str, text: str) -> None:
        before = self.rev()
        self.write(rel, text)
        self.assertEqual(before, self.rev(), rel)

    def test_is_twelve_hex_characters_and_stable(self) -> None:
        first = self.rev()
        self.assertRegex(first, r"^[0-9a-f]{12}$")
        self.assertEqual(first, self.rev())

    def test_changes_when_a_file_changes_or_appears(self) -> None:
        self.assertChangedBy("app/main.js", "two\n")
        self.assertChangedBy("app/new.js", "new\n")

    def test_counts_a_git_ignored_file_docker_sends(self) -> None:
        self.assertChangedBy("app/cache.txt", "cached\n")

    def test_ignores_what_dockerignore_excludes(self) -> None:
        self.assertUnchangedBy("app/node_modules/dep.js", "dep 2\n")
        self.assertUnchangedBy("root.log", "root 2\n")

    def test_counts_a_re_included_file(self) -> None:
        self.assertChangedBy("keep.log", "keep 2\n")

    def test_changes_when_dockerignore_changes(self) -> None:
        self.assertChangedBy(".dockerignore", "**/node_modules\n")

    def test_ignores_files_outside_its_paths(self) -> None:
        self.assertUnchangedBy("other.txt", "changed\n")

    def test_reads_dockerignore_from_the_context(self) -> None:
        self.write("ctx/.dockerignore", "skip.txt\n")
        self.write("ctx/skip.txt", "one\n")
        before = revision.tree_revision(("ctx/skip.txt",), context="ctx", root=self.root)
        self.write("ctx/skip.txt", "two\n")
        after = revision.tree_revision(("ctx/skip.txt",), context="ctx", root=self.root)
        self.assertEqual(before, after)


class SourceCoverageTests(unittest.TestCase):
    """A COPY the hash does not cover would let a stale image pass as current."""

    def test_every_built_image_has_a_source(self) -> None:
        self.assertEqual(set(revision.SOURCES), set(DOCKERFILES))

    def test_contexts_match_compose(self) -> None:
        services = yaml.safe_load(COMPOSE_FILE.read_text())["services"]
        for service, source in revision.SOURCES.items():
            with self.subTest(service=service):
                context = (COMPOSE_FILE.parent / services[service]["build"]["context"]).resolve()
                self.assertEqual(context, (REPO_ROOT / source.context).resolve())

    def test_every_copy_source_is_hashed(self) -> None:
        for service, dockerfile in DOCKERFILES.items():
            source = revision.SOURCES[service]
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
                    sources.append(f"{source.context}/{src}" if source.context else src)
            for src in sources:
                with self.subTest(service=service, source=src):
                    self.assertTrue(
                        any(src == path or src.startswith(path + "/") for path in source.paths),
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
