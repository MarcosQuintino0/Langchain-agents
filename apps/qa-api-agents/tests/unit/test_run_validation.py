from __future__ import annotations

from pathlib import Path

from qa_agents.artifacts import ArtifactStore
from qa_agents.run_validation import validate_run
from qa_agents.schemas.base import ArtifactRef
from qa_agents.tools.security import secure_tree_hash


def test_validate_run_accepts_consistent_offline_evidence(tmp_path: Path) -> None:
    run_id = "valid-offline-run"
    run_dir = tmp_path / run_id
    backend = tmp_path / "backend"
    run_dir.mkdir()
    backend.mkdir()
    (backend / "service.py").write_text("# stable public fixture\n", encoding="utf-8")
    (run_dir / "checkpoints.sqlite").touch()
    reference = ArtifactStore(run_dir).write_json("graph", "run-summary.json", {"ok": True})

    report = validate_run(
        run_id,
        {
            "run_dir": str(run_dir),
            "backend_path": str(backend),
            "checkpoint_values": {
                "backend_hash": secure_tree_hash(backend),
                "probe_ref": reference.model_dump_json(),
            },
        },
    )

    assert report == {"run_id": run_id, "valid": True, "failures": []}


def test_validate_run_reports_every_material_integrity_failure(tmp_path: Path) -> None:
    run_id = "invalid-offline-run"
    run_dir = tmp_path / run_id
    backend = tmp_path / "backend"
    run_dir.mkdir()
    backend.mkdir()
    (backend / "service.py").write_text("# changed fixture\n", encoding="utf-8")
    (run_dir / "invalid.json").write_text("{not-json}\n", encoding="utf-8")
    (run_dir / "events.ndjson").write_text("{not-an-event}\n", encoding="utf-8")
    (run_dir / "notes.txt").write_text("api_key=DO_NOT_LEAK\n", encoding="utf-8")
    (run_dir / "vault-evidence").mkdir()
    missing = ArtifactRef(
        path="artifacts/graph/missing.json",
        sha256="0" * 64,
        creator="graph",
    )

    report = validate_run(
        run_id,
        {
            "run_dir": str(run_dir),
            "backend_path": str(backend),
            "checkpoint_values": {
                "backend_hash": "0" * 64,
                "missing_ref": missing.model_dump_json(),
            },
        },
    )

    codes = {failure["code"] for failure in report["failures"]}
    assert report["valid"] is False
    assert {
        "checkpoint_missing",
        "invalid_json",
        "artifact_invalid",
        "backend_drift",
        "trajectory_invalid",
        "secret_scan",
        "vault_path",
    }.issubset(codes)
