import json, sys, urllib.request, urllib.parse
qs = {
 "college":"Peter MacKinnon Building Saskatoon", "college_old":"College Building University of Saskatchewan",
 "thorv":"Thorvaldson Building", "physics":"Physics Building University of Saskatchewan",
 "sask":"Saskatchewan Hall University of Saskatchewan", "qu":"Qu'Appelle Hall Saskatoon",
 "eng":"Engineering Building University of Saskatchewan", "arch":"Archaeology Building University of Saskatchewan",
 "kirk":"Kirk Hall University of Saskatchewan", "mitchell":"John Mitchell Building Saskatoon",
 "barn":"Stone Barn University of Saskatchewan", "obs":"University of Saskatchewan Observatory",
 "rugby":"Rugby Chapel Saskatoon", "emm":"Emmanuel College Saskatoon", "standrews":"St. Andrew's College Saskatoon",
 "gates":"Memorial Gates University of Saskatchewan", "pres":"President's Residence University of Saskatchewan",
 "bridge":"University Bridge Saskatoon", "bowl":"University of Saskatchewan Bowl", "postcard":"University of Saskatchewan postcard", "hist1":"University of Saskatchewan 1920", "littlestone":"Little Stone Schoolhouse Saskatoon", "mitchell2":"John Mitchell Building University of Saskatchewan", "bess":"Bessborough Hotel 1930s", "aerial":"University of Saskatchewan aerial",
}
import time, os
res=json.load(open(sys.argv[1])) if os.path.exists(sys.argv[1]) else {}
for k,q in qs.items():
    if k in res: continue
    time.sleep(12)
    url="https://commons.wikimedia.org/w/api.php?"+urllib.parse.urlencode({"action":"query","format":"json","generator":"search","gsrsearch":q,"gsrnamespace":6,"gsrlimit":6,"prop":"imageinfo","iiprop":"url|extmetadata","iiurlwidth":480})
    req=urllib.request.Request(url, headers={"User-Agent":"generic-research-client/1.0"})
    try: d=json.load(urllib.request.urlopen(req, timeout=30))
    except Exception as e: print(k,"ERR",e); continue
    pages=sorted(d.get("query",{}).get("pages",{}).values(), key=lambda p:p.get("index",99))
    res[k]=[]
    for p in pages:
        ii=p["imageinfo"][0]; md=ii.get("extmetadata",{})
        res[k].append({"title":p["title"],"thumb":ii.get("thumburl"),"page":ii.get("descriptionurl"),
          "artist":md.get("Artist",{}).get("value",""),"license":md.get("LicenseShortName",{}).get("value",""),
          "date":md.get("DateTimeOriginal",{}).get("value","")})
        print(k,"|",p["title"],"|",md.get("DateTimeOriginal",{}).get("value","")[:20])
json.dump(res, open(sys.argv[1],"w"), indent=1)
