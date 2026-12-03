#!/usr/bin/env bash
# Gör de statiska typsnitten för fakturans PDF av profilens variabla typsnitt från google/fonts
# (båda OFL). Kör från repots rot: bash tools/make-fonts.sh. De färdiga filerna i fonts/ committas,
# så skriptet behövs bara när typsnitten ska bytas.
set -euo pipefail

cd "$(dirname "$0")/.."
OUT=fonts
BASE=https://raw.githubusercontent.com/google/fonts/main/ofl
WORK=$(mktemp -d /tmp/zbstn-fonts.XXXXXX)
trap 'rm -rf "$WORK"' EXIT

python3 -m venv "$WORK/venv"
"$WORK/venv/bin/pip" install --quiet --disable-pip-version-check fonttools
FT="$WORK/venv/bin/fonttools"

curl -fsSL -o "$WORK/WorkSans.ttf" "$BASE/worksans/WorkSans%5Bwght%5D.ttf"
curl -fsSL -o "$WORK/Fraunces.ttf" "$BASE/fraunces/Fraunces%5BSOFT,WONK,opsz,wght%5D.ttf"
curl -fsSL -o "$OUT/OFL-WorkSans.txt" "$BASE/worksans/OFL.txt"
curl -fsSL -o "$OUT/OFL-Fraunces.txt" "$BASE/fraunces/OFL.txt"

"$FT" varLib.instancer --quiet --update-name-table "$WORK/WorkSans.ttf" wght=400 -o "$OUT/WorkSans-Regular.ttf"
"$FT" varLib.instancer --quiet --update-name-table "$WORK/WorkSans.ttf" wght=600 -o "$OUT/WorkSans-SemiBold.ttf"
"$FT" varLib.instancer --quiet --update-name-table "$WORK/Fraunces.ttf" wght=600 SOFT=100 opsz=144 WONK=0 -o "$OUT/Fraunces-SemiBold.ttf"

ls -l "$OUT"
