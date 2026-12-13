"""Check BFF endpoints, SSE, and the observability stack.

When the visualizer runs, it also checks that port 3002 (and, when the web
app runs too, its /viz proxy) serves the scene files in the working tree,
each with Cache-Control: no-cache, and that nginx on port 3002 streams the
BFF's SSE frames through its /api/bff proxy. A stale image or a stale
browser cache otherwise makes the two surfaces run different scene code.
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import http.cookiejar
import json
import os
import secrets
import time
import urllib.parse
import urllib.request
from contextlib import closing
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

from pg.ansi import dim, fail, green, header, info, pass_, red
from pg.http import HttpError, read_sse_data_frame, request_bytes, request_json
from pg.paths import (
    API_BASE,
    GRAFANA_PORT,
    LOKI_PORT,
    PROMETHEUS_PORT,
    REPO_ROOT,
    VIZ_PORT,
    WEB_PORT,
)
from pg.ports import port_in_use

SCENE_ROOT = REPO_ROOT / "apps" / "visualizer-3d" / "public"

Fetch = Callable[[str], Tuple[int, Dict[str, str], bytes]]


def _check(label: str, fn: Callable[[], None]) -> bool:
    try:
        fn()
        pass_(label)
        return True
    except HttpError as err:
        fail(f"{label}  — {err}")
        return False
    except Exception as err:  # noqa: BLE001
        fail(f"{label}  — {err}")
        return False


def _expect(
    method: str,
    path: str,
    status: int,
    body: dict | None = None,
    cookie_jar: Optional[http.cookiejar.CookieJar] = None,
) -> Callable[[], None]:
    def go() -> None:
        request_json(
            f"{API_BASE}{path}",
            method=method,
            body=body,
            expect_status=status,
            cookie_jar=cookie_jar,
        )

    return go


def _session_hash(sid: str) -> str:
    return hashlib.sha256(sid.encode("utf-8")).hexdigest()[:8]


def _has_hashed_cart_add(lines: Sequence[str], sid: str) -> bool:
    marker = f"session={_session_hash(sid)}"
    return any("cart add " in line and marker in line.split() for line in lines)


def _assert_redacted(lines: Sequence[str], sid: str) -> None:
    if any(sid in line for line in lines):
        raise HttpError("Loki cart add logs contain the raw session ID")
    if not _has_hashed_cart_add(lines, sid):
        raise HttpError("Loki has no cart add log with this session's hash")


def _grafana_admin_authorization() -> str:
    user = os.environ.get("GRAFANA_ADMIN_USER") or "admin"
    password = os.environ.get("GRAFANA_ADMIN_PASSWORD") or "admin"
    credentials = base64.b64encode(f"{user}:{password}".encode("utf-8")).decode("ascii")
    return f"Basic {credentials}"


def _grafana_admin_get(url: str, accept: str) -> bytes:
    request = urllib.request.Request(url, headers={"Accept": accept})
    request.add_unredirected_header("Authorization", _grafana_admin_authorization())
    with urllib.request.urlopen(request, timeout=5.0) as response:
        if response.status != 200:
            raise HttpError(f"Expected HTTP 200, got {response.status}")
        return response.read()


def _grafana_datasource_health(grafana: str) -> None:
    for uid in ("prometheus", "tempo", "loki"):
        try:
            if uid == "tempo":
                # Grafana 11.3's Tempo plugin does not implement the health endpoint.
                echo = _grafana_admin_get(
                    f"{grafana}/datasources/proxy/uid/tempo/api/echo", "text/plain"
                )
                if echo.strip() != b"echo":
                    raise HttpError("expected proxy response 'echo'")
                continue
            url = f"{grafana}/datasources/uid/{uid}/health"
            payload = json.loads(_grafana_admin_get(url, "application/json"))
            if not isinstance(payload, dict) or payload.get("status") != "OK":
                raise HttpError("expected health status OK")
        except (OSError, ValueError, HttpError) as err:
            raise HttpError(f"{uid}: {err}") from err


def _query_result(url: str, result_type: str, timeout: float) -> list:
    _, payload = request_json(url, expect_status=200, timeout=timeout)
    if not isinstance(payload, dict) or payload.get("status") != "success":
        raise HttpError("Expected a successful query response")
    data = payload.get("data")
    if not isinstance(data, dict) or data.get("resultType") != result_type:
        raise HttpError(f"Expected a {result_type} query result")
    result = data.get("result")
    if not isinstance(result, list):
        raise HttpError("Expected query result array")
    return result


def _poll(check: Callable[[float], bool], missing: str) -> None:
    deadline = time.monotonic() + 30.0
    while (remaining := deadline - time.monotonic()) > 0:
        if check(min(5.0, remaining)):
            return
        time.sleep(max(0.0, min(1.0, deadline - time.monotonic())))
    raise HttpError(missing)


def _observability_checks(jar: http.cookiejar.CookieJar) -> List[bool]:
    grafana = f"http://localhost:{GRAFANA_PORT}/grafana/api"

    def grafana_health() -> None:
        _, payload = request_json(f"{grafana}/health", expect_status=200)
        if not isinstance(payload, dict) or payload.get("database") != "ok":
            raise HttpError("Grafana database is not ok")

    def dashboards() -> None:
        for uid in ("expresso-health", "expresso-load"):
            try:
                request_json(f"{grafana}/dashboards/uid/{uid}", expect_status=200)
            except HttpError as err:
                raise HttpError(f"{uid}: {err}") from err

    def prometheus(query: str, timeout: float = 5.0) -> list:
        params = urllib.parse.urlencode({"query": query})
        return _query_result(
            f"http://localhost:{PROMETHEUS_PORT}/api/v1/query?{params}", "vector", timeout
        )

    def bff_metric() -> None:
        metric = 'http_server_request_duration_seconds_count{service_name="bff"}'
        _poll(
            lambda timeout: bool(prometheus(metric, timeout)),
            "Prometheus has no BFF HTTP request series after 30 s",
        )

    def postgres_metric() -> None:
        samples = prometheus("pg_up")
        if not samples or any(float(sample["value"][1]) != 1 for sample in samples):
            raise HttpError("Expected pg_up = 1")

    def loki_redaction() -> None:
        sid = next((cookie.value for cookie in jar if cookie.name == "sid"), None)
        if not sid:
            raise HttpError("No sid cookie from the BFF cart flow")
        params = urllib.parse.urlencode(
            {"query": '{service_name="bff"} |= "cart add"', "since": "15m", "limit": 1000}
        )
        url = f"http://localhost:{LOKI_PORT}/loki/api/v1/query_range?{params}"

        def find_cart_add(timeout: float) -> bool:
            streams = _query_result(url, "streams", timeout)
            lines = [entry[1] for stream in streams for entry in stream["values"]]
            if any(sid in line for line in lines) or _has_hashed_cart_add(lines, sid):
                _assert_redacted(lines, sid)
                return True
            return False

        _poll(find_cart_add, "Loki has no cart add log with this session's hash after 30 s")

    def web_proxy() -> None:
        request_json(f"http://localhost:{WEB_PORT}/grafana/api/health", expect_status=200)

    def web_grafana_status(
        method: str, path: str, headers: dict[str, str], body: bytes | None = None
    ) -> int:
        with closing(http.client.HTTPConnection("localhost", WEB_PORT, timeout=5.0)) as connection:
            connection.request(method, f"/grafana/api{path}", body=body, headers=headers)
            with connection.getresponse() as response:
                return response.status

    def web_query_with_cookie() -> None:
        body = {
            "queries": [{"refId": "A", "datasource": {"uid": "prometheus"}, "expr": "up"}],
            "from": "now-5m",
            "to": "now",
        }
        status = web_grafana_status(
            "POST",
            "/ds/query",
            {
                "Content-Type": "application/json",
                "Cookie": "grafana_session=bogus",
                "Origin": f"http://localhost:{WEB_PORT}",
            },
            json.dumps(body).encode("utf-8"),
        )
        if status != 200:
            raise HttpError(f"Expected HTTP 200, got {status}")

    def web_admin_denied() -> None:
        status = web_grafana_status(
            "GET", "/admin/settings", {"Authorization": _grafana_admin_authorization()}
        )
        if status not in (401, 403, 404):
            raise HttpError(f"Expected HTTP 401, 403, or 404, got {status}")

    observability_results = [
        _check("Grafana health", grafana_health),
        _check("Grafana dashboards", dashboards),
        _check("Grafana data source health", lambda: _grafana_datasource_health(grafana)),
        _check("Prometheus BFF HTTP request metric", bff_metric),
        _check("Prometheus pg_up", postgres_metric),
        _check("Loki cart add session redaction", loki_redaction),
    ]
    if port_in_use(WEB_PORT):
        observability_results.append(_check("Web Grafana proxy health", web_proxy))
        observability_results.append(
            _check("Web Grafana query ignores session cookie", web_query_with_cookie)
        )
        observability_results.append(_check("Web Grafana admin access denied", web_admin_denied))
    return observability_results


def _scene_file_mismatches(base_url: str, root: Path, fetch: Fetch) -> List[str]:
    """Compare every scene file under `root` with what `base_url` serves.

    Dotfiles (such as .DS_Store) are not part of the scene.
    """
    mismatches: List[str] = []
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        rel = path.relative_to(root).as_posix()
        if any(part.startswith(".") for part in rel.split("/")):
            continue
        status, headers, body = fetch(base_url + rel)
        if status != 200:
            mismatches.append(f"{rel} HTTP {status}")
            continue
        if body != path.read_bytes():
            mismatches.append(f"{rel} differs")
        cache_control = {k.lower(): v for k, v in headers.items()}.get("cache-control", "")
        if "no-cache" not in cache_control:
            mismatches.append(f"{rel} no Cache-Control: no-cache")
    return mismatches


def _expect_scene_files(base_url: str) -> Callable[[], None]:
    def go() -> None:
        mismatches = _scene_file_mismatches(base_url, SCENE_ROOT, request_bytes)
        if mismatches:
            more = f" (+{len(mismatches) - 3} more)" if len(mismatches) > 3 else ""
            raise HttpError(", ".join(mismatches[:3]) + more)

    return go


def _resolve_cart_item_id(cookie_jar: http.cookiejar.CookieJar) -> str:
    try:
        _, payload = request_json(
            f"{API_BASE}/cart",
            expect_status=200,
            cookie_jar=cookie_jar,
        )
        if isinstance(payload, dict):
            items = payload.get("items") or []
            if items and isinstance(items[0], dict):
                value = items[0].get("itemId")
                if isinstance(value, str) and value:
                    return value
    except HttpError:
        pass
    return "ci_001"


def _resolve_cart_id(cookie_jar: http.cookiejar.CookieJar) -> Optional[str]:
    try:
        _, payload = request_json(
            f"{API_BASE}/cart",
            expect_status=200,
            cookie_jar=cookie_jar,
        )
        if isinstance(payload, dict):
            value = payload.get("cartId")
            if isinstance(value, str) and value:
                return value
    except HttpError:
        pass
    return None


def run() -> int:
    header("Playground Smoke Test")
    print(dim(f"Target: {API_BASE}"))
    print()

    results: List[bool] = []
    # One shared cookie jar for the whole run — cart/session evolution
    # made the cart per-session, so every check in this sequence must
    # reuse the same session (the same simulated "one browser") for the
    # add → mutate-rejected → checkout flow to mean anything.
    jar = http.cookiejar.CookieJar()

    results.append(_check("GET  /health", _expect("GET", "/health", 200, cookie_jar=jar)))
    results.append(_check("GET  /products", _expect("GET", "/products", 200, cookie_jar=jar)))
    results.append(
        _check(
            "GET  /products/prod_espresso",
            _expect("GET", "/products/prod_espresso", 200, cookie_jar=jar),
        )
    )
    results.append(
        _check(
            "POST /cart/items",
            _expect(
                "POST",
                "/cart/items",
                201,
                body={"productId": "prod_espresso", "quantity": 1},
                cookie_jar=jar,
            ),
        )
    )
    results.append(
        _check(
            "POST /cart/items (2nd, rejected — cart occupied)",
            _expect(
                "POST",
                "/cart/items",
                409,
                body={"productId": "prod_espresso", "quantity": 1},
                cookie_jar=jar,
            ),
        )
    )
    results.append(_check("GET  /cart", _expect("GET", "/cart", 200, cookie_jar=jar)))

    item_id = _resolve_cart_item_id(jar)
    results.append(
        _check(
            "PATCH /cart/items/:id (rejected — quantity change not allowed)",
            _expect("PATCH", f"/cart/items/{item_id}", 409, body={"quantity": 3}, cookie_jar=jar),
        )
    )
    results.append(
        _check(
            "DELETE /cart/items/:id (rejected — removal not allowed once selected)",
            _expect("DELETE", f"/cart/items/{item_id}", 409, cookie_jar=jar),
        )
    )
    results.append(
        _check(
            "POST /orders (rejected — customerName not accepted)",
            _expect(
                "POST", "/orders", 400, body={"customerName": "Smoke Customer"}, cookie_jar=jar
            ),
        )
    )
    cart_id = _resolve_cart_id(jar)
    placed: dict = {}

    def checkout() -> None:
        _, payload = request_json(
            f"{API_BASE}/orders",
            method="POST",
            body={"cartId": cart_id},
            expect_status=201,
            cookie_jar=jar,
        )
        if not isinstance(payload, dict) or "status" in payload:
            raise HttpError("checkout receipt must be an object without status")
        placed["orderId"] = payload.get("orderId")

    results.append(_check("POST /orders", checkout))
    results.append(
        _check("GET  /orders/ord_demo", _expect("GET", "/orders/ord_demo", 200, cookie_jar=jar))
    )

    def order_status() -> None:
        _, payload = request_json(
            f"{API_BASE}/orders/ord_demo/status", expect_status=200, cookie_jar=jar
        )
        if not isinstance(payload, dict):
            raise HttpError("Expected an object payload")
        for key in ("orderId", "temperature", "placedAt", "coolsAt", "checkedAt"):
            if key not in payload:
                raise HttpError(f"order status missing key: {key}")
        if "status" in payload:
            raise HttpError("order status payload must not carry status")
        if payload["temperature"] not in ("hot", "cold"):
            raise HttpError(f"unexpected temperature: {payload['temperature']!r}")

    results.append(_check("GET  /orders/ord_demo/status (typed temperature)", order_status))

    def my_orders() -> None:
        _, payload = request_json(
            f"{API_BASE}/orders?owner=session", expect_status=200, cookie_jar=jar
        )
        items = payload.get("items") if isinstance(payload, dict) else None
        if not isinstance(items, list):
            raise HttpError("Expected items array")
        ids = [o.get("orderId") for o in items if isinstance(o, dict)]
        if placed.get("orderId") not in ids:
            raise HttpError(
                f"placed order {placed.get('orderId')!r} missing from /orders?owner=session"
            )
        if "ord_demo" in ids:
            raise HttpError("seed order ord_demo must not belong to a session")
        if any(isinstance(o, dict) and "sessionId" in o for o in items):
            raise HttpError("/orders?owner=session must not expose sessionId")

    results.append(_check("GET  /orders?owner=session (session-owned)", my_orders))
    results.append(
        _check(
            "GET  /orders?owner=bogus (rejected)",
            _expect("GET", "/orders?owner=bogus", 400, cookie_jar=jar),
        )
    )

    def orders_pages() -> None:
        def page(query: str) -> dict:
            _, payload = request_json(
                f"{API_BASE}/orders{query}", expect_status=200, cookie_jar=jar
            )
            if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
                raise HttpError(f"Expected items array from /orders{query}")
            return payload

        first = page("?limit=1")
        cursor = first.get("nextCursor")
        if len(first["items"]) != 1 or not isinstance(cursor, str) or not cursor:
            raise HttpError("page 1 must hold one order and a nextCursor")
        second = page(f"?limit=1&cursor={urllib.parse.quote(cursor, safe='')}")
        if len(second["items"]) != 1:
            raise HttpError("page 2 must hold one order")
        a, b = first["items"][0], second["items"][0]
        if a.get("orderId") == b.get("orderId"):
            raise HttpError("page 2 repeated page 1's order")
        if str(b.get("placedAt")) > str(a.get("placedAt")):
            raise HttpError("page 2 must not be newer than page 1")
        if len(page("")["items"]) > 25:
            raise HttpError("the default page must hold at most 25 orders")
        _expect("GET", "/orders?cursor=not-a-cursor", 400, cookie_jar=jar)()

    results.append(_check("GET  /orders?limit=1 (two pages)", orders_pages))
    # Retired route stays retired: no alias, plain 404.
    results.append(
        _check(
            "GET  /catalog/products (retired → 404)",
            _expect("GET", "/catalog/products", 404, cookie_jar=jar),
        )
    )

    # Login feature: a fresh user (own cookie jar) registers, orders for
    # themselves, and sees that order as the hot latest in /me/orders.
    acct_jar = http.cookiejar.CookieJar()
    suffix = secrets.token_hex(4)
    acct = {"username": f"smoke_{suffix}", "email": f"smoke_{suffix}@example.test"}
    acct_placed: dict = {}

    def register() -> None:
        _, payload = request_json(
            f"{API_BASE}/auth/register",
            method="POST",
            body={**acct, "password": "smoke-password"},
            expect_status=201,
            cookie_jar=acct_jar,
        )
        if payload != acct:
            raise HttpError(f"unexpected register payload: {payload!r}")

    results.append(_check("POST /auth/register", register))

    def me() -> None:
        _, payload = request_json(f"{API_BASE}/me", expect_status=200, cookie_jar=acct_jar)
        if not isinstance(payload, dict) or payload.get("user") != acct:
            raise HttpError(f"/me did not return the new user: {payload!r}")

    results.append(_check("GET  /me", me))

    def checkout_self() -> None:
        request_json(
            f"{API_BASE}/cart/items",
            method="POST",
            body={"productId": "prod_espresso", "quantity": 1},
            expect_status=201,
            cookie_jar=acct_jar,
        )
        _, payload = request_json(
            f"{API_BASE}/orders",
            method="POST",
            body={"cartId": _resolve_cart_id(acct_jar), "orderFor": {"type": "self"}},
            expect_status=201,
            cookie_jar=acct_jar,
        )
        acct_placed["orderId"] = payload.get("orderId") if isinstance(payload, dict) else None

    results.append(_check("POST /orders (orderFor self)", checkout_self))

    def account_orders() -> None:
        _, payload = request_json(f"{API_BASE}/me/orders", expect_status=200, cookie_jar=acct_jar)
        latest = payload.get("latest") if isinstance(payload, dict) else None
        if not isinstance(latest, dict) or latest.get("orderId") != acct_placed.get("orderId"):
            raise HttpError(f"latest is not the order just placed: {latest!r}")
        if latest.get("temperature") != "hot":
            raise HttpError(f"latest order should be hot, got {latest.get('temperature')!r}")
        if latest.get("owner") != {"username": acct["username"]}:
            raise HttpError(f"unexpected owner: {latest.get('owner')!r}")

    results.append(_check("GET  /me/orders (latest hot)", account_orders))

    def hot_status() -> None:
        _, payload = request_json(
            f"{API_BASE}/me/hot-status", expect_status=200, cookie_jar=acct_jar
        )
        if not isinstance(payload, dict):
            raise HttpError(f"unexpected hot-status payload: {payload!r}")
        if not isinstance(payload.get("hotCount"), int) or payload["hotCount"] < 1:
            raise HttpError(f"hotCount should be >= 1, got {payload.get('hotCount')!r}")
        next_cools = payload.get("nextCoolsAt")
        server_time = payload.get("serverTime")
        if not isinstance(next_cools, str) or not isinstance(server_time, str):
            raise HttpError(f"nextCoolsAt/serverTime must be strings: {payload!r}")
        # ISO-8601 strings in the same UTC format compare chronologically.
        if not next_cools > server_time:
            raise HttpError(f"nextCoolsAt {next_cools!r} is not after serverTime {server_time!r}")

    results.append(_check("GET  /me/hot-status (hot count)", hot_status))

    def viz_data() -> None:
        _, payload = request_json(f"{API_BASE}/visualization", expect_status=200, cookie_jar=jar)
        if not isinstance(payload, dict):
            raise HttpError("Expected a JSON object")
        if "items" in payload:
            raise HttpError("Unexpected legacy items[] in the visualization snapshot")
        scene = payload.get("scene")
        products = scene.get("products") if isinstance(scene, dict) else None
        if not isinstance(products, list) or not products:
            raise HttpError("Expected non-empty scene.products")

    results.append(_check("GET  /visualization", viz_data))

    def viz_scene() -> None:
        _, payload = request_json(f"{API_BASE}/visualization", expect_status=200, cookie_jar=jar)
        if not isinstance(payload, dict):
            raise HttpError("Expected an object payload")
        scene = payload.get("scene")
        if not isinstance(scene, dict):
            raise HttpError("Expected scene to be an object (EOC-2)")
        for key in ("products", "recentOrders", "orderAggregates", "latestActivityAt"):
            if key not in scene:
                raise HttpError(f"scene missing key: {key}")
        if not isinstance(scene["products"], list):
            raise HttpError("scene.products must be a list")
        if not isinstance(scene["recentOrders"], list):
            raise HttpError("scene.recentOrders must be a list")
        aggregates = scene["orderAggregates"]
        if (
            not isinstance(aggregates, dict)
            or "totalCount" not in aggregates
            or "temperatureCounts" not in aggregates
        ):
            raise HttpError("scene.orderAggregates malformed")
        # cart key is allowed to be null when itemCount=0
        if "cart" not in scene:
            raise HttpError("scene missing key: cart")

    results.append(_check("GET  /visualization (scene shape)", viz_scene))

    def sse() -> None:
        ok = read_sse_data_frame(f"{API_BASE}/visualization/events", max_seconds=3.0)
        if not ok:
            raise HttpError("No SSE data frame received")

    results.append(_check("GET  /visualization/events (SSE)", sse))

    results.extend(_observability_checks(jar))

    # Visualizer checks: only for the surfaces that are running. The /viz
    # check needs both ports, so `./dev up web` without the visualizer stays
    # green.
    scene_results: List[bool] = []
    viz_results: List[bool] = []
    viz_up = port_in_use(VIZ_PORT)
    if viz_up:
        scene_results.append(
            _check(
                f"GET  :{VIZ_PORT} scene files match the working tree",
                _expect_scene_files(f"http://localhost:{VIZ_PORT}/"),
            )
        )

        def sse_through_nginx() -> None:
            url = f"http://localhost:{VIZ_PORT}/api/bff/visualization/events"
            if not read_sse_data_frame(url, max_seconds=3.0):
                raise HttpError("No SSE data frame received (is nginx buffering the stream?)")

        viz_results.append(
            _check(
                f"GET  :{VIZ_PORT}/api/bff/visualization/events (SSE through nginx)",
                sse_through_nginx,
            )
        )
    else:
        info(dim(f"Skipped :{VIZ_PORT} scene files and stream (visualizer not running)"))
    if viz_up and port_in_use(WEB_PORT):
        scene_results.append(
            _check(
                "GET  /viz scene files match the working tree",
                _expect_scene_files(f"http://localhost:{WEB_PORT}/viz/"),
            )
        )
    else:
        info(dim("Skipped /viz scene files (web app or visualizer not running)"))
    results.extend(scene_results + viz_results)

    print()
    passed = sum(1 for ok in results if ok)
    total = len(results)
    if passed == total:
        print(green(f"All {total} smoke checks passed."))
        print()
        return 0
    print(red(f"{passed}/{total} smoke checks passed."))
    print()
    print(dim("Start the stack with ./dev up and inspect services with ./dev status"))
    if not all(scene_results):
        print(
            dim(
                "Stale scene files: docker compose -f infra/docker/compose.yaml "
                "--profile viz build visualizer-3d, then ./dev up viz"
            )
        )
    print()
    return 1
