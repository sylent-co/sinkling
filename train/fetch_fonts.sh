#!/usr/bin/env bash
# Sparse-checkout only the font folders make_data.py uses from github.com/google/fonts
set -euo pipefail
DIR=${1:-fonts}
git clone -q --depth 1 --filter=blob:none --sparse https://github.com/google/fonts "$DIR"
cd "$DIR"
FONTS=$(python3 -c "import sys; sys.path.insert(0,'$(dirname "$0")'); import make_data; print(' '.join(make_data.FONTS))" 2>/dev/null || true)
PATTERNS=()
for f in $FONTS; do PATTERNS+=("ofl/$f/*" "apache/$f/*"); done
git sparse-checkout set --no-cone "${PATTERNS[@]}"
echo "fonts in $DIR: $(find . -name '*.ttf' | wc -l)"
