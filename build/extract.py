"""Turn the OSM extract into compact model data for the 1950 campus model.
Usage: python3 -P extract.py osm_dl/campus.json out/data.json
Coordinates: x = metres east, z = metres south of (52.1310, -106.6340)."""
import json, sys, math, base64
import numpy as np
from shapely.geometry import Polygon, LineString, Point, box
from shapely.ops import unary_union
from shapely import affinity

src, dst = sys.argv[1], sys.argv[2]
d = json.load(open(src))
LAT0, LON0 = 52.1310, -106.6340
KX = 111320 * math.cos(math.radians(LAT0)); KZ = 110574
def xy(g): return ((g['lon'] - LON0) * KX, -(g['lat'] - LAT0) * KZ)
X0, X1, Z0, Z1 = -1900.0, 950.0, -1050.0, 700.0
BOUNDS = box(X0, Z0, X1, Z1)

ways = {e['id']: e for e in d['elements'] if e['type'] == 'way'}
rels = {e['id']: e for e in d['elements'] if e['type'] == 'relation'}

def way_poly(wid):
    return Polygon([xy(g) for g in ways[wid]['geometry']]).buffer(0)
def rel_poly(rid):
    outs = [Polygon([xy(g) for g in m['geometry'] if g]).buffer(0) for m in rels[rid]['members'] if 'geometry' in m and m['role'] == 'outer']
    return unary_union(outs)

def member_poly(rid, wid):
    m = next(m for m in rels[rid]['members'] if m['ref'] == wid)
    return Polygon([xy(g) for g in m['geometry'] if g]).buffer(0)

def rings(poly, tol=0.4):
    poly = poly.simplify(tol)
    polys = [poly] if poly.geom_type == 'Polygon' else list(poly.geoms)
    out = []
    for p in polys:
        if p.area < 4: continue
        ext = [[round(x, 1), round(z, 1)] for x, z in list(p.exterior.coords)[:-1]]
        out.append(ext)
    return out

def roof_inset(poly, inset):
    """Inner polygons for a truncated hip roof (empty if the inset collapses)."""
    inner = poly.buffer(-inset, join_style=2)
    if inner.is_empty: return []
    return rings(inner, 0.4)

def obb(poly):
    r = poly.minimum_rotated_rectangle
    c = list(r.exterior.coords)[:4]
    e1 = (c[1][0] - c[0][0], c[1][1] - c[0][1]); e2 = (c[2][0] - c[1][0], c[2][1] - c[1][1])
    l1, l2 = math.hypot(*e1), math.hypot(*e2)
    if l1 < l2: e1, l1, l2 = e2, l2, l1
    ang = math.atan2(e1[1], e1[0])
    return {'cx': round(r.centroid.x, 1), 'cz': round(r.centroid.y, 1), 'L': round(l1, 1), 'D': round(l2, 1), 'ang': round(ang, 4)}

def band(poly, origin, axis, t_max, s_min=-1e4, s_max=1e4, keep_extra=None):
    """Clip poly to the side of a line (through origin, along axis) where t = offset toward the left normal <= t_max,
    and to s_min <= s <= s_max along the axis. In these local coords the left normal (ax_z, -ax_x) points north-east."""
    ax = np.array(axis, float); ax /= np.linalg.norm(ax); n = np.array([ax[1], -ax[0]])
    o = np.array(origin, float)
    def pt(s_, t_): q = o + s_ * ax + t_ * n; return (q[0], q[1])
    keep = Polygon([pt(s_min, -1e3), pt(s_max, -1e3), pt(s_max, t_max), pt(s_min, t_max)])
    if keep_extra: keep = keep.union(Polygon([pt(a, b) for a, b in keep_extra]))
    return poly.intersection(keep)

def physics_1921(poly):
    """The 1921 range along the Bowl (with its SE cross-wing and the rear stone wing beside the 1948 betatron annex).
    Drops the large north-east block (probably the 1967 Physics Addition) and the low section beyond the cross-wing."""
    return band(poly, (3, -64), (0.88, 0.47), t_max=19.5, s_max=72, keep_extra=[(12, 0), (32, 0), (32, 40), (12, 40)])

# ---- the 1950 buildings: id -> (source polygons, optional clip) ----
def find_way(name):
    for e in ways.values():
        if e.get('tags', {}).get('name') == name and 'building' in e['tags']: return e['id']
    raise KeyError(name)

CAMPUS = {
    'college':   way_poly(find_way('Peter MacKinnon Building')),   # the OSM 'Administration' block is the 1980s addition
    'chem':      band(rel_poly(19658599), (-107, -117), (32, 13), t_max=4),   # 1924 range + west tower front; 1966 wing, Spinks and the east block omitted
    'physics':   physics_1921(rel_poly(19606909)),
    'sask':      way_poly(find_way('Saskatchewan Hall')),
    'qu':        way_poly(find_way("Qu'Appele Hall")),
    'fh':        way_poly(find_way('Archaeology')),
    'kirk':      way_poly(find_way('Kirk Hall')),
    'mitchell':  way_poly(find_way('John Mitchell')),
    'barn':      way_poly(find_way('Stone Barn')),
    'obs':       way_poly(find_way('Observatory')),
    'rugby':     way_poly(find_way('Rugby Chapel')),
    'emm':       way_poly(find_way('Emmanuel Chapel')),          # St. Chad Chapel (1965-66) and McLean Hall (1962) are later
    'standrews': way_poly(find_way("St. Andrew's College")),
    'pres':      way_poly(find_way("President's Residence")),
    'fclub':     way_poly(find_way('University Club')),
    'school':    way_poly(find_way('Little Stone School')),
    'bess':      way_poly(533217382),
    'betatron':  member_poly(20150014, 275314807),        # 1948 betatron annex in the angle of the Physics Building
}
# Engineering: OSM outline is the whole modern complex; keep only its western range facing the lawn.
eng = way_poly(find_way('Engineering'))
CAMPUS['eng'] = eng.intersection(box(230, -180, 300, -45))

campus_out = {}
for k, p in CAMPUS.items():
    if p.geom_type == 'MultiPolygon': p = max(p.geoms, key=lambda g: g.area)
    campus_out[k] = {'rings': rings(p), 'obb': obb(p), 'area': round(p.area),
                     'inset3': roof_inset(p, 3.5), 'inset5': roof_inset(p, 5.5)}

# ---- the Bowl (fit to today's central green) ----
bowl = None
for e in ways.values():
    if e.get('tags', {}).get('name') == 'Campus Centre': bowl = Polygon([xy(g) for g in e['geometry']])
bowl_obb = obb(bowl)

# ---- water ----
water_outer, water_inner = [], []
for e in d['elements']:
    t = e.get('tags', {})
    if t.get('natural') != 'water': continue
    if e['type'] == 'way': water_outer.append(Polygon([xy(g) for g in e['geometry']]).buffer(0))
    else:
        # assemble member ways into rings
        from shapely.ops import polygonize, linemerge
        for role, bucket in (('outer', water_outer), ('inner', water_inner)):
            lines = [LineString([xy(g) for g in m['geometry'] if g]) for m in e['members'] if m.get('role') == role and 'geometry' in m]
            if lines: bucket.extend(polygonize(linemerge(lines)))
water = unary_union(water_outer).difference(unary_union(water_inner) if water_inner else Polygon()).intersection(BOUNDS.buffer(400))
sandbars = unary_union(water_inner).intersection(BOUNDS.buffer(400)) if water_inner else Polygon()

# ---- terrain grid: distance to water -> riverbank ----
STEP = 7.5
nx, nz = int((X1 - X0) / STEP) + 1, int((Z1 - Z0) / STEP) + 1
from shapely import contains_xy
gx = X0 + np.arange(nx) * STEP; gz = Z0 + np.arange(nz) * STEP
GX, GZ = np.meshgrid(gx, gz)
wet = contains_xy(water, GX, GZ)
bar = contains_xy(sandbars, GX, GZ) if not sandbars.is_empty else np.zeros_like(wet)
riverish = wet | bar
# chamfer distance (in cells) from riverish
INF = 1e9; dist = np.where(riverish, 0.0, INF)
for _ in range(2):
    for i in range(nz):
        row = dist[i]
        if i > 0: row = np.minimum(row, dist[i - 1] + 1); row = np.minimum(row, np.r_[INF, dist[i - 1][:-1]] + 1.414); row = np.minimum(row, np.r_[dist[i - 1][1:], INF] + 1.414)
        for j in range(1, nx): row[j] = min(row[j], row[j - 1] + 1)
        dist[i] = row
    for i in range(nz - 1, -1, -1):
        row = dist[i]
        if i < nz - 1: row = np.minimum(row, dist[i + 1] + 1); row = np.minimum(row, np.r_[INF, dist[i + 1][:-1]] + 1.414); row = np.minimum(row, np.r_[dist[i + 1][1:], INF] + 1.414)
        for j in range(nx - 2, -1, -1): row[j] = min(row[j], row[j + 1] + 1)
        dist[i] = row
dm = dist * STEP
t = np.clip(dm / 150.0, 0, 1); s = t * t * (3 - 2 * t)
h = -21 + 21 * s
h = np.where(wet, -24.0, h); h = np.where(bar & ~wet, -19.0, h)
h_enc = np.clip(np.round(-h * 10), 0, 255).astype(np.uint8)
kind = np.zeros_like(h_enc); kind[wet] = 1; kind[bar & ~wet] = 2; kind[(~riverish) & (dm < 160)] = 3   # 3 = valley slope

# ---- roads (only those plausibly present in 1950: off-campus street grid, College Drive, bridge) ----
cd_lines = []
roads = []
for e in ways.values():
    t = e.get('tags', {})
    if 'highway' not in t: continue
    hw = t['highway']
    if hw not in ('primary', 'secondary', 'tertiary', 'residential', 'unclassified'): continue
    pts = [xy(g) for g in e['geometry']]
    ln = LineString(pts)
    if not ln.intersects(BOUNDS): continue
    name = t.get('name', '')
    if name == 'College Drive': cd_lines.append(ln)
    roads.append((name, hw, ln, t.get('bridge') == 'yes'))
college_drive = unary_union(cd_lines)
def south_of_college_drive(x, z):
    best = None
    for ln in (college_drive.geoms if hasattr(college_drive, 'geoms') else [college_drive]):
        xs = [c[0] for c in ln.coords]
        if min(xs) - 1 <= x <= max(xs) + 1:
            p = ln.interpolate(ln.project(Point(x, z)))
            best = p.y if best is None else best
    return best is not None and z > best + 8
# west bank of the river: min water x per z row
west_edge = {}
for i, zz in enumerate(gz):
    cols = np.where(riverish[i])[0]
    west_edge[i] = gx[cols.min()] if len(cols) else None
def across_river(x, z):
    i = int(round((z - Z0) / STEP)); i = min(max(i, 0), nz - 1)
    we = west_edge.get(i)
    return we is not None and x < we
def campus_land(x, z):
    return not south_of_college_drive(x, z) and not across_river(x, z)

# kind 4 = land on the university side (north of College Drive, east of the river)
for i in range(nz):
    for j in range(nx):
        if kind[i, j] == 0 and campus_land(gx[j], gz[i]): kind[i, j] = 4
road_out = []
for name, hw, ln, is_bridge in roads:
    c = ln.intersection(BOUNDS)
    parts = c.geoms if hasattr(c, 'geoms') else [c]
    for p in parts:
        if p.is_empty or p.geom_type != 'LineString': continue
        mid = p.interpolate(0.5, normalized=True)
        keep = name in ('College Drive', 'University Bridge', 'Hospital Drive') or is_bridge or not campus_land(mid.x, mid.y)
        if name == 'Hospital Drive' and mid.y < 100: keep = False          # only the stub up from the gates
        if name not in ('College Drive', 'University Bridge') and mid.x > -40 and mid.y > 230: keep = False   # College Quarter: university fields in 1950
        if not keep: continue
        w = 13 if hw in ('primary', 'secondary') or name == 'College Drive' else 8 if hw == 'tertiary' else 7
        road_out.append({'n': name, 'w': w, 'b': is_bridge, 'p': [[round(x, 1), round(z, 1)] for x, z in p.simplify(1.0).coords]})

# ---- memorial gates: on Hospital Drive just north of College Drive ----
hd = unary_union([ln for n, hw, ln, b in roads if n == 'Hospital Drive'])
best = None
for ln in (hd.geoms if hasattr(hd, 'geoms') else [hd]):
    for i in range(len(ln.coords) - 1):
        (ax, az), (bx, bz) = ln.coords[i], ln.coords[i + 1]
        for f in np.linspace(0, 1, 20):
            px, pz = ax + (bx - ax) * f, az + (bz - az) * f
            dcd = college_drive.distance(Point(px, pz))
            if 30 < dcd < 45 and pz < 240 and (best is None or dcd < best[0]):
                best = (dcd, px, pz, math.atan2(bz - az, bx - ax))
gates = {'x': round(best[1], 1), 'z': round(best[2], 1), 'roadAng': round(best[3], 4)}

# ---- background buildings (houses / low commercial) off campus ----
skip_ids = {533217382}
bg = []
for e in ways.values():
    t = e.get('tags', {})
    if 'building' not in t or e['id'] in skip_ids: continue
    p = Polygon([xy(g) for g in e['geometry']])
    if not p.is_valid or p.is_empty: continue
    c = p.centroid
    if not BOUNDS.contains(c) or campus_land(c.x, c.y): continue
    if c.x > -40 and c.y > 230: continue   # university land south of College Drive (fields in 1950)
    lv = t.get('building:levels', '')
    try: lv = float(str(lv).split(',')[0]) if lv else None
    except ValueError: lv = None
    if (lv and lv > 5) or p.area > 2500 or p.area < 25: continue
    sd = t.get('start_date', '')
    if sd[:4].isdigit() and int(sd[:4]) > 1950: continue
    o = obb(p)
    bg.append([o['cx'], o['cz'], o['L'], o['D'], o['ang'], lv or 0])

data = {
    'origin': [LAT0, LON0], 'bounds': [X0, X1, Z0, Z1],
    'grid': {'nx': nx, 'nz': nz, 'step': STEP, 'h': base64.b64encode(h_enc.tobytes()).decode(), 'k': base64.b64encode(kind.astype(np.uint8).tobytes()).decode()},
    'campus': campus_out, 'bowl': bowl_obb, 'roads': road_out, 'gates': gates, 'bg': bg,
}
json.dump(data, open(dst, 'w'), separators=(',', ':'))
print('bg buildings', len(bg), 'roads', len(road_out), 'grid', nx, nz, 'gates', gates, 'bowl', bowl_obb)
for k, v in campus_out.items(): print(k, v['area'], v['obb'])
