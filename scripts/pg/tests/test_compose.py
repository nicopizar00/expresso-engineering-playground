from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import compose  # noqa: E402
from pg.paths import COMPOSE_DEV_FILE, COMPOSE_FILE  # noqa: E402


class ComposeCmdTests(unittest.TestCase):
    def test_base_cmd_includes_main_compose_file(self) -> None:
        cmd = compose.base_cmd()
        self.assertEqual(cmd[0:2], ["docker", "compose"])
        self.assertIn("-f", cmd)
        self.assertIn(str(COMPOSE_FILE), cmd)

    def test_profiles_emitted_before_subcommand(self) -> None:
        cmd = compose.base_cmd(profiles=["web", "viz"])
        first_file_idx = cmd.index("-f")
        profile_indices = [i for i, tok in enumerate(cmd) if tok == "--profile"]
        self.assertTrue(profile_indices)
        for idx in profile_indices:
            self.assertLess(idx, first_file_idx)
        self.assertIn("web", cmd)
        self.assertIn("viz", cmd)

    def test_extra_files_appended_in_order(self) -> None:
        cmd = compose.base_cmd(extra_files=[COMPOSE_DEV_FILE])
        files = [cmd[i + 1] for i, tok in enumerate(cmd) if tok == "-f"]
        self.assertEqual(files, [str(COMPOSE_FILE), str(COMPOSE_DEV_FILE)])


class RunBffDevTests(unittest.TestCase):
    def test_rebuilds_dev_image_before_running(self) -> None:
        with mock.patch.object(compose, "env", return_value={}), mock.patch.object(
            compose.subprocess, "run"
        ) as run:
            run.return_value.returncode = 0
            compose.run_bff_dev(["true"])
        cmd = run.call_args.args[0]
        tail = cmd[cmd.index("run") :]
        self.assertEqual(tail, ["run", "--rm", "--build", "--no-deps", "bff", "true"])


class SourceRevisionEnvTests(unittest.TestCase):
    # A command that can build an image passes the source revisions that
    # label it (pg.revision); read-only commands skip the hashing.
    def test_building_commands_carry_source_revisions(self) -> None:
        revisions = {"WEB_SOURCE_REVISION": "abc"}
        for args in (["up", "-d"], ["build", "web"]):
            with self.subTest(args=args), mock.patch.object(
                compose, "env", return_value=revisions
            ), mock.patch.object(compose.subprocess, "run") as run:
                run.return_value.returncode = 0
                compose.run(args)
            self.assertEqual(run.call_args.kwargs["env"], revisions)

    def test_bff_dev_run_carries_source_revisions(self) -> None:
        revisions = {"BFF_SOURCE_REVISION": "abc"}
        with mock.patch.object(compose, "env", return_value=revisions), mock.patch.object(
            compose.subprocess, "run"
        ) as run:
            run.return_value.returncode = 0
            compose.run_bff_dev(["true"])
        self.assertEqual(run.call_args.kwargs["env"], revisions)

    def test_revisions_are_hashed_per_command(self) -> None:
        # An edit between two commands must reach the second one's label.
        with mock.patch.object(
            compose.revision, "tree_revisions", side_effect=[{"web": "w1"}, {"web": "w2"}]
        ), mock.patch.object(compose.subprocess, "run") as run:
            run.return_value.returncode = 0
            compose.run(["build", "web"])
            compose.run(["up", "-d"])
        labels = [call.kwargs["env"]["WEB_SOURCE_REVISION"] for call in run.call_args_list]
        self.assertEqual(labels, ["w1", "w2"])

    def test_given_revisions_are_used_as_is(self) -> None:
        with mock.patch.object(compose.revision, "tree_revisions") as trees, mock.patch.object(
            compose.subprocess, "run"
        ) as run:
            run.return_value.returncode = 0
            compose.run(["build", "web"], revisions={"web": "w9"})
        trees.assert_not_called()
        self.assertEqual(run.call_args.kwargs["env"]["WEB_SOURCE_REVISION"], "w9")

    def test_read_only_commands_skip_hashing(self) -> None:
        with mock.patch.object(compose, "env") as env, mock.patch.object(
            compose.subprocess, "run"
        ) as run:
            compose.capture(["ps", "-a"])
        env.assert_not_called()
        self.assertIsNone(run.call_args.kwargs.get("env"))


class DevOverrideImageTests(unittest.TestCase):
    # The dev stage must not share the runtime stage's default image tag, or
    # one-off dev runs (seed, migrate) can silently reuse the runtime image,
    # and ./dev status could not tell a synced dev container from a stale one.
    def test_bff_and_web_dev_stages_have_own_image_tags(self) -> None:
        text = COMPOSE_DEV_FILE.read_text()
        for service in ("bff", "web", "visualizer-3d"):
            block = re.search(rf"^  {service}:\n((?:    .*\n|\n)+)", text, re.MULTILINE)
            self.assertIsNotNone(block, service)
            self.assertRegex(block.group(1), rf"image: \S+/{service}:dev")

    # Compose resolves a watch path against the compose file's directory
    # (infra/docker), and `docker compose watch` starts without a warning
    # when the path does not exist, so a wrong path syncs nothing silently.
    def test_every_watch_path_exists(self) -> None:
        text = COMPOSE_DEV_FILE.read_text()
        paths = re.findall(r"^\s+path: (\S+)$", text, re.MULTILINE)
        self.assertTrue(paths)
        for path in paths:
            self.assertTrue((COMPOSE_DEV_FILE.parent / path).exists(), path)

    # The iframe wrapper and the visualizer message constants live in
    # apps/web/src; without a sync rule there, `./dev dev` keeps serving the
    # old wrapper while scene edits reach nginx.
    def test_web_watch_syncs_app_and_src(self) -> None:
        text = COMPOSE_DEV_FILE.read_text()
        block = re.search(r"^  web:\n((?:    .*\n|\n)+)", text, re.MULTILINE)
        self.assertIsNotNone(block)
        for folder in ("app", "src"):
            self.assertRegex(
                block.group(1),
                rf"- action: sync\n\s+path: \.\./\.\./apps/web/{folder}\n"
                rf"\s+target: /workspace/apps/web/{folder}\n",
            )

    # next dev reads next.config.mjs (the /viz and /api/bff rewrites) only
    # when it starts, so a synced edit must also restart the container.
    def test_web_watch_restarts_on_next_config(self) -> None:
        text = COMPOSE_DEV_FILE.read_text()
        block = re.search(r"^  web:\n((?:    .*\n|\n)+)", text, re.MULTILINE)
        self.assertIsNotNone(block)
        self.assertRegex(
            block.group(1),
            r"- action: sync\+restart\n\s+path: \.\./\.\./apps/web/next\.config\.mjs\n"
            r"\s+target: /workspace/apps/web/next\.config\.mjs\n",
        )


if __name__ == "__main__":
    unittest.main()


class ImagesTests(unittest.TestCase):
    def test_built_services_take_the_project_default_name(self) -> None:
        config = (
            '{"name": "docker", "services": {'
            '"web": {"build": {}}, "postgres": {"image": "postgres:16-alpine"}}}'
        )
        with mock.patch.object(
            compose, "capture", return_value=mock.Mock(returncode=0, stdout=config)
        ):
            images = compose.images(profiles=["web"])
        self.assertEqual(images, {"web": "docker-web", "postgres": "postgres:16-alpine"})

    def test_unreadable_config_gives_no_images(self) -> None:
        with mock.patch.object(compose, "capture", return_value=mock.Mock(returncode=1, stdout="")):
            self.assertEqual(compose.images(), {})
