import json, re, sys, html
from pathlib import Path
tpl, data, res, out = sys.argv[1:5]
R = json.load(open(res))
by_title = {it['title']: it for lst in R.values() for it in lst}
PICK = {
 'college': 'File:CollegeBuilding-UofS.jpg', 'chem': 'File:Thorvaldson Building (227959623).jpg',
 'physics': 'File:Old Physics Building (22715732597).jpg', 'sask': 'File:Saskatchewan Hall.jpg',
 'eng': 'File:Engineering-UofS.jpg', 'fh': 'File:Archaeology-UofS.jpg',
 'kirk': 'File:Kirk Hall (16422801468).jpg', 'rugby': 'File:Rugby-Chapel.jpg', 'standrews': 'File:StAndrewsCollegeUofS.jpg',
 'gates': 'File:Memorial Gates (227957965).jpg', 'school': 'File:Little Stone Schoolhouse.jpg', 'bess': 'File:Bessborough Construction.jpg',
}
def clean(h): return html.unescape(re.sub(r'<[^>]+>', '', h or '')).strip() or 'unknown author'
photos = {}
for k, t in PICK.items():
    it = by_title[t]
    when = re.search(r'(1[89]\d\d|20\d\d)', it['date'] or '')
    photos[k] = {'thumb': it['thumb'], 'page': it['page'], 'artist': clean(it['artist'])[:80], 'license': it['license'] or 'see file page',
                 'when': (when.group(1) if when else 'Undated')}
# archival photos from outside Commons
photos['chem'] = {'thumb': 'https://news.usask.ca/images/2024/opening_thorv_web.jpg',
                  'page': 'https://news.usask.ca/articles/community/2024/usask-thorvaldson-building-turns-100.php',
                  'artist': 'official opening, University Archives and Special Collections, B-245', 'license': '',
                  'when': '1924', 'via': 'USask News'}
s = open(tpl).read().replace('/*__DATA__*/null', open(data).read()).replace('/*__PHOTOS__*/null', json.dumps(photos))
s = s.replace('/*__FPS_ZOMBIES__*/', Path(__file__).with_name('fps-zombies.js').read_text(encoding='utf-8'))
open(out, 'w').write(s)
for k, v in photos.items(): print(k, v['when'], v['artist'][:40], v['license'])
