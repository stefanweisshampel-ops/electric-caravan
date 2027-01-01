#!/usr/bin/env bash
# Holt die DC-Ladestationen eines Landes aus OpenStreetMap (Overpass API).
# Nur Objekte mit DC-Steckertags: build_osm.py braucht sie ohnehin (ohne DC-Stecker kein Eintrag).
# Aufruf: tools/overpass_osm.sh <ISO2> <Zieldatei> [Mindestzahl]
set -u
CC="$1"; OUT="$2"; MIN="${3:-5}"
UA="gespann-lader.de/1.0 (info@gespann-lader.de)"
Q="[out:json][timeout:400];area[\"ISO3166-1\"=\"$CC\"][admin_level=2]->.a;nwr[\"amenity\"=\"charging_station\"][~\"^socket:(type2_combo|chademo|tesla_supercharger_ccs|tesla_supercharger|mcs)\$\"~\".\"](area.a);out center tags meta;"
for try in 1 2 3; do  # höchstens 3 Runden, damit ein hängendes Land nicht den ganzen Lauf aufhält
  for u in https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter https://overpass.kumi.systems/api/interpreter; do
    if curl -sS --fail --max-time 420 -A "$UA" --data-urlencode "data=$Q" "$u" -o "$OUT.tmp" &&
       python3 -c "import json,sys;d=json.load(open(sys.argv[1]));n=len(d['elements']);print('$CC',n,d.get('remark',''));sys.exit(0 if n>=int(sys.argv[2]) and not d.get('remark') else 1)" "$OUT.tmp" "$MIN"; then
      mv "$OUT.tmp" "$OUT"; exit 0
    fi
  done
  echo "$CC: Versuch $try fehlgeschlagen, warte …"; sleep $((try * 60))
done
echo "$CC: Overpass nicht erreichbar"; exit 1
