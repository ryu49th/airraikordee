#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
for s in before after; do
  H=1686; [ "$s" = after ] && H=843
  google-chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=2500,$((H+114)) \
    --virtual-time-budget=3000 --screenshot="$PWD/richmenu-$s.png" "file://$PWD/richmenu.html?state=$s" >/dev/null 2>&1
  python3 - "$PWD/richmenu-$s.png" 2500 $H <<'PY'
import struct, sys, zlib
p, W, H = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
d = open(p, 'rb').read(); i = 8; idat = b''; ihdr = None; others = []
while i < len(d):
    n, t = struct.unpack('>I4s', d[i:i + 8]); body = d[i + 8:i + 8 + n]; i += 12 + n
    if t == b'IHDR': ihdr = body
    elif t == b'IDAT': idat += body
    elif t != b'IEND': others.append((t, body))
w, h, depth, ctype = struct.unpack('>IIBB', ihdr[:10]); assert w == W and h >= H and depth == 8 and ctype in (2, 6) and ihdr[12] == 0, (w, h, depth, ctype)
bpp = 3 if ctype == 2 else 4; row = 1 + w * bpp
raw = zlib.decompress(idat)[:row * H]            # filters only look upward, so dropping the last rows keeps the rest valid
def ck(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b))
out = b'\x89PNG\r\n\x1a\n' + ck(b'IHDR', struct.pack('>IIBBBBB', w, H, 8, ctype, 0, 0, 0)) + ck(b'IDAT', zlib.compress(raw, 9)) + ck(b'IEND', b'')
open(p, 'wb').write(out)
PY
  echo "richmenu-$s.png ok"
done
