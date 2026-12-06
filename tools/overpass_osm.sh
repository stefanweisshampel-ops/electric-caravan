#!/usr/bin/env bash
# Holt die DC-Ladestationen eines Landes aus OpenStreetMap (Overpass API).
# Aufruf: tools/overpass_osm.sh <ISO2> <Zieldatei> [Mindestzahl]
set -u
CC="$1"; OUT="$2"; MIN="${3:-5}"
UA="gespann-lader.de/1.0 (info@gespann-lader.de)"
Q="[out:json][timeout:600];area[\"ISO3166-1\"=\"$CC\"][admin_level=2]->.a;(nwr[\"amenity\"=\"charging_station\"][~\"^socket:(type2_combo|chademo|tesla_supercharger_ccs|tesla_supercharger|mcs)(:output)?\$\"~\".\"](area.a);nwr[\"amenity\"=\"charging_station\"][~\"^(charging_station:output|output)\$\"~\"[0-9]{2,3} ?kW\"](area.a););out center tags meta;"
for try in 1 2 3 4 5; do
  for u in https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter https://overpass.kumi.systems/api/interpreter; do
    if curl -sS --fail --max-time 700 -A "$UA" --data-urlencode "data=$Q" "$u" -o "$OUT.tmp" &&
       python3 -c "import json,sys;n=len(json.load(open(sys.argv[1]))['elements']);print('$CC',n);sys.exit(0 if n>=int(sys.argv[2]) else 1)" "$OUT.tmp" "$MIN"; then
      mv "$OUT.tmp" "$OUT"; exit 0
    fi
  done
  echo "$CC: Versuch $try fehlgeschlagen, warte …"; sleep $((try * 60))
done
echo "$CC: Overpass nicht erreichbar"; exit 1
