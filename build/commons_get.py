import json, sys, time, urllib.request, os
res=json.load(open(sys.argv[1])); outdir=sys.argv[2]; want=sys.argv[3:]
for w in want:
    for k,lst in res.items():
        for it in lst:
            if it['title']==w and it['thumb']:
                fn=os.path.join(outdir, k+'__'+''.join(ch if ch.isalnum() else '_' for ch in w[5:])[:50]+'.jpg')
                if os.path.exists(fn): break
                for attempt in range(4):
                    try:
                        req=urllib.request.Request(it['thumb'], headers={"User-Agent":"generic-research-client/1.0"})
                        open(fn,'wb').write(urllib.request.urlopen(req,timeout=30).read()); print('ok',fn); break
                    except Exception as e: print('retry',w,e); time.sleep(8)
                time.sleep(3); break
        else: continue
        break
