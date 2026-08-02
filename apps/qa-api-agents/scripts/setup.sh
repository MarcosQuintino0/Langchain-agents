#!/usr/bin/env sh
set -eu

usage() {
    echo "Uso: sh scripts/setup.sh [--update-lock]" >&2
}

update_lock=false
while [ "$#" -gt 0 ]; do
    case "$1" in
        --update-lock)
            update_lock=true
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
    echo "Erro: uv nao foi encontrado no PATH. Instale-o por um canal oficial/aprovado." >&2
    exit 1
fi

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd -- "$project_root"

echo "Sincronizando o ambiente em $project_root"
if [ "$update_lock" = true ]; then
    uv sync --all-groups
else
    uv sync --frozen --all-groups
fi

uv run python --version
uv lock --check
echo "Setup concluido. Proximo passo: sh scripts/doctor.sh"
