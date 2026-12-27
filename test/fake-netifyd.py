#!/usr/bin/env python3
# Test only: speaks like netifyd 4.4.7 on its socket (framing, field names and
# the way counters work follow a capture from real hardware, see
# docs/netifyd-4.4.7-interface.md of luci-app-appflow).
# usage: fake-netifyd.py <socket> <file for the expected sums> [seconds between updates]
import socket,sys,os,json,threading,time,random,hashlib
path,out=sys.argv[1:3];gap=float(sys.argv[3]) if len(sys.argv)>3 else 1
R=random.Random(7);want={}
os.makedirs(os.path.dirname(path),exist_ok=True)
if os.path.exists(path): os.unlink(path)
A,B,TV,GUEST,CAM='4e:12:34:56:78:9a','a4:83:e7:11:22:33','2c:f0:5d:00:00:02','da:33:41:7c:90:15','10:27:f5:00:00:07'
# mac, interface, internal, other_type, application, category, protocol, server name, expected name (None: must not be counted), up, down
F=[(A,'br-lan',1,'remote','netify.youtube',9,'QUIC','rr4---sn.googlevideo.com','YouTube',40e3,9e6),
 (A,'br-lan',1,'remote','netify.whatsapp',5,'TLS','mmg.whatsapp.net','WhatsApp',2e5,3e5),
 (A,'wan',0,'remote','netify.youtube',9,'QUIC','rr4---sn.googlevideo.com',None,40e3,9e6),           # the same connection behind NAT
 (B,'br-lan',1,'remote','',0,'HTTP/S','ios.chat.openai.com','ChatGPT',3e4,2e5),
 (B,'br-lan',1,'remote','netify.some-new-thing',9,'TLS','x.example.net','Some New Thing',1e4,4e4),
 (B,'br-lan',1,'remote','netify.naughty',12,'TLS','naughty.example','*',1e4,5e6),
 (B,'br-lan',1,'remote','',0,'WireGuard',None,'WireGuard',6e5,6e5),
 (TV,'br-lan',1,'remote','netify.netflix',9,'TLS','ipv4-c001.oca.nflxvideo.net','Netflix',9e4,3e7),
 (TV,'br-lan',1,'local','netify.plex',9,'TLS','nas.plex.direct',None,9e4,3e7),                        # stays at home
 (GUEST,'br-gast',1,'remote','netify.tiktok',2,'QUIC','v16.tiktokcdn.com',None,1e4,6e6),              # guests are not watched
 (CAM,'br-lan',1,'remote','',0,'HTTP/S','eu.tuyaeu.com','Tuya',4e6,1e5),
 (CAM,'br-lan',1,'remote','',0,'HTTP/S','notyoutube.com','*',1e5,1e5)]
def serve(c):
    def send(o):
        s=json.dumps(o,separators=(',',':'))+'\n';h=json.dumps({'length':len(s.encode())})+'\n';d=(h+s).encode()
        while d: k=R.randint(1,4000);c.sendall(d[:k]);d=d[k:]                                         # arrives in pieces
    def ev(t,f,x): return {'type':t,'interface':f[1],'internal':bool(f[2]),'established':False,'flow':x}
    try:
        send({'agent_version':'4.4.7','build_version':'Netify Agent/4.4.7','json_version':1.9,'type':'agent_hello'})
        send({'type':'agent_status','flow_count':3,'uptime':15,'version':1.9})
        send({'applications':[{'id':i,'tag':f'netify.app{i}'} for i in range(400)],'protocols':[{'id':5,'tag':'DNS'}],'type':'definitions'})
        # runs since before the connection: nobody knows whose it is
        send({'type':'flow_stats','interface':'br-lan','internal':True,'established':False,'flow':{'digest':'0'*40,'local_bytes':5,'other_bytes':9,'total_bytes':99999}})
        while True:
            for f in F:
                n=R.randint(1,4);d=hashlib.sha1(os.urandom(8)).hexdigest();tot=0;up=dn=0
                x={'digest':d,'local_mac':f[0].upper() if R.random()<.3 else f[0],'other_mac':'d8:ec:e5:00:02:01','local_ip':'192.168.1.31','other_ip':'142.250.1.1','other_type':f[3],'detected_application_name':f[4],'detected_protocol_name':f[6],'category':{'application':f[5],'domain':0,'protocol':0},'detection_updated':False}
                if f[7]: x['host_server_name']=f[7]
                send(ev('flow',f,x))
                for k in range(n):
                    u,v=int(f[9]/n),int(f[10]/n);tot+=u+v;up+=u;dn+=v
                    send(ev('flow_stats',f,{'digest':d,'local_bytes':u,'other_bytes':v,'total_bytes':tot,'local_packets':1,'other_packets':1}))
                extra=R.choice([0,0,1000]);tot+=extra                                                  # the end brings the last bytes without a direction
                send(ev('flow_purge',f,{'digest':d,'local_bytes':0,'other_bytes':0,'total_bytes':tot,'reason':'closed'}))
                if f[8]:
                    w=want.setdefault(f[0],{}).setdefault(f[8],0);want[f[0]][f[8]]=w+tot
            json.dump(want,open(out+'.neu','w'));os.replace(out+'.neu',out);time.sleep(gap)
    except (BrokenPipeError,ConnectionResetError): pass
s=socket.socket(socket.AF_UNIX);s.bind(path);s.listen(4)
while True: threading.Thread(target=serve,args=(s.accept()[0],),daemon=True).start()
