"""Start the local app stack and its observability services."""

from __future__ import annotations

import time
from typing import Dict, List, Optional, Sequence

from pg import compose, revision
from pg.ansi import bold, fail, header, info, pass_, warn
from pg.paths import BFF_PORT, ENV_BOOTSTRAPPED, GRAFANA_PORT, STUDIO_PORT, VIZ_PORT, WEB_PORT
from pg.ports import pid_on_port, port_in_use

VALID_TARGETS = ("core", "web", "viz", "admin", "obs", "full")
OBSERVABILITY_SERVICES: tuple[str, ...] = (
    "tempo",
    "prometheus",
    "loki",
    "grafana",
    "postgres-exporter",
)


def _parse(args: Sequence[str]) -> tuple[str, bool]:
    target = "core"
    fresh = False
    for arg in args:
        if arg == "--fresh":
            fresh = True
        elif arg in VALID_TARGETS:
            target = arg
        elif arg:
            fail(f"Unknown argument '{arg}'. Use: {' | '.join(VALID_TARGETS)} [--fresh]")
            raise SystemExit(1)
    return target, fresh


def _profiles_for(target: str) -> List[str]:
    profiles: List[str] = []
    if target in ("web", "full"):
        profiles.append("web")
    if target in ("viz", "full"):
        profiles.append("viz")
    if target in ("admin", "full"):
        profiles.append("admin")
    return profiles


def _extra_services(target: str) -> List[str]:
    extra: List[str] = []
    if target in ("web", "full"):
        extra.append("web")
    if target in ("viz", "full"):
        extra.append("visualizer-3d")
    if target in ("admin", "full"):
        extra.append("prisma-studio")
    return extra


def _rebuild_stale_images(
    services: Sequence[str], profiles: Sequence[str]
) -> Dict[str, Optional[str]]:
    """`compose up` runs whichever image was built last. Rebuild the app
    images whose source label differs from the working tree (pg.revision),
    and only those: even a fully cached build gets a new image ID, so
    `up --build` would recreate every container on every run. Returns the
    revisions it compared, which also label the build, so the comparison
    and the label come from one hash."""
    trees = revision.tree_revisions()
    images = compose.images(profiles=profiles)
    stale = revision.stale_services(
        [service for service in services if service in images],
        trees,
        image_of=images.__getitem__,
        label_of=revision.image_label,
    )
    if stale:
        info(f"Rebuilding {', '.join(stale)}: image built from other source than the working tree")
        compose.run(["build", *stale], profiles=profiles, revisions=trees)
    return trees


def _start_observability() -> bool:
    rc = compose.run(
        ["up", "-d", "--wait", "--wait-timeout", "120", *OBSERVABILITY_SERVICES],
        check=False,
    )
    if rc != 0:
        warn(
            "Observability services did not become healthy; the app stack is up. "
            "Run ./dev status, then ./dev up again."
        )
    return rc == 0


def run(args: Sequence[str]) -> int:
    target, fresh = _parse(args)

    if fresh:
        header(f"Fresh start ({target}) — dropping postgres volume...")
        warn("This will delete all database data (catalog, orders). Cart is in-memory.")
        compose.run(
            ["down", "-v", "--remove-orphans"],
            profiles=["web", "viz", "admin"],
            check=False,
        )
        pass_("Volumes removed")
        print()

    header(f"Starting local app stack ({target})...")

    if ENV_BOOTSTRAPPED:
        pass_(".env created from .env.example")

    # Port collision pre-flight (additive: only error on foreign holders).
    if port_in_use(BFF_PORT):
        own = compose.capture(["ps", "--services", "--filter", "status=running"])
        if "bff" in (own.stdout or "").splitlines():
            info(f"Port {BFF_PORT} held by our bff container — reconciling in place")
        else:
            warn(f"Port {BFF_PORT} is in use — stopping existing services...")
            compose.run(["down"], profiles=["web", "viz", "admin"], check=False)
            time.sleep(1.5)
            if port_in_use(BFF_PORT):
                pid = pid_on_port(BFF_PORT)
                fail(
                    f"Port {BFF_PORT} still occupied"
                    + (f" (PID {pid})" if pid else "")
                    + " after stopping Docker services."
                )
                info(f"Kill the non-Docker process: kill {pid or '<PID>'}")
                return 1
            pass_(f"Port {BFF_PORT} is free")

    # 1. Always-on dependencies.
    compose.run(["up", "-d", "--wait", "postgres", "otel-collector"])
    pass_("Postgres is healthy")

    # 2. Migrations + seed via a dev-stage one-off container so the host
    #    does not need pnpm/Prisma installed.
    info("Running prisma migrate deploy...")
    compose.run_bff_dev(
        ["pnpm", "--filter", "@mini-commerce/bff", "exec", "prisma", "migrate", "deploy"]
    )
    pass_("Schema is up to date")

    info("Running prisma db seed...")
    compose.run_bff_dev(["pnpm", "--filter", "@mini-commerce/bff", "exec", "prisma", "db", "seed"])
    pass_("Seed complete")

    # 3. BFF + any profiled services for the requested target.
    profiles = _profiles_for(target)
    extra = _extra_services(target)
    trees = _rebuild_stale_images(["bff", *extra], profiles)
    compose.run(["up", "-d", "--wait", "bff", *extra], profiles=profiles, revisions=trees)

    print()
    pass_(f"BFF is running on http://localhost:{BFF_PORT}")
    if "web" in extra:
        pass_(f"Web is running on http://localhost:{WEB_PORT}")
    if "visualizer-3d" in extra:
        pass_(f"Visualizer is running on http://localhost:{VIZ_PORT}")
    if "prisma-studio" in extra:
        pass_(f"Prisma Studio is running on http://localhost:{STUDIO_PORT}")
    if _start_observability():
        pass_(f"Grafana is running on http://localhost:{GRAFANA_PORT}/grafana/")
    print()
    info(f"Run {bold('./dev dev')} for hot-reload (docker compose watch)")
    info(f"Run {bold('./dev status')} to check service health")
    print()
    return 0
