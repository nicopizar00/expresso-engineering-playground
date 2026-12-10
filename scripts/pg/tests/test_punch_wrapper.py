from __future__ import annotations

import os
import pty
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

REPO_ROOT = Path(__file__).resolve().parents[3]
PUNCH_BIN = REPO_ROOT / "bin" / "punch"


class PunchWrapperTests(unittest.TestCase):
    def run_interactive_wrapper(
        self, answer: str, *, dependency_status: int = 0
    ) -> tuple[int, list[str], str]:
        with TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            bin_path = root / "bin"
            bin_path.mkdir()
            events_path = root / "events.log"

            docker_stub = bin_path / "docker"
            docker_stub.write_text(
                "#!/bin/sh\n"
                "printf 'docker' >> \"$PUNCH_TEST_EVENTS\"\n"
                'for arg in "$@"; do printf \'\\t%s\' "$arg" >> "$PUNCH_TEST_EVENTS"; done\n'
                "printf '\\n' >> \"$PUNCH_TEST_EVENTS\"\n",
                encoding="utf-8",
            )
            docker_stub.chmod(0o755)

            # Pre-seed the venv so bin/punch skips real creation and every
            # python3 call it makes (dependency probe, install, final
            # `python3 -m punch menu`) resolves to this stub via PATH.
            venv_dir = root / "venv"
            venv_bin = venv_dir / "bin"
            venv_bin.mkdir(parents=True)
            python3_stub = venv_bin / "python3"
            python3_stub.write_text(
                "#!/bin/sh\n"
                'if [ "$1" = "-c" ]; then exit "$PUNCH_TEST_DEP_STATUS"; fi\n'
                'if [ "$1" = "-m" ] && [ "$2" = "pip" ] && [ "$PUNCH_TEST_DEP_STATUS" != "0" ]; then\n'
                '    exit "$PUNCH_TEST_DEP_STATUS"\n'
                "fi\n"
                "printf 'python3' >> \"$PUNCH_TEST_EVENTS\"\n"
                'for arg in "$@"; do printf \'\\t%s\' "$arg" >> "$PUNCH_TEST_EVENTS"; done\n'
                "printf '\\n' >> \"$PUNCH_TEST_EVENTS\"\n",
                encoding="utf-8",
            )
            python3_stub.chmod(0o755)

            environment = {
                **os.environ,
                "PATH": f"{bin_path}{os.pathsep}{os.environ['PATH']}",
                "PUNCH_TEST_EVENTS": str(events_path),
                "PUNCH_TEST_DEP_STATUS": str(dependency_status),
                "PUNCH_VENV_DIR": str(venv_dir),
            }
            master, slave = pty.openpty()
            try:
                process = subprocess.Popen(
                    [str(PUNCH_BIN)],
                    cwd=REPO_ROOT,
                    env=environment,
                    stdin=slave,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                )
                os.close(slave)
                os.write(master, f"{answer}\n".encode())
                stdout, stderr = process.communicate(timeout=10)
            finally:
                os.close(master)
            events = (
                events_path.read_text(encoding="utf-8").splitlines() if events_path.exists() else []
            )
            return process.returncode, events, stderr

    def test_noninteractive_wrapper_exits_before_build_or_menu(self) -> None:
        with TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            bin_path = root / "bin"
            bin_path.mkdir()
            events_path = root / "events.log"

            for command in ("docker", "python3"):
                executable = bin_path / command
                executable.write_text(
                    "#!/bin/sh\n"
                    f"printf '{command}' >> \"$PUNCH_TEST_EVENTS\"\n"
                    'for arg in "$@"; do printf \'\\t%s\' "$arg" >> "$PUNCH_TEST_EVENTS"; done\n'
                    "printf '\\n' >> \"$PUNCH_TEST_EVENTS\"\n",
                    encoding="utf-8",
                )
                executable.chmod(0o755)

            environment = {
                **os.environ,
                "PATH": f"{bin_path}{os.pathsep}{os.environ['PATH']}",
                "PUNCH_TEST_EVENTS": str(events_path),
            }
            result = subprocess.run(
                [str(PUNCH_BIN), "--example-option"],
                cwd=REPO_ROOT,
                env=environment,
                capture_output=True,
                text=True,
                check=False,
                stdin=subprocess.DEVNULL,
            )

            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertIn("requires a terminal", result.stderr)
            self.assertFalse(events_path.exists())

    def test_declining_image_build_still_opens_job_menu(self) -> None:
        rc, events, stderr = self.run_interactive_wrapper("n")
        self.assertEqual(rc, 0, stderr)
        self.assertEqual(
            events,
            [
                "python3\t-m\tpunch\tmenu\t" f"{REPO_ROOT / 'tests/performance/k6/jobs'}",
            ],
        )

    def test_accepting_image_build_runs_it_before_job_menu(self) -> None:
        rc, events, stderr = self.run_interactive_wrapper("y")
        self.assertEqual(rc, 0, stderr)
        self.assertEqual(
            events,
            [
                "docker\tcompose\t-f\t"
                f"{REPO_ROOT / 'infra/docker/compose.performance.yaml'}\tbuild\tk6\tk6-browser",
                "python3\t-m\tpunch\tmenu\t" f"{REPO_ROOT / 'tests/performance/k6/jobs'}",
            ],
        )

    def test_venv_left_by_a_removed_python_is_recreated_from_scratch(self) -> None:
        # A Homebrew upgrade removes the venv's base Python, leaving bin/python3
        # a dangling symlink. `python3 -m venv DIR` alone keeps that link, so
        # the dependency probe falls through to the host Python and the
        # install fails; the launcher must clear the directory first.
        with TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            bin_path = root / "bin"
            bin_path.mkdir()
            events_path = root / "events.log"
            venv_dir = root / "venv"
            venv_bin = venv_dir / "bin"
            venv_bin.mkdir(parents=True)
            (venv_bin / "python3").symlink_to(root / "removed-python3.14")

            docker_stub = bin_path / "docker"
            docker_stub.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            docker_stub.chmod(0o755)

            venv_python = (
                "#!/bin/sh\n"
                'if [ "$1" = "-c" ]; then exit 0; fi\n'
                "printf 'python3' >> \"$PUNCH_TEST_EVENTS\"\n"
                'for arg in "$@"; do printf \'\\t%s\' "$arg" >> "$PUNCH_TEST_EVENTS"; done\n'
                "printf '\\n' >> \"$PUNCH_TEST_EVENTS\"\n"
            )
            # The host Python: has no menu dependencies, refuses pip (as
            # Homebrew's does), and builds a venv the way `venv` does: an
            # existing bin/python3 survives unless --clear is given.
            host_python = bin_path / "python3"
            host_python.write_text(
                "#!/bin/sh\n"
                'if [ "$1" = "-m" ] && [ "$2" = "venv" ]; then\n'
                "    printf 'host-python3' >> \"$PUNCH_TEST_EVENTS\"\n"
                '    for arg in "$@"; do printf \'\\t%s\' "$arg" >> "$PUNCH_TEST_EVENTS"; done\n'
                "    printf '\\n' >> \"$PUNCH_TEST_EVENTS\"\n"
                '    for dir in "$@"; do :; done\n'
                '    if [ "$3" = "--clear" ]; then rm -rf "$dir"; fi\n'
                '    mkdir -p "$dir/bin"\n'
                '    if [ ! -L "$dir/bin/python3" ]; then\n'
                "        cat > \"$dir/bin/python3\" <<'EOF'\n"
                f"{venv_python}"
                "EOF\n"
                '        chmod 755 "$dir/bin/python3"\n'
                "    fi\n"
                "    exit 0\n"
                "fi\n"
                "exit 1\n",
                encoding="utf-8",
            )
            host_python.chmod(0o755)

            environment = {
                **os.environ,
                "PATH": f"{bin_path}{os.pathsep}/usr/bin{os.pathsep}/bin",
                "PUNCH_TEST_EVENTS": str(events_path),
                "PUNCH_VENV_DIR": str(venv_dir),
            }
            master, slave = pty.openpty()
            try:
                process = subprocess.Popen(
                    [str(PUNCH_BIN)],
                    cwd=REPO_ROOT,
                    env=environment,
                    stdin=slave,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                )
                os.close(slave)
                os.write(master, b"n\n")
                _, stderr = process.communicate(timeout=10)
            finally:
                os.close(master)
            events = events_path.read_text(encoding="utf-8").splitlines()

        self.assertEqual(process.returncode, 0, stderr)
        self.assertEqual(
            events,
            [
                f"host-python3\t-m\tvenv\t--clear\t{venv_dir}",
                "python3\t-m\tpunch\tmenu\t" f"{REPO_ROOT / 'tests/performance/k6/jobs'}",
            ],
        )

    def test_missing_menu_dependency_fails_before_build_choice(self) -> None:
        rc, events, stderr = self.run_interactive_wrapper("y", dependency_status=1)
        self.assertEqual(rc, 1)
        self.assertEqual(events, [])
        self.assertIn("python3 -m venv --clear .cache/punch-venv", stderr)
        self.assertIn(
            ".cache/punch-venv/bin/python3 -m pip install -r vendor/punch/requirements.txt",
            stderr,
        )
        self.assertNotIn("Traceback", stderr)


if __name__ == "__main__":
    unittest.main()
