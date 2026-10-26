"""Stage 5 boundaries: no bureau score without a feed, no benchmark without provenance."""


def bureau_status() -> dict:
    return {
        "status": "not_available",
        "score": None,
        "provenance": None,
        "reason": "No authorized bureau feed is enabled.",
    }


def benchmark_view(sector: str, sourced: bool) -> dict:
    if not sourced:
        return {
            "rendered": False,
            "sector": sector,
            "reason": "Benchmark was not rendered because it has no provenance.",
        }
    return {
        "rendered": True,
        "source": "Sample MSME benchmark file",
        "period": "FY2024",
        "sector": sector,
        "sample_size": 120,
        "method": "median of filed working-capital statements",
        "metrics": {"current_ratio": "1.40"},
    }
