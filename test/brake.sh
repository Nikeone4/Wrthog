#!/bin/bash
# Test only: does wrthogd restart netifyd before the memory runs out?
cd "$(dirname "$0")/.." || exit 1
bash test/up.sh start router; H=/opt/openwrt-host; U=${HOST_BUILDS:-$H}/uc-25.12
P=$(cat /tmp/nw/router/dienst.pid); kill $P; sleep 1
cat > /tmp/nw/brake.sh <<X
printf 'MemTotal: 250000 kB\nMemAvailable: 20000 kB\n' > /tmp/nw/mem; mount --bind /tmp/nw/mem /proc/meminfo
mkdir -p /tmp/nw/init; mount --bind /tmp/nw/init /etc/init.d; printf '#!/bin/sh\necho "\$1" >> /tmp/nw/brake.log\n' > /etc/init.d/netifyd; chmod 755 /etc/init.d/netifyd
$U/bin/ucode -L '$U/lib/ucode/*.so' files/usr/sbin/wrthogd > /tmp/nw/brake.out 2>&1 & sleep 4; kill \$!
X
(exec -a netifyd python3 -c 'x=bytearray(b"x"*(80<<20)); import time; time.sleep(12)') & N=$!
rm -f /tmp/nw/brake.log; sleep 1; nsenter -t "$(pgrep -f 'ubusd -s /var/run/ubus' | head -1)" -m bash -c "cd $PWD; unshare -m bash /tmp/nw/brake.sh"
kill $N; echo "Notbremse: $(cat /tmp/nw/brake.log 2>/dev/null | tr '\n' ' ') | $(cat /tmp/nw/brake.out)"; bash test/up.sh stop
