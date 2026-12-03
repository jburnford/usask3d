#!/usr/bin/env bash
# Download the OpenStreetMap extract the model is built from (buildings, water, roads, sports fields).
# Usage: build/fetch_osm.sh  -> writes osm/campus.json (not committed; ~5 MB)
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p osm
Q='[out:json][timeout:90];(way["building"](52.120,-106.665,52.140,-106.615);relation["building"](52.120,-106.665,52.140,-106.615);way["natural"="water"](52.115,-106.680,52.145,-106.610);relation["natural"="water"](52.115,-106.680,52.145,-106.610);way["highway"~"primary|secondary|tertiary|residential|unclassified|service"](52.120,-106.665,52.140,-106.615);way["leisure"~"stadium|pitch|park"](52.120,-106.665,52.140,-106.615);node["historic"](52.120,-106.665,52.140,-106.615);way["historic"](52.120,-106.665,52.140,-106.615););out geom;'
curl -s -m 120 -A "usask3d-builder/1.0" --data-urlencode "data=$Q" https://overpass-api.de/api/interpreter -o osm/campus.json
echo "wrote osm/campus.json"
