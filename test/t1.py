from rpc import *
A='127.0.0.8'
s=login(A);print('login',bool(s))
print('list',json.dumps(post(A,{'jsonrpc':'2.0','id':1,'method':'list','params':['iwinfo','usteer','hostapd.*','wrthog','dawn']}))[:300])
for m in ('info','nodes','links','traffic'): print(m,json.dumps(call(A,s,'wrthog',m))[:900])
h=call(A,s,'wrthog','history').get('result',[0,0])[1];print('history',json.dumps(h)[:700])
for host in ('127.0.0.9','127.0.0.10','127.0.0.2'):
    sb=login(host);print(host,json.dumps(call(host,sb,'wrthog','info'))[:420]);
    if host=='127.0.0.2': print(json.dumps(call(host,sb,'wrthog','traffic'))[:400])
    if host=='127.0.0.9': print(json.dumps(call(host,sb,'wrthog','links'))[-300:])
