from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import pytest
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AIMessage
from langchain_core.tools import StructuredTool
from langchain_openrouter import ChatOpenRouter
from pydantic import BaseModel, ConfigDict, SecretStr, ValidationError

from qa_agents.artifacts import ArtifactStore
from qa_agents.exceptions import ProviderCapabilityError, StructuredOutputError
from qa_agents.models import (
    AgentInvoker,
    CapabilityProbe,
    ModelFactory,
    OpenRouterConfig,
    OpenRouterMode,
    ReasoningEffort,
    ScriptedChatModel,
    ScriptedResponse,
    StructuredAgentRunner,
    aggregate_usage,
    build_openrouter_model,
    usage_from_message,
)
from qa_agents.models.probe import ProbeOutput, ProbeStatus
from qa_agents.observability import (
    LangSmithAdapter,
    LocalTraceCallbackHandler,
    LocalTraceWriter,
    ModelPricing,
    calculate_cost,
    sanitize_data,
)


class SmallOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool
    value: str


class MarkerCallback(BaseCallbackHandler):
    """Identity-only callback used to verify role routing."""


def test_openrouter_balanced_and_benchmark_routing() -> None:
    balanced = OpenRouterConfig(api_key=SecretStr("dummy"), reasoning_effort=ReasoningEffort.XHIGH)
    assert balanced.provider_routing() == {
        "allow_fallbacks": True,
        "require_parameters": True,
        "data_collection": "deny",
        "zdr": False,
    }
    model = build_openrouter_model(balanced)
    assert isinstance(model, ChatOpenRouter)
    assert model.model == "deepseek/deepseek-v4-flash"
    assert model.reasoning == {"effort": "xhigh", "summary": "auto"}
    assert model.default_headers == {"X-OpenRouter-Metadata": "enabled"}

    result = model._create_chat_result(
        {
            "id": "gen-test",
            "model": "requested/model",
            "choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            "openrouter_metadata": {
                "strategy": "fallback",
                "attempt": 2,
                "region": "test-region",
                "endpoints": {
                    "available": [{"provider": "ActualProvider", "model": "actual/model", "selected": True}]
                },
            },
        }
    )
    routed_message = result.generations[0].message
    assert routed_message.response_metadata["provider"] == "ActualProvider"
    assert routed_message.response_metadata["model_name"] == "actual/model"
    assert routed_message.response_metadata["fallback_observed"] is True

    benchmark = OpenRouterConfig(
        api_key=SecretStr("dummy"),
        mode=OpenRouterMode.BENCHMARK,
        provider_only=("provider-slug-from-probe",),
    )
    assert benchmark.provider_routing()["allow_fallbacks"] is False
    assert benchmark.provider_routing()["only"] == ["provider-slug-from-probe"]
    with pytest.raises(ValidationError, match="exactly one configured provider"):
        OpenRouterConfig(mode=OpenRouterMode.BENCHMARK)


def test_structured_agent_provider_tool_fallback_and_one_retry() -> None:
    direct = ScriptedChatModel(responses=[SmallOutput(ok=True, value="provider")])
    direct_result = StructuredAgentRunner(model=direct, schema=SmallOutput).invoke("go")
    assert direct_result.value.value == "provider"
    assert direct_result.strategy == "provider"
    assert direct_result.format_retries == 0

    fallback = ScriptedChatModel(
        responses=[
            ValueError("response_format is not supported by this endpoint"),
            SmallOutput(ok=True, value="tool"),
        ]
    )
    fallback_result = StructuredAgentRunner(model=fallback, schema=SmallOutput).invoke("go")
    assert fallback_result.value.value == "tool"
    assert fallback_result.strategy == "tool"
    assert fallback.call_count == 2
    assert fallback.calls[1].tool_names == ("SmallOutput",)

    tool_format_retry = ScriptedChatModel(
        responses=[
            ValueError("response_format is not supported by this endpoint"),
            "free text is not a structured tool call",
            SmallOutput(ok=True, value="tool-retry"),
        ]
    )
    tool_retry_result = StructuredAgentRunner(model=tool_format_retry, schema=SmallOutput).invoke("go")
    assert tool_retry_result.value.value == "tool-retry"
    assert tool_retry_result.strategy == "tool"
    assert tool_retry_result.format_retries == 1
    assert tool_format_retry.call_count == 3  # capability attempt + initial tool attempt + one retry

    repaired = ScriptedChatModel(responses=["not json", SmallOutput(ok=True, value="retry")])
    repaired_result = StructuredAgentRunner(model=repaired, schema=SmallOutput).invoke("go")
    assert repaired_result.value.value == "retry"
    assert repaired_result.format_retries == 1
    assert repaired.call_count == 2

    invalid = ScriptedChatModel(responses=["bad once", "bad twice", SmallOutput(ok=True, value="unused")])
    with pytest.raises(StructuredOutputError, match="after one format retry"):
        StructuredAgentRunner(model=invalid, schema=SmallOutput).invoke("go")
    assert invalid.call_count == 2

    incompatible = ScriptedChatModel(
        responses=[
            ValueError("response_format is not supported by this endpoint"),
            ValueError("tool calling is not supported by this endpoint"),
        ]
    )
    with pytest.raises(ProviderCapabilityError, match="mandatory structured contract"):
        StructuredAgentRunner(model=incompatible, schema=SmallOutput).invoke("go")
    assert incompatible.call_count == 2


def test_structured_agent_honors_zero_format_retries() -> None:
    invalid = ScriptedChatModel(responses=["not structured", SmallOutput(ok=True, value="unused")])

    with pytest.raises(StructuredOutputError, match="without a format retry"):
        StructuredAgentRunner(
            model=invalid,
            schema=SmallOutput,
            format_repair_attempts=0,
        ).invoke("go")

    assert invalid.call_count == 1


def test_role_aware_agent_invoker_returns_schema_instance() -> None:
    factory = ModelFactory(scripted_outputs_by_role={"auditor": [SmallOutput(ok=True, value="independent")]})
    invoker = AgentInvoker(factory)
    value = invoker.invoke_structured(
        "auditor",
        SmallOutput,
        "Return the audit contract.",
        {"audit_ref": "artifacts/audit-input.json"},
        fresh=True,
    )
    assert isinstance(value, SmallOutput)
    assert value.value == "independent"
    model = factory.model_for("auditor")
    assert isinstance(model, ScriptedChatModel)
    assert model.calls[0].message_count == 2  # system + serialized user payload


def test_model_factory_applies_only_callbacks_for_the_selected_role() -> None:
    global_callback = MarkerCallback()
    wildcard_callback = MarkerCallback()
    auditor_callback = MarkerCallback()
    builder_callback = MarkerCallback()
    factory = ModelFactory(
        OpenRouterConfig(api_key=SecretStr("dummy")),
        callbacks=[global_callback],
        callbacks_by_role={
            "*": [wildcard_callback],
            "auditor": [auditor_callback],
            "builder": [builder_callback],
        },
    )

    factory.inject_scripted("auditor", [SmallOutput(ok=True, value="audited")])
    auditor_model = factory.model_for("auditor")
    assert not auditor_model.callbacks
    assert factory.callbacks_for("auditor") == (
        global_callback,
        wildcard_callback,
        auditor_callback,
    )

    builder_model = factory.model_for("builder")
    assert not builder_model.callbacks
    assert factory.callbacks_for("builder") == (
        global_callback,
        wildcard_callback,
        builder_callback,
    )


def test_agent_callbacks_capture_tool_lifecycle_without_duplicate_llm_events(tmp_path: Path) -> None:
    writer = LocalTraceWriter(tmp_path / "trace", "tool-callback-run")
    callback = LocalTraceCallbackHandler(
        writer,
        agent_role="discovery",
        requested_model="scripted/discovery",
        reasoning_effort="high",
        phase="discovery",
    )
    calls: list[str] = []

    def echo(value: str) -> str:
        """Record and return one test value."""

        calls.append(value)
        return value

    tool = StructuredTool.from_function(echo, name="trace_echo")
    factory = ModelFactory(
        scripted_outputs_by_role={
            "discovery": [
                AIMessage(
                    content="",
                    tool_calls=[
                        {
                            "name": "trace_echo",
                            "args": {"value": "ok"},
                            "id": "trace-tool-1",
                            "type": "tool_call",
                        }
                    ],
                ),
                SmallOutput(ok=True, value="done"),
            ]
        },
        callbacks_by_role={"discovery": [callback]},
    )

    value = AgentInvoker(factory).invoke_structured(
        "discovery",
        SmallOutput,
        "Use the tool, then return the schema.",
        "run the trace test",
        tools=[tool],
    )

    assert value == SmallOutput(ok=True, value="done")
    assert calls == ["ok"]
    event_types = [event.event_type for event in writer.events]
    assert event_types.count("llm_start") == 2
    assert event_types.count("llm_end") == 2
    assert event_types.count("tool_start") == 1
    assert event_types.count("tool_end") == 1


@pytest.mark.asyncio
async def test_scripted_agent_invoker_supports_async_offline() -> None:
    factory = ModelFactory(scripted_outputs_by_role={"builder": [SmallOutput(ok=True, value="async")]})
    value = await AgentInvoker(factory).ainvoke_structured(
        "builder",
        SmallOutput,
        "Return the builder contract.",
        "build the assigned work unit",
    )
    assert value == SmallOutput(ok=True, value="async")


def test_usage_keeps_missing_values_and_calculates_only_with_explicit_prices() -> None:
    reported = AIMessage(
        content="ok",
        usage_metadata={
            "input_tokens": 100,
            "output_tokens": 40,
            "total_tokens": 140,
            "input_token_details": {"cache_read": 20},
            "output_token_details": {"reasoning": 10},
        },
        response_metadata={
            "cost": "0.0007",
            "model_name": "effective/model",
            "provider": "provider-a",
            "finish_reason": "stop",
        },
    )
    first = usage_from_message(
        reported,
        call_id="1",
        run_id="run-1",
        agent_role="planner",
        requested_model="requested/model",
    )
    missing = usage_from_message(
        AIMessage(content="ok"),
        call_id="2",
        run_id="run-1",
        agent_role="planner",
    )
    assert first.cached_input_tokens == 20
    assert first.reasoning_tokens == 10
    assert missing.input_tokens is None
    assert missing.total_tokens is None
    assert missing.cost is None

    aggregate = aggregate_usage([first, missing])
    assert aggregate.totals.input_tokens == 100
    assert aggregate.totals.cost == Decimal("0.0007")
    assert aggregate.totals.missing["input_tokens"] == 1
    assert aggregate.totals.missing["cost"] == 1

    calculated = calculate_cost(
        first,
        ModelPricing(
            input_per_million=Decimal("1"),
            output_per_million=Decimal("2"),
            cached_input_per_million=Decimal("0.5"),
            reasoning_output_per_million=Decimal("3"),
        ),
    )
    assert calculated == Decimal("0.00018")
    assert calculate_cost(missing, ModelPricing(input_per_million=1, output_per_million=1)) is None


def test_local_callback_writes_sanitized_required_reports(tmp_path: Path) -> None:
    writer = LocalTraceWriter(tmp_path / "state", "run-123")
    callback = LocalTraceCallbackHandler(
        writer,
        agent_role="discovery",
        requested_model="deepseek/deepseek-v4-flash",
        reasoning_effort="xhigh",
        phase="discovery",
    )
    model = ScriptedChatModel(
        responses=[
            ScriptedResponse(
                payload="ok",
                usage_metadata={"input_tokens": 3, "output_tokens": 1, "total_tokens": 4},
                response_metadata={"provider": "provider-a", "cost": "0.00001"},
            )
        ]
    )
    model.invoke(
        "OPENROUTER_API_KEY=sk-or-super-secret and C:/private/vault/data",
        config={"callbacks": [callback], "metadata": {"profile": "C2"}},
    )
    paths = writer.finalize(status="approved", targets_implemented=2, targets_approved=1)
    assert all(path.exists() for path in paths.values())

    events_text = paths["events"].read_text(encoding="utf-8")
    assert "super-secret" not in events_text
    assert "private/vault" not in events_text
    assert "OPENROUTER_API_KEY" not in events_text
    usage = json.loads(paths["usage_json"].read_text(encoding="utf-8"))
    assert usage["aggregate"]["totals"]["input_tokens"] == 3
    assert usage["aggregate"]["totals"]["cost"] == "0.00001"
    trajectory = json.loads(paths["trajectory"].read_text(encoding="utf-8"))
    assert [event["event_type"] for event in trajectory["events"]] == ["llm_start", "llm_end"]


def test_trace_finalize_includes_graph_events_appended_by_artifact_store(tmp_path: Path) -> None:
    run_dir = tmp_path / "trace-run"
    writer = LocalTraceWriter(run_dir, "trace-run")
    ArtifactStore(run_dir).append_event({"phase": "preflight", "status": "started"})

    paths = writer.finalize(status="incomplete")

    trajectory = json.loads(paths["trajectory"].read_text(encoding="utf-8"))
    assert [(event["event_type"], event["phase"]) for event in trajectory["events"]] == [
        ("graph_phase", "preflight")
    ]


def test_sanitizer_and_langsmith_default_are_private_and_off() -> None:
    sanitized = sanitize_data(
        {
            "api_key": "sk-or-secret",
            "prompt": "private prompt",
            "input_tokens": 12,
            "path": "C:/lab/vault/gold.json",
        }
    )
    assert sanitized["api_key"] == "[REDACTED]"
    assert sanitized["prompt"] == "[REDACTED]"
    assert sanitized["input_tokens"] == 12
    assert sanitized["path"] == "[REDACTED_PATH]"

    adapter = LangSmithAdapter()
    assert adapter.enabled is False
    with adapter.context(run_id="run", agent_role="builder", profile="C3"):
        pass


def test_capability_probe_is_structured_sanitized_and_separate() -> None:
    seen_configs: list[OpenRouterConfig] = []

    def builder(config: OpenRouterConfig) -> ScriptedChatModel:
        seen_configs.append(config)
        response = ScriptedResponse(
            payload=ProbeOutput(ok=True, value="ok"),
            usage_metadata={"input_tokens": 1, "output_tokens": 1, "total_tokens": 2},
            response_metadata={
                "model_name": config.model,
                "provider": "probe-provider",
                "provider_endpoint": "probe-endpoint",
            },
        )
        if len(seen_configs) == 5:
            return ScriptedChatModel(
                responses=[
                    AIMessage(
                        content="",
                        tool_calls=[
                            {
                                "name": "probe_combined_echo",
                                "args": {"value": "ok"},
                                "id": "probe-tool-1",
                                "type": "tool_call",
                            }
                        ],
                    ),
                    response,
                ]
            )
        return ScriptedChatModel(
            responses=[response],
            repeat_last=True,
        )

    config = OpenRouterConfig(api_key=SecretStr("never-sent"))
    report = CapabilityProbe(config, model_builder=builder).run()
    assert len(report.checks) == 12
    assert report.effective_model == config.model
    assert report.effective_provider == "probe-provider"
    assert report.effective_endpoint == "probe-endpoint"
    assert {check.name for check in report.checks} == {
        "text",
        "tool_calling",
        "strict_tool_calling",
        "pydantic_structured_output",
        "create_agent_tools_and_structured",
        "reasoning_high",
        "reasoning_xhigh",
        "usage_metadata",
        "effective_model_and_provider",
        "fallback_behavior",
        "require_parameters",
        "data_collection_deny",
    }
    assert next(check for check in report.checks if check.name == "fallback_behavior").status == (
        ProbeStatus.INCONCLUSIVE
    )
    combined = next(check for check in report.checks if check.name == "create_agent_tools_and_structured")
    assert combined.status == ProbeStatus.PASS
    assert combined.details["tool_executed"] is True
    assert {item.reasoning_effort for item in seen_configs} >= {
        ReasoningEffort.HIGH,
        ReasoningEffort.XHIGH,
    }
    serialized = report.model_dump_json()
    assert "never-sent" not in serialized
    assert "Reply with" not in serialized
