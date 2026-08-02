#!/usr/bin/env sh
set -eu

usage() {
    echo "Uso: sh scripts/doctor.sh [--workspace PATH] [--online]" >&2
}

workspace=
online=false
while [ "$#" -gt 0 ]; do
    case "$1" in
        --workspace)
            [ "$#" -ge 2 ] || { usage; exit 2; }
            workspace=$2
            shift 2
            ;;
        --online)
            online=true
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

if ! command -v uv >/dev/null 2>&1; then
    echo "Erro: uv nao foi encontrado no PATH. Execute scripts/setup.sh apos instalar uv." >&2
    exit 1
fi

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd -- "$project_root"

if [ -n "$workspace" ]; then
    if [ ! -d "$workspace" ]; then
        echo "Erro: workspace inexistente ou nao e diretorio: $workspace" >&2
        exit 1
    fi
    workspace=$(CDPATH= cd -- "$workspace" && pwd -P)
fi

if [ "$online" = true ]; then
    echo "Aviso: --online fara uma chamada pequena a OpenRouter e podera consumir quota." >&2
    if [ -n "$workspace" ]; then
        uv run qa-agents doctor --workspace "$workspace" --online
    else
        uv run qa-agents doctor --online
    fi
elif [ -n "$workspace" ]; then
    uv run qa-agents doctor --workspace "$workspace"
else
    uv run qa-agents doctor
fi
