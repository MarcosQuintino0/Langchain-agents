from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.scenario_helpers import discovery_report, planning_result

pytestmark = pytest.mark.contract


def test_scripted_manifest_and_tags_are_consumed_by_the_original_qa_api_skill(
    tmp_path: Path,
) -> None:
    node = shutil.which("node")
    skill = Path(__file__).resolve().parents[4] / "skills" / "qa-api"
    validator = skill / "scripts" / "validar-suite-gerada.mjs"
    coverage = skill / "scripts" / "qa-cobertura.mjs"
    if node is None or not validator.is_file() or not coverage.is_file():
        pytest.skip("original qa-api skill or Node.js is unavailable")

    cypress = tmp_path / "consumer"
    resource = cypress / "cypress/e2e/apis/users"
    manifest_path = resource / "_support/cobertura.json"
    schema_path = cypress / "cypress/fixtures/schemas/users/input.schema.json"
    manifest_path.parent.mkdir(parents=True)
    schema_path.parent.mkdir(parents=True)
    plan = planning_result(discovery_report("a" * 64))
    manifest_path.write_text(
        json.dumps(
            plan.manifests["users"].model_dump(mode="json", exclude_none=True),
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    schema_path.write_text(
        json.dumps(
            {
                "type": "object",
                "required": ["name"],
                "properties": {"name": {"type": "string", "minLength": 1, "maxLength": 120}},
            }
        ),
        encoding="utf-8",
    )
    spec_lines = ['describe("users", () => {']
    for number in range(1, 13):
        category = f"CAT-{number:02d}"
        field = "  @campo name" if number in {2, 3, 4} else ""
        spec_lines.extend(
            (
                f"  // @endpoint POST /users  @cat {category}{field}  @alvo fixture-{number}",
                f'  it("covers {category}", () => {{ expect(true).to.equal(true); }});',
            )
        )
    spec_lines.append("});")
    (resource / "users.cy.js").write_text("\n".join(spec_lines) + "\n", encoding="utf-8")

    manifest_result = subprocess.run(
        [
            node,
            str(validator),
            "cypress/e2e/apis/users",
            "--so-manifesto",
            "--exigir-campos",
            "--manifesto-estrito",
            "--json",
        ],
        cwd=cypress,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
        shell=False,
    )
    assert manifest_result.returncode == 0, manifest_result.stdout + manifest_result.stderr

    coverage_result = subprocess.run(
        [node, str(coverage), "cypress/e2e/apis", "--json"],
        cwd=cypress,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
        shell=False,
    )
    summary = json.loads(coverage_result.stdout)
    assert coverage_result.returncode == 0
    assert summary["endpoints"] == 1
    assert summary["declaradas"] == summary["esperadas"] == 12
    assert summary["lacunas"] == summary["falhas"] == 0
