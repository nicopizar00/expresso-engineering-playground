"""Observability startup and Compose contracts for the local stack."""

from __future__ import annotations

import re
import unittest
from unittest import mock

from pg import compose, down, open_cmd, status, up
from pg.paths import COMPOSE_FILE, GRAFANA_PORT

SERVICES = ("tempo", "prometheus", "loki", "grafana", "postgres-exporter")
WARNING = (
    "Observability services did not become healthy; the app stack is up. "
    "Run ./dev status, then ./dev up again."
)


class ObservabilityTargetsTests(unittest.TestCase):
    def test_no_target_requests_the_obs_profile(self):
        for target in up.VALID_TARGETS:
            with self.subTest(target=target):
                self.assertNotIn("obs", up._profiles_for(target))

    def test_obs_target_equals_core(self):
        self.assertEqual(up._profiles_for("obs"), up._profiles_for("core"))
        self.assertEqual(up._extra_services("obs"), up._extra_services("core"))

    def test_extra_services_never_include_observability(self):
        for target in up.VALID_TARGETS:
            with self.subTest(target=target):
                self.assertFalse(set(up._extra_services(target)) & set(up.OBSERVABILITY_SERVICES))

    def test_down_drops_obs_profile(self):
        self.assertEqual(down._ALL_PROFILES, ["web", "viz", "admin"])

    def test_status_drops_obs_profile(self):
        self.assertEqual(status._ALL_PROFILES, ["web", "viz", "admin"])

    def test_open_lists_observability_urls(self):
        with mock.patch("builtins.print") as printed:
            self.assertEqual(open_cmd.run(), 0)
        output = "\n".join(str(call.args[0]) for call in printed.call_args_list if call.args)
        self.assertIn(f"http://localhost:{GRAFANA_PORT}/grafana/", output)
        self.assertRegex(output, r"Loki\s+.*http://localhost:\d+")
        self.assertNotIn("needs 'up obs'", output)


class StartObservabilityTests(unittest.TestCase):
    def test_starts_all_services_in_one_bounded_wait(self):
        with mock.patch.object(compose, "run", return_value=0) as run:
            self.assertTrue(up._start_observability())
        self.assertEqual(up.OBSERVABILITY_SERVICES, SERVICES)
        run.assert_called_once_with(
            ["up", "-d", "--wait", "--wait-timeout", "120", *SERVICES], check=False
        )

    def test_failure_warns_and_returns_false(self):
        with mock.patch.object(compose, "run", return_value=1), mock.patch.object(
            up, "warn"
        ) as warn:
            self.assertFalse(up._start_observability())
        warn.assert_called_once_with(WARNING)

    def test_every_target_starts_observability_after_the_app(self):
        for target in up.VALID_TARGETS:
            with self.subTest(target=target):
                commands, messages, warnings = self._run_target(target, 0)
                self.assertIn("bff", commands[-2])
                self.assertEqual(commands[-1][-5:], list(SERVICES))
                self.assertIn(
                    f"Grafana is running on http://localhost:{GRAFANA_PORT}/grafana/", messages
                )
                self.assertEqual(warnings, [])

    def test_observability_failure_leaves_app_up(self):
        commands, messages, warnings = self._run_target("core", 1)
        self.assertIn("bff", commands[-2])
        self.assertEqual(commands[-1][-5:], list(SERVICES))
        self.assertTrue(any(message.startswith("BFF is running") for message in messages))
        self.assertFalse(any(message.startswith("Grafana is running") for message in messages))
        self.assertEqual(warnings, [WARNING])

    def _run_target(self, target, observability_rc):
        with (
            mock.patch.object(compose, "run", side_effect=[0, 0, observability_rc]) as run,
            mock.patch.object(compose, "run_bff_dev"),
            mock.patch.object(up, "_rebuild_stale_images", return_value={}),
            mock.patch.object(up, "port_in_use", return_value=False),
            mock.patch.object(up, "pass_") as passed,
            mock.patch.object(up, "warn") as warned,
            mock.patch("builtins.print"),
        ):
            self.assertEqual(up.run([target]), 0)
        return (
            [call.args[0] for call in run.call_args_list],
            [call.args[0] for call in passed.call_args_list],
            [call.args[0] for call in warned.call_args_list],
        )


class ComposeContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.services = {}
        block = None
        in_services = False
        for line in COMPOSE_FILE.read_text().splitlines():
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if not line.startswith(" "):
                in_services = line == "services:"
                block = None
            elif in_services:
                service = re.fullmatch(r"  ([\w-]+):", line)
                if service:
                    block = cls.services.setdefault(service[1], [])
                elif block is not None:
                    block.append(line)

    def test_observability_services_have_no_profile(self):
        for name in SERVICES:
            with self.subTest(service=name):
                self.assertIn(name, self.services)
                self.assertNotRegex("\n".join(self.services[name]), r"(?m)^    profiles:")

    def test_observability_ports_bind_loopback(self):
        for name in ("tempo", "prometheus", "loki", "grafana"):
            with self.subTest(service=name):
                self.assertIn(name, self.services)
                block = "\n".join(self.services[name])
                ports = re.search(r"(?m)^    ports:\n((?:      - .*\n?)+)", block)
                self.assertIsNotNone(ports)
                for line in ports[1].splitlines():
                    self.assertRegex(line, r"""^      -\s+["']?127\.0\.0\.1:""")

    def test_loki_host_port_default_avoids_playwright_port(self):
        self.assertIn('      - "127.0.0.1:${LOKI_PORT:-3101}:3100"', self.services["loki"])

    def test_grafana_healthcheck_uses_sub_path(self):
        block = "\n".join(self.services["grafana"])
        self.assertRegex(block, r"(?m)^    healthcheck:\n      test:.*?/grafana/api/health")


if __name__ == "__main__":
    unittest.main()
