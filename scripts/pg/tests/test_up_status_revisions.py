"""`./dev up` rebuilds stale app images; `./dev status` reports them."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import compose, revision, status, up  # noqa: E402


class RebuildStaleImagesTests(unittest.TestCase):
    def _rebuild(self, labels):
        images = {s: f"docker-{s}" for s in ("bff", "web", "visualizer-3d")}
        trees = {"bff": "b1", "web": "w1", "visualizer-3d": "v1"}
        with mock.patch.object(compose, "images", return_value=images), mock.patch.object(
            revision, "tree_revisions", return_value=trees
        ), mock.patch.object(revision, "image_label", side_effect=labels.get), mock.patch.object(
            compose, "run", return_value=0
        ) as run, mock.patch("builtins.print"):
            up._rebuild_stale_images(["bff", "web"], ["web"])
        return [call.args[0] for call in run.call_args_list]

    def test_builds_only_the_stale_images(self) -> None:
        cmds = self._rebuild({"docker-bff": "b1", "docker-web": "old"})
        self.assertEqual(cmds, [["build", "web"]])

    def test_builds_nothing_when_every_image_is_current(self) -> None:
        self.assertEqual(self._rebuild({"docker-bff": "b1", "docker-web": "w1"}), [])


class StatusImageSourcesTests(unittest.TestCase):
    def test_reports_each_running_app_container(self) -> None:
        ps = mock.Mock(returncode=0, stdout="id1\nid2\n")
        inspect = mock.Mock(returncode=0, stdout="web\tdocker-web\told\nbff\tdocker-bff\tb1\n")
        with mock.patch.object(compose, "capture", return_value=ps), mock.patch.object(
            status.subprocess, "run", return_value=inspect
        ) as run, mock.patch.object(
            revision, "tree_revisions", return_value={"bff": "b1", "web": "w1"}
        ), mock.patch("builtins.print") as printed:
            status._image_sources()
        self.assertEqual(run.call_args.args[0][:2], ["docker", "inspect"])
        out = "\n".join(str(call.args[0]) for call in printed.call_args_list if call.args)
        self.assertIn("bff", out)
        self.assertIn("built from the working tree", out)
        self.assertIn("./dev up web updates it", out)

    def test_prints_nothing_without_app_containers(self) -> None:
        ps = mock.Mock(returncode=0, stdout="")
        with mock.patch.object(compose, "capture", return_value=ps), mock.patch(
            "builtins.print"
        ) as printed:
            status._image_sources()
        printed.assert_not_called()


if __name__ == "__main__":
    unittest.main()
