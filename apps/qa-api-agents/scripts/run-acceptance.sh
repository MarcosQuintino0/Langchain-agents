#!/usr/bin/env sh
set -eu

usage() {
    cat >&2 <<'EOF'
Uso: sh scripts/run-acceptance.sh [opcoes]

Opcoes:
  --workspace PATH
  --backend PATH
  --cypress PATH
  --skills PATH
  --task PATH
  --offline-script FILE
  --run-id ID
  --profile C2|C3            (padrao: C2)
  --mode balanced|benchmark  (padrao: balanced; usado no probe)
  --online-probe             habilita chamadas OpenRouter
  --full-example             executa o grafo offline completo
  --allow-cypress-execution  obrigatoria com --full-example
EOF
}

workspace=
backend=
cypress=
skills=
task=
offline_script=
run_id=
profile=C2
mode=balanced
online_probe=false
full_example=false
allow_cypress=false

while [ "$#" -gt 0 ]; do
    case "$1" in
        --workspace|--backend|--cypress|--skills|--task|--offline-script|--run-id|--profile|--mode)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            option=$1
            value=$2
            case "$option" in
                --workspace) workspace=$value ;;
                --backend) backend=$value ;;
                --cypress) cypress=$value ;;
                --skills) skills=$value ;;
                --task) task=$value ;;
                --offline-script) offline_script=$value ;;
                --run-id) run_id=$value ;;
                --profile) profile=$value ;;
                --mode) mode=$value ;;
            esac
            shift 2
            ;;
        --online-probe)
            online_probe=true
            shift
            ;;
        --full-example)
            full_example=true
            shift
            ;;
        --allow-cypress-execution)
            allow_cypress=true
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            usage
            exit 2
            ;;
    esac
done

case "$profile" in C2|C3) ;; *) echo "Erro: profile deve ser C2 ou C3." >&2; exit 2 ;; esac
case "$mode" in balanced|benchmark) ;; *) echo "Erro: mode invalido." >&2; exit 2 ;; esac
if [ -n "$offline_script" ] && [ -z "$workspace" ]; then
    echo "Erro: --offline-script exige --workspace." >&2
    exit 2
fi
if [ "$full_example" = true ] && [ -z "$offline_script" ]; then
    echo "Erro: --full-example exige --offline-script e --workspace." >&2
    exit 2
fi
if [ "$full_example" = true ] && [ "$allow_cypress" != true ]; then
    echo "Erro: --full-example exige --allow-cypress-execution apos revisar a URL." >&2
    exit 1
fi

if ! command -v uv >/dev/null 2>&1; then
    echo "Erro: uv nao foi encontrado no PATH. Execute scripts/setup.sh primeiro." >&2
    exit 1
fi

if [ -n "$workspace" ]; then
    if [ ! -d "$workspace" ]; then
        echo "Erro: workspace inexistente ou nao e diretorio: $workspace" >&2
        exit 1
    fi
    workspace=$(CDPATH= cd -- "$workspace" && pwd -P)
fi
if [ -n "$offline_script" ]; then
    if [ ! -f "$offline_script" ]; then
        echo "Erro: offline script inexistente ou nao e arquivo: $offline_script" >&2
        exit 1
    fi
    offline_dir=$(CDPATH= cd -- "$(dirname -- "$offline_script")" && pwd -P)
    offline_script=$offline_dir/$(basename -- "$offline_script")
fi

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd -- "$project_root"

echo "== Sync congelado =="
uv sync --frozen --all-groups
echo "== Smoke da CLI =="
uv run qa-agents --help
echo "== Ruff format =="
uv run ruff format --check .
echo "== Ruff lint =="
uv run ruff check .
echo "== Mypy =="
uv run mypy src
echo "== Pytest =="
uv run pytest
echo "== Coverage =="
uv run pytest --cov=qa_agents --cov-report=term-missing

echo "== Doctor offline =="
if [ -n "$workspace" ]; then
    uv run qa-agents doctor --workspace "$workspace"
else
    uv run qa-agents doctor
fi

if [ -n "$run_id" ]; then
    echo "== Validacao do run =="
    uv run qa-agents validate-run --run-id "$run_id"
fi

if [ -n "$offline_script" ]; then
    echo "== Exemplo offline =="
    if [ "$full_example" = true ]; then
        example_command=run
    else
        example_command=plan
    fi
    set -- --workspace "$workspace" --offline-script "$offline_script" \
        --profile "$profile" --command "$example_command"
    [ -z "$backend" ] || set -- "$@" --backend "$backend"
    [ -z "$cypress" ] || set -- "$@" --cypress "$cypress"
    [ -z "$skills" ] || set -- "$@" --skills "$skills"
    [ -z "$task" ] || set -- "$@" --task "$task"
    [ "$full_example" != true ] || set -- "$@" --allow-cypress-execution
    sh "$project_root/scripts/run-example.sh" "$@"
fi

if [ "$online_probe" = true ]; then
    echo "Aviso: o probe fara chamadas faturaveis a OpenRouter." >&2
    uv run qa-agents provider-probe --profile "$profile" --mode "$mode"
fi

echo "Aceite automatizado concluido. Complete docs/acceptance-checklist.md."
