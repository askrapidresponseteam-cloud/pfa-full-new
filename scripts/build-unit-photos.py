#!/usr/bin/env python3
"""Light copies of the unit photographs, for the gallery on units.html.

The originals (media/units/<slug>.jpg or .png, 8.4 MB) were all downloaded on
every visit. For each one this writes media/units/web/<slug>.webp (the large
picture, fetched when its unit is chosen) and <slug>-s.webp (the strip's tile,
fetched as it scrolls into view), records which original each came from in
data/unit-photos.json, and puts each picture's shape into units.html, so the
strip is the right width before anything arrives. The originals stay.

Run after a photograph in media/units is added or changed (needs Pillow):
    python3 scripts/build-unit-photos.py
A photograph this has not been run for still shows, from its original."""
import hashlib, json, os, re
from PIL import Image, ImageOps

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'media', 'units')
OUT = os.path.join(SRC, 'web')
os.makedirs(OUT, exist_ok=True)
made = {}
for name in sorted(os.listdir(SRC)):
    slug, ext = os.path.splitext(name)
    if ext not in ('.jpg', '.jpeg', '.png', '.webp') or slug in made:
        continue
    raw = open(os.path.join(SRC, name), 'rb').read()
    im = ImageOps.exif_transpose(Image.open(os.path.join(SRC, name)))
    ar = round(im.width / im.height, 4)
    im = im.convert('RGBA')
    flat = Image.new('RGB', im.size, 'white')
    flat.paste(im, mask=im.split()[3])
    big = flat.copy()
    big.thumbnail((900, 1100), Image.LANCZOS)
    big.save(os.path.join(OUT, slug + '.webp'), quality=82, method=6)
    flat.thumbnail((400, 260), Image.LANCZOS)
    flat.save(os.path.join(OUT, slug + '-s.webp'), quality=76, method=6)
    made[slug] = {'from': name, 'sha1': hashlib.sha1(raw).hexdigest(), 'ar': ar}
for f in os.listdir(OUT):
    if re.sub(r'(-s)?\.webp$', '', f) not in made:
        os.remove(os.path.join(OUT, f))
with open(os.path.join(ROOT, 'data', 'unit-photos.json'), 'w') as f:
    json.dump(made, f, indent=1)
    f.write('\n')
page = os.path.join(ROOT, 'units.html')
s = open(page, encoding='utf8').read()
table = json.dumps({k: v['ar'] for k, v in made.items()}, separators=(',', ':'))
s, n = re.subn(r"/\* unit-photos \*/.*?/\* end \*/", lambda m: '/* unit-photos */' + table + '/* end */', s, flags=re.S)
assert n == 1, 'the table in units.html was not found'
open(page, 'w', encoding='utf8').write(s)
print(len(made), 'photographs;', sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB in all')
