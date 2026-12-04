#!/usr/bin/env bash
# Holt Tesla-Supercharger in den Niederlanden aus OpenStreetMap (Overpass API).
# Tesla meldet (noch) nicht an den niederländischen Zugangspunkt der NDW.
# Aufruf: tools/overpass_nl_tesla.sh <zieldatei>
set -u
OUT="${1:-osm_nl_tesla.json}"
UA="gespann-lader.de/1.0 (info@gespann-lader.de)"
Q='[out:json][timeout:180];area["ISO3166-1"="NL"][admin_level=2]->.a;(nwr["amenity"="charging_station"]["operator"~"Tesla",i](area.a);nwr["amenity"="charging_station"]["brand"~"Tesla",i](area.a);nwr["amenity"="charging_station"]["network"~"Tesla",i](area.a););out center tags meta;'
for try in 1 2 3 4; do
  for u in https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter https://overpass.kumi.systems/api/interpreter; do
    if curl -sS --fail --max-time 240 -A "$UA" --data-urlencode "data=$Q" "$u" -o "$OUT.tmp" &&
       python3 -c "import json,sys;n=len(json.load(open(sys.argv[1]))['elements']);print('Tesla OSM',n);sys.exit(0 if n>=10 else 1)" "$OUT.tmp"; then
      mv "$OUT.tmp" "$OUT"; exit 0
    fi
  done
  echo "Versuch $try fehlgeschlagen, warte …"; sleep $((try * 30))
done
echo "Overpass nicht erreichbar – Supercharger werden diesmal nicht ergänzt"; exit 0
