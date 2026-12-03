#!/usr/bin/env python3
"""Pack icons/*.png into sprite sheets so the browser fetches a few hundred
sheets instead of ~33k single icons.

    python3 tools/build_atlas.py

Reads   icons/*.png (32x32), data/stacks.json (item-list order)
Writes  atlas/<hash>.png    content-hashed sheets (safe to cache forever)
        data/atlas.json     {"cell", "pad", "cols", "rows", "sheets": [file...],
                             "icons": {name: sheet * per + slot}}

Icons are placed in the order the item list shows them, so a screenful of
the list touches one or two sheets. Identical images share one cell. Each
cell has a 1px transparent gutter so scaled sheets never bleed neighbours.
Re-run whenever icons/ changes; old sheets are deleted.
"""
import hashlib, json, os, sys
from PIL import Image

SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS = os.path.join(SITE, 'icons')
OUT = os.path.join(SITE, 'atlas')
CELL, PAD, COLS, ROWS = 32, 1, 8, 8          # 64 icons per sheet, 272x272 px
STRIDE = CELL + 2 * PAD
PER = COLS * ROWS


def main():
    names = {os.path.splitext(f)[0] for f in os.listdir(ICONS) if f.endswith('.png')}
    with open(os.path.join(SITE, 'data', 'stacks.json')) as f:
        stacks = json.load(f)

    # item-list order first, then any other stack, then leftovers (quest icons etc.)
    order, seen = [], set()
    def add(n):
        if n and n in names and n not in seen:
            seen.add(n); order.append(n)
    st = stacks['stacks']
    for i in stacks['index']:
        s = st[i]
        add(s[4] if len(s) > 4 else None)
    for s in st:
        add(s[4] if len(s) > 4 else None)
    for n in sorted(names):
        add(n)

    cells, by_hash, icons = [], {}, {}
    for n in order:
        with open(os.path.join(ICONS, n + '.png'), 'rb') as f:
            raw = f.read()
        h = hashlib.sha1(raw).hexdigest()
        if h not in by_hash:
            by_hash[h] = len(cells); cells.append(n)
        icons[n] = by_hash[h]

    os.makedirs(OUT, exist_ok=True)
    old = set(os.listdir(OUT))
    sheets = []
    for k in range(0, len(cells), PER):
        sheet = Image.new('RGBA', (COLS * STRIDE, ROWS * STRIDE), (0, 0, 0, 0))
        for j, n in enumerate(cells[k:k + PER]):
            im = Image.open(os.path.join(ICONS, n + '.png')).convert('RGBA')
            if im.size != (CELL, CELL):
                im = im.resize((CELL, CELL), Image.NEAREST)
            sheet.paste(im, ((j % COLS) * STRIDE + PAD, (j // COLS) * STRIDE + PAD))
        tmp = os.path.join(OUT, '_tmp.png')
        sheet.save(tmp, optimize=True)
        with open(tmp, 'rb') as f:
            name = hashlib.sha1(f.read()).hexdigest()[:12] + '.png'
        os.replace(tmp, os.path.join(OUT, name))
        sheets.append(name)
        old.discard(name)
    for f in old:
        os.remove(os.path.join(OUT, f))

    with open(os.path.join(SITE, 'data', 'atlas.json'), 'w') as f:
        json.dump({'cell': CELL, 'pad': PAD, 'cols': COLS, 'rows': ROWS,
                   'sheets': sheets, 'icons': icons}, f, separators=(',', ':'))
    total = sum(os.path.getsize(os.path.join(OUT, s)) for s in sheets)
    print(f'{len(icons)} icons, {len(cells)} unique -> {len(sheets)} sheets, '
          f'{total / 1e6:.1f} MB', file=sys.stderr)


if __name__ == '__main__':
    main()
