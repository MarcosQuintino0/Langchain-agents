#!/usr/bin/env sh
set -eu

usage() {
    cat >&2 <<'EOF'
Uso: sh scripts/run-example.sh --workspace PATH --offline-script FILE [opcoes]

Opcoes:
  --backend PATH
  --cypress PATH
  --skills PATH
  --task PATH
  --profile C2|C3            (padrao: C2)
  --command plan|run         (padrao: plan)
  --allow-cypress-execution  obrigatoria com --command run
EOF
}

assert_public_path() {
    value=$1
    label=$2
    normalized=$(printf '%s' "$value" | tr '\\' '/' | tr '[:upper:]' '[:lower:]')
    case "$normalized" in
        *vault*|*/.env|*/.env.*|.env|.env.*)
            echo "Erro: $label aponta para um path sensivel recusado." >&2
            exit 1
            ;;
    esac
}

workspace=
offline_script=
backend=
cypress=
skills=
task=
profile=C2
command_name=plan
allow_cypress=false

while [ "$#" -gt 0 ]; do
    case "$1" in
        --workspace)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            workspace=$2
            shift 2
            ;;
        --offline-script)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            offline_script=$2
            shift 2
            ;;
        --backend)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            backend=$2
            shift 2
            ;;
        --cypress)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            cypress=$2
            shift 2
            ;;
        --skills)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            skills=$2
            shift 2
            ;;
        --task)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            task=$2
            shift 2
            ;;
        --profile)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            profile=$2
            shift 2
            ;;
        --command)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            command_name=$2
            shift 2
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

[ -n "$workspace" ] && [ -n "$offline_script" ] || { usage; exit 2; }
case "$profile" in C2|C3) ;; *) echo "Erro: profile deve ser C2 ou C3." >&2; exit 2 ;; esac
case "$command_name" in plan|run) ;; *) echo "Erro: command deve ser plan ou run." >&2; exit 2 ;; esac

if [ "$command_name" = run ] && [ "$allow_cypress" != true ]; then
    echo "Erro: run executa Cypress e pode fazer HTTP; use --allow-cypress-execution apos revisar a URL." >&2
    exit 1
fi
if [ ! -d "$workspace" ]; then
    echo "Erro: workspace inexistente ou nao e diretorio: $workspace" >&2
    exit 1
fi
if [ ! -f "$offline_script" ]; then
    echo "Erro: offline script inexistente ou nao e arquivo: $offline_script" >&2
    exit 1
fi

workspace=$(CDPATH= cd -- "$workspace" && pwd -P)
offline_dir=$(CDPATH= cd -- "$(dirname -- "$offline_script")" && pwd -P)
offline_script=$offline_dir/$(basename -- "$offline_script")
assert_public_path "$workspace" "workspace"
assert_public_path "$offline_script" "offline script"
for candidate in "$backend" "$cypress" "$skills" "$task"; do
    if [ -n "$candidate" ]; then
        assert_public_path "$candidate" "opcao de path"
    fi
done

if ! command -v uv >/dev/null 2>&1; then
    echo "Erro: uv nao foi encontrado no PATH. Execute scripts/setup.sh primeiro." >&2
    exit 1
fi

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd -- "$project_root"

set -- qa-agents "$command_name" \
    --workspace "$workspace" \
    --profile "$profile" \
    --mode balanced \
    --offline-script "$offline_script"
[ -z "$backend" ] || set -- "$@" --backend "$backend"
[ -z "$cypress" ] || set -- "$@" --cypress "$cypress"
[ -z "$skills" ] || set -- "$@" --skills "$skills"
[ -z "$task" ] || set -- "$@" --task "$task"

echo "Executando exemplo offline em modo '$command_name'. Nenhuma chamada LLM sera feita."
OPENROUTER_API_KEY= LANGSMITH_TRACING=false uv run "$@"
