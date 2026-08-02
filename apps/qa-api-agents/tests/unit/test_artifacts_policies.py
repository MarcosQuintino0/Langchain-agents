from __future__ import annotations

import json
import stat
from pathlib import Path

import pytest
from pydantic import ValidationError

from qa_agents.artifacts import (
    ArtifactStore,
    RunRegistry,
    SkillSnapshotManager,
    atomic_write,
    canonical_json,
    serialize_ref,
    sha256_bytes,
    sha256_file,
    sha256_tree,
)
from qa_agents.exceptions import (
    ArtifactError,
    PolicyError,
    RunNotFoundError,
    SecurityViolation,
)
from qa_agents.policies import PolicyLoader
from qa_agents.schemas.base import ArtifactRef


def _create_skill_root(root: Path, *, marker: str = "fixture") -> Path:
    for skill in SkillSnapshotManager.REQUIRED:
        skill_root = root / skill
        references = skill_root / "references"
        references.mkdir(parents=True)
        (skill_root / "SKILL.md").write_text(f"# {skill}\n\n{marker}\n", encoding="utf-8")
        (references / "policy.md").write_text(f"policy:{skill}:{marker}\n", encoding="utf-8")
    return root


def _make_symlink(link: Path, target: Path) -> None:
    try:
        link.symlink_to(target, target_is_directory=target.is_dir())
    except OSError as error:
        pytest.skip(f"symlinks are not available for this test user: {error}")


def test_hash_helpers_are_exact_and_canonical_json_is_deterministic(tmp_path: Path) -> None:
    payload = "ação".encode()
    target = tmp_path / "payload.bin"
    target.write_bytes(payload)

    assert sha256_bytes(payload) == sha256_file(target)
    assert canonical_json({"z": 1, "a": "ação"}) == ('{\n  "a": "ação",\n  "z": 1\n}\n'.encode())


def test_tree_hash_is_stable_and_excludes_runtime_directories(tmp_path: Path) -> None:
    first = tmp_path / "first"
    second = tmp_path / "second"
    for root in (first, second):
        (root / "nested").mkdir(parents=True)
        (root / "nested" / "b.txt").write_text("B", encoding="utf-8")
        (root / "a.txt").write_text("A", encoding="utf-8")
    (first / "node_modules").mkdir()
    (first / "node_modules" / "ignored.js").write_text("changes", encoding="utf-8")
    (second / ".git").mkdir()
    (second / ".git" / "ignored").write_text("different", encoding="utf-8")

    assert sha256_tree(first) == sha256_tree(second)

    (second / "nested" / "b.txt").write_text("changed", encoding="utf-8")
    assert sha256_tree(first) != sha256_tree(second)


def test_tree_hash_honors_custom_excludes(tmp_path: Path) -> None:
    root = tmp_path / "tree"
    (root / "generated").mkdir(parents=True)
    (root / "kept.txt").write_text("stable", encoding="utf-8")
    (root / "generated" / "value.txt").write_text("first", encoding="utf-8")
    before = sha256_tree(root, excludes={"generated"})
    (root / "generated" / "value.txt").write_text("second", encoding="utf-8")

    assert sha256_tree(root, excludes={"generated"}) == before


def test_atomic_write_replaces_content_without_leaving_temporary_files(tmp_path: Path) -> None:
    target = tmp_path / "nested" / "artifact.json"
    atomic_write(target, b"first")
    atomic_write(target, b"second")

    assert target.read_bytes() == b"second"
    assert list(target.parent.glob(f".{target.name}.*")) == []


def test_artifact_store_writes_canonical_content_and_verifiable_reference(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "run")

    reference = store.write_json("discovery", "discovery.json", {"z": 1, "a": 2})

    assert reference.creator == "discovery"
    assert reference.path == "artifacts/discovery/discovery.json"
    assert store.read_json(reference) == {"a": 2, "z": 1}
    assert store.resolve_ref(serialize_ref(reference)).read_bytes() == canonical_json({"z": 1, "a": 2})
    assert reference.sha256 == sha256_file(store.resolve_ref(reference))


@pytest.mark.parametrize(
    ("owner", "name"),
    [
        ("planner", "discovery.json"),
        ("discovery", "coverage-plan.json"),
        ("unknown", "final-report.json"),
        ("graph", "arbitrary.json"),
    ],
)
def test_artifact_store_enforces_declared_single_writer_ownership(
    owner: str, name: str, tmp_path: Path
) -> None:
    store = ArtifactStore(tmp_path / "run")

    with pytest.raises(ArtifactError, match="cannot write artifact"):
        store.write_json(owner, name, {})


@pytest.mark.parametrize("work_unit_id", ["../escape", "a/b", "a\\b", "C:drive", "", ".", ".."])
def test_builder_result_rejects_unsafe_artifact_segments(work_unit_id: str, tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "run")

    with pytest.raises(SecurityViolation, match="Unsafe artifact segment"):
        store.write_builder_result(work_unit_id, {"success": True})


def test_builder_results_are_isolated_by_safe_work_unit_id(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "run")

    first = store.write_builder_result("resource-a", {"resource": "a"})
    second = store.write_builder_result("resource-b", {"resource": "b"})

    assert first.path == "artifacts/resource_builders/resource-a.json"
    assert second.path == "artifacts/resource_builders/resource-b.json"
    assert store.read_json(first) == {"resource": "a"}
    assert store.read_json(second) == {"resource": "b"}


def test_artifact_store_detects_content_tampering(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "run")
    reference = store.write_json("auditor", "audit-report.json", {"approved": True})
    target = store.run_dir / reference.path
    target.write_text('{"approved": false}\n', encoding="utf-8")

    with pytest.raises(ArtifactError, match="Artifact hash changed"):
        store.resolve_ref(reference)


def test_artifact_reference_cannot_traverse_out_of_its_run(tmp_path: Path) -> None:
    run_dir = tmp_path / "run"
    store = ArtifactStore(run_dir)
    outside = tmp_path / "outside.json"
    outside.write_text("{}", encoding="utf-8")
    forged = ArtifactRef(
        path="../outside.json",
        sha256=sha256_file(outside),
        creator="attacker",
    )

    with pytest.raises(SecurityViolation, match="escapes its run directory"):
        store.resolve_ref(forged)


def test_artifact_reference_cannot_follow_a_symlink_out_of_its_run(tmp_path: Path) -> None:
    run_dir = tmp_path / "run"
    store = ArtifactStore(run_dir)
    outside = tmp_path / "outside.json"
    outside.write_text("{}", encoding="utf-8")
    link = store.artifacts_dir / "outside-link.json"
    _make_symlink(link, outside)
    forged = ArtifactRef(
        path=link.relative_to(run_dir).as_posix(),
        sha256=sha256_file(outside),
        creator="attacker",
    )

    with pytest.raises(SecurityViolation, match="escapes its run directory"):
        store.resolve_ref(forged)


def test_invalid_json_artifact_raises_domain_error(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "run")
    reference = store.write_text("graph", "usage.csv", "not-json")

    with pytest.raises(ArtifactError, match="Invalid JSON artifact"):
        store.read_json(reference)


def test_append_event_produces_one_valid_ndjson_record_per_event(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path / "run")
    store.append_event({"kind": "started", "run_id": "run-1"})
    store.append_event({"kind": "finished", "run_id": "run-1"})

    records = [json.loads(line) for line in (store.run_dir / "events.ndjson").read_text().splitlines()]
    assert [record["kind"] for record in records] == ["started", "finished"]
    assert all(record["run_id"] == "run-1" for record in records)
    assert all(record["timestamp"].endswith("+00:00") for record in records)


def test_snapshot_locate_prefers_explicit_then_workspace_then_fallback(tmp_path: Path) -> None:
    explicit = _create_skill_root(tmp_path / "explicit", marker="explicit")
    workspace = tmp_path / "workspace"
    workspace_skills = _create_skill_root(workspace / ".agents" / "skills", marker="workspace")
    fallback = _create_skill_root(tmp_path / "fallback", marker="fallback")
    manager = SkillSnapshotManager(fallback)

    assert manager.locate(workspace, explicit) == explicit.resolve()
    assert manager.locate(workspace) == workspace_skills.resolve()
    assert manager.locate(tmp_path / "empty-workspace") == fallback.resolve()


def test_snapshot_locate_requires_both_sibling_skills(tmp_path: Path) -> None:
    incomplete = tmp_path / "incomplete"
    (incomplete / "qa-api").mkdir(parents=True)
    (incomplete / "qa-api" / "SKILL.md").write_text("# qa-api", encoding="utf-8")

    with pytest.raises(PolicyError, match="Could not locate sibling"):
        SkillSnapshotManager(incomplete).locate(tmp_path / "workspace")


def test_snapshot_manifest_hashes_every_copied_file_and_is_stable(tmp_path: Path) -> None:
    source = _create_skill_root(tmp_path / "skills")
    run_dir = tmp_path / "run"
    manager = SkillSnapshotManager(source)

    snapshot, snapshot_hash = manager.create(tmp_path / "workspace", run_dir)
    manifest = json.loads((snapshot / "snapshot-manifest.json").read_text(encoding="utf-8"))

    assert manifest["schema_version"] == 1
    assert manifest["skill_hash"] == snapshot_hash
    assert snapshot_hash == sha256_tree(snapshot, excludes={"snapshot-manifest.json"})
    assert {entry["path"] for entry in manifest["files"]} == {
        "skills/qa-api/SKILL.md",
        "skills/qa-api/references/policy.md",
        "skills/graphify/SKILL.md",
        "skills/graphify/references/policy.md",
    }
    for entry in manifest["files"]:
        assert entry["sha256"] == sha256_file(snapshot / entry["path"])

    repeated_snapshot, repeated_hash = manager.create(tmp_path / "workspace", run_dir)
    assert repeated_snapshot == snapshot
    assert repeated_hash == snapshot_hash


def test_snapshot_is_detached_from_later_source_changes(tmp_path: Path) -> None:
    source = _create_skill_root(tmp_path / "skills", marker="before")
    manager = SkillSnapshotManager(source)
    snapshot, snapshot_hash = manager.create(tmp_path / "workspace", tmp_path / "run")
    copied = snapshot / "skills" / "qa-api" / "SKILL.md"

    (source / "qa-api" / "SKILL.md").write_text("# changed source\n", encoding="utf-8")

    assert "before" in copied.read_text(encoding="utf-8")
    assert sha256_tree(snapshot, excludes={"snapshot-manifest.json"}) == snapshot_hash
    assert not copied.stat().st_mode & stat.S_IWRITE


def test_existing_snapshot_rejects_content_tampering(tmp_path: Path) -> None:
    source = _create_skill_root(tmp_path / "skills")
    manager = SkillSnapshotManager(source)
    snapshot, _ = manager.create(tmp_path / "workspace", tmp_path / "run")
    copied = snapshot / "skills" / "qa-api" / "SKILL.md"
    copied.chmod(stat.S_IREAD | stat.S_IWRITE)
    copied.write_text("tampered\n", encoding="utf-8")

    with pytest.raises(PolicyError, match=r"snapshot.*hash|hash.*snapshot"):
        manager.create(tmp_path / "workspace", tmp_path / "run")


def test_existing_snapshot_without_manifest_is_rejected(tmp_path: Path) -> None:
    source = _create_skill_root(tmp_path / "skills")
    run_dir = tmp_path / "run"
    (run_dir / "skill-snapshot").mkdir(parents=True)

    with pytest.raises(PolicyError, match="lacks its manifest"):
        SkillSnapshotManager(source).create(tmp_path / "workspace", run_dir)


def test_snapshot_rejects_symlinks_in_source(tmp_path: Path) -> None:
    source = _create_skill_root(tmp_path / "skills")
    outside = tmp_path / "outside.md"
    outside.write_text("outside", encoding="utf-8")
    _make_symlink(source / "qa-api" / "references" / "linked.md", outside)

    with pytest.raises(PolicyError, match="rejects symlink"):
        SkillSnapshotManager(source).create(tmp_path / "workspace", tmp_path / "run")


def test_policy_loader_exposes_only_common_and_requested_role_documents(tmp_path: Path) -> None:
    snapshot = tmp_path / "snapshot"
    common = snapshot / "common.md"
    builder = snapshot / "builder.md"
    auditor = snapshot / "auditor.md"
    snapshot.mkdir()
    common.write_text("COMMON", encoding="utf-8")
    builder.write_text("BUILDER ONLY", encoding="utf-8")
    auditor.write_text("AUDITOR SECRET", encoding="utf-8")
    policy_map = {
        "common": ["common.md"],
        "builder": ["builder.md"],
        "auditor": ["auditor.md"],
    }
    run_dir = tmp_path / "run"
    loader = PolicyLoader(snapshot, policy_map, run_dir)

    bundle = loader.load("builder", "a" * 64)

    assert bundle.role == "builder"
    assert bundle.snapshot_hash == "a" * 64
    assert [document.relative_path for document in bundle.documents] == ["common.md", "builder.md"]
    assert "COMMON" in bundle.render()
    assert "BUILDER ONLY" in bundle.render()
    assert "AUDITOR SECRET" not in bundle.render()
    assert [document.sha256 for document in bundle.documents] == [
        sha256_file(common),
        sha256_file(builder),
    ]

    receipt = json.loads((run_dir / "policy-receipts.ndjson").read_text(encoding="utf-8"))
    assert receipt["role"] == "builder"
    assert receipt["snapshot_hash"] == "a" * 64
    assert receipt["documents"] == [
        {"path": "common.md", "sha256": sha256_file(common)},
        {"path": "builder.md", "sha256": sha256_file(builder)},
    ]
    assert "content" not in receipt


def test_policy_bundle_and_documents_are_immutable(tmp_path: Path) -> None:
    snapshot = tmp_path / "snapshot"
    snapshot.mkdir()
    (snapshot / "common.md").write_text("COMMON", encoding="utf-8")
    loader = PolicyLoader(snapshot, {"common": [], "builder": ["common.md"]}, tmp_path / "run")
    bundle = loader.load("builder", "b" * 64)

    with pytest.raises(ValidationError, match="frozen"):
        bundle.role = "auditor"
    with pytest.raises(ValidationError, match="frozen"):
        bundle.documents[0].content = "changed"


def test_policy_loader_rejects_unknown_role(tmp_path: Path) -> None:
    snapshot = tmp_path / "snapshot"
    snapshot.mkdir()
    loader = PolicyLoader(snapshot, {"common": []}, tmp_path / "run")

    with pytest.raises(PolicyError, match="Unknown policy role"):
        loader.load("invented", "c" * 64)


def test_policy_loader_normalizes_missing_file_to_policy_error(tmp_path: Path) -> None:
    snapshot = tmp_path / "snapshot"
    snapshot.mkdir()
    loader = PolicyLoader(snapshot, {"common": [], "builder": ["missing.md"]}, tmp_path / "run")

    with pytest.raises(PolicyError, match="Policy file is missing"):
        loader.load("builder", "d" * 64)


def test_policy_loader_rejects_parent_traversal(tmp_path: Path) -> None:
    snapshot = tmp_path / "snapshot"
    snapshot.mkdir()
    outside = tmp_path / "outside.md"
    outside.write_text("OUTSIDE", encoding="utf-8")
    loader = PolicyLoader(snapshot, {"common": [], "builder": ["../outside.md"]}, tmp_path / "run")

    with pytest.raises(SecurityViolation, match="escapes the skill snapshot"):
        loader.load("builder", "e" * 64)


def test_policy_loader_rejects_symlink_traversal(tmp_path: Path) -> None:
    snapshot = tmp_path / "snapshot"
    snapshot.mkdir()
    outside = tmp_path / "outside.md"
    outside.write_text("OUTSIDE", encoding="utf-8")
    _make_symlink(snapshot / "linked.md", outside)
    loader = PolicyLoader(snapshot, {"common": [], "builder": ["linked.md"]}, tmp_path / "run")

    with pytest.raises(SecurityViolation, match="escapes the skill snapshot"):
        loader.load("builder", "f" * 64)


def test_run_registry_registers_updates_and_lists_isolated_copies(tmp_path: Path) -> None:
    registry = RunRegistry(tmp_path)
    registry.register("run-1", {"status": "running", "checkpoint": "one.sqlite"})
    registry.update("run-1", status="approved")

    value = registry.get("run-1")
    assert value["status"] == "approved"
    assert value["checkpoint"] == "one.sqlite"
    assert value["updated_at"].endswith("+00:00")
    listed = registry.list()
    listed["run-1"]["status"] = "caller-mutated"
    assert registry.get("run-1")["status"] == "approved"


def test_run_registry_reports_unknown_and_malformed_runs(tmp_path: Path) -> None:
    registry = RunRegistry(tmp_path)
    with pytest.raises(RunNotFoundError, match="Run not found"):
        registry.get("missing")

    registry.path.parent.mkdir(parents=True)
    registry.path.write_text("[]", encoding="utf-8")
    with pytest.raises(ArtifactError, match="root must be an object"):
        registry.list()

    registry.path.write_text("not-json", encoding="utf-8")
    with pytest.raises(ArtifactError, match="registry is invalid"):
        registry.list()
