from rpc import *
import time
A='127.0.0.8';s=login(A)
def relay(addr,body,sid=s,host=A):
    r=call(host,sid,'wrthog','relay',{'addr':addr,'body':json.dumps(body)});r=r.get('result',[None,r])[1];return json.loads(r['body']) if 'body' in r else r
def J(sid,o,m,p=None,i=1): return {'jsonrpc':'2.0','id':i,'method':'call','params':[sid,o,m,p or {}]}
t=time.time();r=relay('127.0.0.9',[J(Z,'session','login',{'username':'wrthog','password':'Geheim "x" 12'})]);print('login unten ueber oben',str(r)[:120],round(time.time()-t,3),'s')
s2=r[0]['result'][1]['ubus_rpc_session']
print('board',relay('127.0.0.9',[J(s2,'system','board'),J(s2,'wrthog','info',{},2)])[0]['result'][1]['hostname'])
print('root-Login ueber Relay',relay('127.0.0.9',[J(Z,'session','login',{'username':'root','password':'x'})]))
print('Kette',relay('127.0.0.9',[J(s2,'wrthog','relay',{'addr':'127.0.0.2','body':'{}'})]))
print('fremde Adresse',relay('10.0.0.1',[J(s2,'system','board')]),relay('127.0.0.11',[J(s2,'system','board')]))
print('ohne Sitzung',call(A,Z,'wrthog','relay',{'addr':'127.0.0.9','body':'{}'}))
g=relay('127.0.0.10',[J(Z,'session','login',{'username':'wrthog','password':'Geheim "x" 12'})])[0]['result'][1]['ubus_rpc_session']
print('garten 23.05',relay('127.0.0.10',[J(g,'wrthog','info'),J(g,'hostapd.phy1-ap0','get_clients',{},2)])[0]['result'][1]['caps'])
print('label',call(A,s,'wrthog','label',{'key':'4e123456789a','name':'Annas "Handy" <b>','icon':'smartphone'})['result'])
print('label kaputt',call(A,s,'wrthog','label',{'key':'../x','name':'a'})['result'], call(A,s,'wrthog','label',{'key':'main','name':'a'})['result'])
print('reboot',call(A,s,'system','reboot'),'del',call(A,s,'hostapd.phy0-ap0','del_client'),'uci',call(A,s,'uci','get',{'config':'rpcd'}))
print('scan',call(A,s,'wrthog','scan')['result'])
