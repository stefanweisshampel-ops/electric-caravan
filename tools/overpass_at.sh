#!/usr/bin/env bash
# Holt Ladestationen und Orte in Österreich aus OpenStreetMap (Overpass API).
# Aufruf: tools/overpass_at.sh <zielordner>   → osm_at.json, orte_at.json
set -u
OUTDIR="${1:-.}"
UA="gespann-lader.de/1.0 (info@gespann-lader.de)"
AREA='area["ISO3166-1"="AT"][admin_level=2]->.a;'
fetch() {  # $1 Datei, $2 Abfrage, $3 Mindestzahl Elemente
  for try in 1 2 3 4 5 6; do
    for u in https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter https://overpass.kumi.systems/api/interpreter; do
      if curl -sS --fail --max-time 400 -A "$UA" --data-urlencode "data=$2" "$u" -o "$OUTDIR/$1.tmp" &&
         python3 -c "import json,sys;n=len(json.load(open(sys.argv[1]))['elements']);print(sys.argv[1],n);sys.exit(0 if n>=int(sys.argv[2]) else 1)" "$OUTDIR/$1.tmp" "$3"; then
        mv "$OUTDIR/$1.tmp" "$OUTDIR/$1"; return 0
      fi
    done
    echo "Versuch $try fehlgeschlagen, warte …"; sleep $((try * 45))
  done
  return 1
}
fetch osm_at.json "[out:json][timeout:300];${AREA}nwr[\"amenity\"=\"charging_station\"](area.a);out center tags meta;" 3000 || exit 1
fetch orte_at.json "[out:json][timeout:300];${AREA}node[\"place\"~\"^(city|town|village|suburb|hamlet)$\"][\"name\"](area.a);out;" 5000 || exit 1
