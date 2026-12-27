#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Builds dist/wrthog (the folder that is served and installed) and a zip of the sources."""
import glob,hashlib,os,re,shutil,subprocess,sys,zipfile
root=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..');os.chdir(root)
v=re.search(r"version: '([^']+)'",open('files/www/wrthog/core.js').read()).group(1)
assert f"const VERSION = '{v}';" in open('files/usr/sbin/wrthogd').read(),'version differs between core.js and wrthogd'
# 'from' and 'import' are reserved words in the ucode of OpenWrt 22.03
bad=[l for f in ['files/usr/sbin/wrthogd']+glob.glob('files/usr/share/wrthog/*.uc') for l in open(f) if re.search(r'\b(let|const)\b[^\'"`]*\b(from|import|export|as)\b *=',l)];assert not bad,bad
if subprocess.call([sys.executable,'tools/strings.py']): sys.exit('translations are incomplete')
out='dist/wrthog';shutil.rmtree('dist',ignore_errors=True);shutil.copytree('files/www/wrthog',out);os.makedirs(out+'/setup')
for a,b in {'files/usr/sbin/wrthogd':'setup/wrthogd','files/usr/share/wrthog/parts':'setup/parts','files/usr/share/wrthog/traffic.uc':'setup/traffic.uc','files/usr/share/wrthog/access.uc':'setup/access.uc','files/usr/share/wrthog/firewall.uc':'setup/firewall.uc','files/usr/share/wrthog/channels.uc':'setup/channels.uc','files/usr/share/wrthog/content.uc':'setup/content.uc','files/usr/share/wrthog/backup.uc':'setup/backup.uc','files/etc/init.d/wrthog':'setup/wrthog.init','files/etc/config/wrthog':'setup/wrthog.conf','files/usr/share/rpcd/acl.d/wrthog.json':'setup/wrthog.json','files/usr/share/rpcd/acl.d/wrthog-config.json':'setup/wrthog-config.json','files/usr/share/rpcd/acl.d/wrthog-update.json':'setup/wrthog-update.json','files/usr/share/rpcd/acl.d/wrthog-firewall.json':'setup/wrthog-firewall.json','files/usr/share/rpcd/acl.d/wrthog-backup.json':'setup/wrthog-backup.json','install.sh':'install.sh','LICENSE':'LICENSE.txt','NOTICE':'NOTICE.txt'}.items(): shutil.copy(a,f'{out}/{b}')
def names(): return sorted(os.path.relpath(os.path.join(d,f),out) for d,_,fs in os.walk(out) for f in fs if f!='SHA256SUMS')
h=hashlib.sha256()
for f in names(): h.update(open(f'{out}/{f}','rb').read())
stamp=f'{v}-{h.hexdigest()[:6]}'
p=out+'/index.html';s=open(p).read();assert s.count('?v=dev')>10 and "WH.stamp = 'dev'" in s
open(p,'w').write(s.replace('?v=dev','?v='+stamp).replace("WH.stamp = 'dev'",f"WH.stamp = '{stamp}'"))
p=out+'/install.sh';s=open(p).read();assert s.count('VERSION=dev')==1;open(p,'w').write(s.replace('VERSION=dev','VERSION='+v))
with open(out+'/SHA256SUMS','w') as o:
    for f in names(): o.write(hashlib.sha256(open(f'{out}/{f}','rb').read()).hexdigest()+'  '+f+'\n')
z=f'dist/wrthog-{v}-quellen.zip'
with zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED) as a:
    for top in ['README.md','README.de.md','LICENSE','NOTICE','install.sh','files','tools','test','docs']:
        for d,_,fs in ([(os.path.dirname(top),[],[os.path.basename(top)])] if os.path.isfile(top) else os.walk(top)):
            for f in sorted(fs):
                q=os.path.join(d,f)
                if '__pycache__' not in q: a.write(q,'wrthog/'+q)
size=sum(os.path.getsize(f'{out}/{f}') for f in names())
print('stamp',stamp,'|',len(names()),'files,',size,'bytes, largest',max((os.path.getsize(f'{out}/{f}'),f) for f in names()),'|',z,os.path.getsize(z))
