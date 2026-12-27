"""Test helper: JSON-RPC like the web interface does it."""
import json, urllib.request
Z='0'*32
def post(host, body, t=20):
    q=urllib.request.Request(f'http://{host}/ubus',json.dumps(body).encode(),{'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(q,timeout=t).read())
def call(host,sid,o,m,p=None):
    r=post(host,{'jsonrpc':'2.0','id':1,'method':'call','params':[sid,o,m,p or {}]})
    return r
def login(host,pw='Geheim "x" 12',user='wrthog'):
    r=call(host,Z,'session','login',{'username':user,'password':pw})
    return r.get('result',[None])[1]['ubus_rpc_session'] if r.get('result',[1])[0]==0 else None
