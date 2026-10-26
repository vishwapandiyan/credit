"""Load the labeled sample packs through the same ingest path as an upload."""

from pathlib import Path

from msme.agent_document import ingest_path

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SCENARIOS = ("mismatch", "missing_month", "low_confidence")


def load_sample(case: dict, scenario: str, actor: str, upload_dir: Path) -> dict:
    if scenario not in SCENARIOS:
        raise ValueError(f"Unknown sample {scenario}")
    case["documents"] = []
    case["fields"] = []
    case["financial"] = None
    case["reconciliation"] = None
    case["cashflow"] = None
    case["policy_result"] = None
    case["conflicts"] = []
    folder = FIXTURES / scenario
    for path in sorted(folder.iterdir()):
        if path.is_file():
            ingest_path(case, path, path.name, actor, upload_dir)
    return case
