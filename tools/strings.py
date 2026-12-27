#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Compares the German source strings with the dictionaries in lang/.
import re,glob,json,subprocess,sys,os
root=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','files/www/wrthog')
found={}
for f in glob.glob(root+'/*.js')+glob.glob(root+'/mod/*.js'):
    s=open(f,encoding='utf-8').read()
    for m in re.finditer(r"(?<![\w$.])_\('((?:[^'\\]|\\.)*)'",s): found.setdefault(m.group(1).replace("\\'","'"),os.path.basename(f))
s=open(root+'/index.html',encoding='utf-8').read()
for m in re.finditer(r'data-(?:t|label)="([^"]*)"',s): found.setdefault(m.group(1),'index.html')
bad=0
for f in glob.glob(root+'/lang/*.js'):
    d=json.loads(subprocess.check_output(['node','-e',"global.WH={lang:{}};require('vm').runInThisContext(require('fs').readFileSync(process.argv[1],'utf8'));console.log(JSON.stringify(Object.values(WH.lang)[0]))",f]))
    miss=[k for k in found if k not in d]; old=[k for k in d if k not in found]
    vars_=[k for k in d if sorted(re.findall(r'\{\w+\}',k))!=sorted(re.findall(r'\{\w+\}',d[k]))]
    print(os.path.basename(f),len(d),'entries, missing',len(miss),', unused',len(old),', wrong variables',len(vars_))
    for k in miss: print('  missing:',k,'   ',found[k])
    for k in old: print('  unused:',k)
    for k in vars_: print('  variables:',k)
    bad+=len(miss)+len(vars_)
if len(sys.argv)>1: print(json.dumps(sorted(found,key=lambda k:found[k]),ensure_ascii=False,indent=0))
sys.exit(1 if bad else 0)
