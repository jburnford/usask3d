# University of Saskatchewan, c. 1950 — interpretive 3D model

An interactive Three.js model of the University of Saskatchewan campus in Saskatoon as it stood around 1950,
built on today's map. Open `index.html` in a browser (it needs an internet connection to load Three.js
and the Wikimedia Commons photos).

- Drag to orbit, right-drag to pan, scroll to zoom; click a building or a list entry for its history,
  a credited photo and a note on how well its 1950 form is evidenced.
- Toggles: labels, winter, and a sepia "1950 photo" tint.
- Turn on Winter to reveal **Play Snowman Zombies**, a first-person game that starts in the Bowl.
  Use the on-screen controls on a phone or tablet. **Exit game** returns to the campus viewer.
- On touchscreens, drag to orbit, pinch to zoom, and tap a building or open the Buildings list for its history.
- Entries marked `*` (dashed labels) have an unconfirmed date, extent or position.

## How it is built

| Layer | Source |
|---|---|
| Building positions and footprints | OpenStreetMap outlines of the buildings that survive today; later wings cut away where identifiable (Thorvaldson cut back to its 1924 range: the 1966 wing, Spinks Addition and a north-east block omitted; Physics cut back to its 1921 range: the large north-east block and the low section beyond the cross-wing omitted; most of the Engineering complex; the 1980s Administration addition behind the College Building) |
| River, banks, sandbars, University Bridge, College Drive, street grid | OpenStreetMap (riverbank heights are a smooth fall-off from the water edge, not survey data) |
| Heights, roof forms, materials | Modern photos on Wikimedia Commons (credited in each info card); archival photographs of the Chemistry Building (1924 opening, 1920s, c.1940, CNR postcard), Field Husbandry (1929, USask Photograph Collection A-276), the Engineering fire (1925), the Observatory (c.1930), the Bowl (1924) and campus aerials (c.1950, 1959, late 1950s) |
| Dates and histories | MemorySask (Kirk Hall); *The Sheaf*, "The writing on the wall" (18 Sep 2016); Jeff O'Brien, "If These Halls of Learning Could Talk", *Prairies North* (Summer 2020); Canada's Historic Places, USask News, USask Archives (MemorySask), Saskatoon heritage register, Wikipedia, USask Engineering and GSA history pages |
| City houses | Today's OSM footprints standing in for the 1950 neighbourhoods; tall/modern buildings dropped |

Post-1950 buildings (Murray Library 1956, University Hospital 1955, Memorial Union 1955, Arts 1960, etc.) are omitted.
The 1950 campus roads and paths, trees and the experimental plots are approximations. The Bowl's oval is refitted to the space the 1950 buildings leave (today's central green is larger and extends further west).

## Rebuilding

```bash
build/fetch_osm.sh                                                      # -> osm/campus.json
python3 -P build/extract.py osm/campus.json data/data.json              # needs numpy, shapely
python3 -P build/build.py build/template.html data/data.json data/commons_photos.json index.html
```

`build/commons_search.py` and `build/commons_get.py` were used to find and preview Commons photos;
`data/commons_photos.json` holds the search results (titles, thumbnail URLs, authors, licences) that `build.py` reads.

`data/data.json` was extracted from OpenStreetMap data as of 2026-12-03.

## Credits and licences

- Map data © OpenStreetMap contributors, available under the Open Database Licence (ODbL).
- Photos are hot-linked from Wikimedia Commons under the licences shown in the model (CC BY / CC BY-SA, public domain),
  except the 1924 Chemistry Building opening photo (University Archives and Special Collections, B-245), hot-linked from USask News.
  The other archival photographs were used only as modelling references and are not reproduced.
