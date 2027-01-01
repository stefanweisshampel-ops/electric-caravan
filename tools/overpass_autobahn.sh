#!/usr/bin/env bash
# Holt alle deutschen Autobahnen (highway=motorway mit Nummer "A …") aus OpenStreetMap (Overpass API).
# Aufruf: tools/overpass_autobahn.sh <Zieldatei>
set -u
OUT="$1"
UA="gespann-lader.de/1.0 (info@gespann-lader.de)"
Q='[out:json][timeout:400];area["ISO3166-1"="DE"][admin_level=2]->.a;way["highway"="motorway"]["ref"~"^A ?[0-9]"](area.a);out tags geom;'
for try in 1 2 3; do
  for u in https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter https://overpass.kumi.systems/api/interpreter; do
    if curl -sS --fail --max-time 420 -A "$UA" --data-urlencode "data=$Q" "$u" -o "$OUT.tmp" &&
       python3 -c "import json,sys;n=len(json.load(open(sys.argv[1]))['elements']);print('Abschnitte',n);sys.exit(0 if n>=5000 else 1)" "$OUT.tmp"; then
      mv "$OUT.tmp" "$OUT"; exit 0
    fi
  done
  echo "Versuch $try fehlgeschlagen, warte …"; sleep $((try * 60))
done
echo "Overpass nicht erreichbar"; exit 1
