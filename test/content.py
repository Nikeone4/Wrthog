# Test only: does wrthogd count what netifyd reports, byte for byte?
import json,sys,time,subprocess
from rpc import *
A='127.0.0.2';s=login(A);bad=0
def ok(n,c,i=''):
    global bad;print(('ok   ' if c else 'FEHLER ')+n,i if not c else '');bad+=not c
def get(h=24): return call(A,s,'wrthog','content',{'hours':h})['result'][1]
r=get();ok('verbunden',r['on'] and r['available'] and r['wanted'],r)
subprocess.run(['pkill','-STOP','-f','[f]ake-netifyd.py']);time.sleep(1.5);w=json.load(open('/tmp/nw/erwartet.json'));r=get();u=r['use']
sums={m:{n:x[0]+x[1] for n,x in v.items()} for m,v in u.items()}
ok('Geräte',set(sums)==set(w),(sorted(sums),sorted(w)))
# the picture may already contain a part of the round that is running, so allow one round
for m in w:
    for n in w[m]: a=sums.get(m,{}).get(n,0);ok(f'{m} {n}',w[m][n]*.999<=a<=w[m][n]*1.6+2000 and a>0,(a,w[m][n]))
x=u['4e:12:34:56:78:9a']['YouTube'];ok('Richtung',x[0]>100*x[1],x)
t=json.dumps(r);ok('keine Servernamen, keine Gäste, nichts Privates',not any(k in t.lower() for k in ('googlevideo','naughty','da:33','tiktok','plex','example')),t[:300])
ok('Arten',r['kinds'].get('Some New Thing')=='streaming-media' and r['kinds'].get('Tuya')=='home',r['kinds'])
call(A,s,'wrthog','forget',{'mac':'2c:f0:5d:00:00:02','skip':True});r=get();ok('ausgenommenes Gerät',"2c:f0:5d:00:00:02" not in r['use'])
call(A,s,'wrthog','label',{'key':'2cf05d000002','name':'PC','icon':'','tags':''})
subprocess.run(['pkill','-CONT','-f','[f]ake-netifyd.py']);time.sleep(3);r=get();ok('bleibt ausgenommen, auch nach neuem Namen',"2c:f0:5d:00:00:02" not in r['use'] and len(r['use'])>=3,list(r['use']))
call(A,s,'wrthog','forget',{'mac':'2c:f0:5d:00:00:02','skip':False});time.sleep(3);ok('wieder dabei',"2c:f0:5d:00:00:02" in get()['use'])
a=sum(sum(x) for v in get()['use'].values() for x in v.values());call(A,s,'wrthog','forget');b=sum(sum(x) for v in get()['use'].values() for x in v.values());ok('alles löschen',b<a/3,(a,b))
print('Inhalte:',bad,'Fehler')
