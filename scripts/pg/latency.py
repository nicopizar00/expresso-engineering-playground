"""Read and format latency from current and legacy performance reports."""

from typing import Any, Mapping, Optional, Tuple


def latency_of(summary: Mapping[str, Any]) -> Optional[Tuple[int, Optional[float]]]:
    if "latencyPercentile" in summary and "latencyMs" in summary:
        return summary["latencyPercentile"], summary["latencyMs"]
    if "p90Ms" in summary:
        return 90, summary["p90Ms"]
    return None


def format_latency(summary: Mapping[str, Any]) -> str:
    latency = latency_of(summary)
    if latency is None:
        return "n/a"
    percentile, milliseconds = latency
    duration = "n/a" if milliseconds is None else f"{milliseconds:.0f} ms"
    return f"p{percentile} {duration}"
