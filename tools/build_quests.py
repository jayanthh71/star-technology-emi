#!/usr/bin/env python3
"""Builds data/quests.json and tex/quests/* for the quest book view from a Star Technology instance.

Usage: python3 tools/build_quests.py SRC [--site DIR]

SRC holds:
  quests/                       config/ftbquests/quests (data.snbt, chapter_groups.snbt, chapters/*.snbt)
  assets/                       the pack's kubejs/assets (lang + textures, incl. ftbquestlocalizer/lang/en_us.json)
  ftb-quests-forge-*.jar        for shape, dependency-line and gui textures
  ftb-library-forge-*.jar       for background and icons
"""
import argparse, glob, json, os, re, shutil, sys, zipfile

sys.path.insert(0, os.path.dirname(__file__))
import snbt  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('src')
ap.add_argument('--site', default=os.path.join(os.path.dirname(__file__), '..'))
args = ap.parse_args()
SRC, SITE = args.src, os.path.abspath(args.site)
OUT_TEX = os.path.join(SITE, 'tex', 'quests')
os.makedirs(os.path.join(OUT_TEX, 'img'), exist_ok=True)

# ------------------------------------------------------------------ lang
LANG = {}
for f in sorted(glob.glob(os.path.join(SRC, 'assets', '*', 'lang', 'en_us.json'))):
    with open(f, encoding='utf-8') as fh:
        LANG.update(json.load(fh))


def fmt(s):
    """FTB Library TextComponentParser, flattened to a legacy §-formatted string.
    {key} substitutes a translation; & is a formatting code unless escaped as \\&."""
    if s is None:
        return None
    s = s.replace('\\n', '\n')
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c == '\\' and i + 1 < len(s):
            out.append(s[i + 1]); i += 2; continue
        if c == '&' and i + 1 < len(s) and s[i + 1] != ' ':
            out.append('§' + s[i + 1]); i += 2; continue
        if c == '{':
            j = s.find('}', i)
            if j > 0:
                key = s[i + 1:j]
                if key in LANG:
                    out.append(LANG[key].replace('\\n', '\n'))
                else:
                    print('  missing lang key:', key, file=sys.stderr)
                    out.append(key)
                i = j + 1; continue
        out.append(c); i += 1
    return ''.join(out)


# ------------------------------------------------------------------ images
JARS = {}
for name in ('ftb-quests', 'ftb-library'):
    hits = glob.glob(os.path.join(SRC, name + '-*.jar'))
    if hits:
        JARS[name] = zipfile.ZipFile(hits[0])


def jar_copy(jar, path, dest):
    z = JARS.get(jar)
    if not z:
        print('  no jar for', jar, file=sys.stderr); return False
    with z.open(path) as fi, open(os.path.join(OUT_TEX, dest), 'wb') as fo:
        shutil.copyfileobj(fi, fo)
    return True


for shape in ('circle', 'square', 'rsquare', 'diamond', 'pentagon', 'hexagon', 'octagon', 'heart', 'gear', 'none'):
    for part in ('shape', 'background', 'outline'):
        jar_copy('ftb-quests', f'assets/ftbquests/textures/shapes/{shape}/{part}.png', f'{shape}_{part}.png')
for g in ('dependency', 'quest_locked', 'alert', 'arrow_left', 'arrow_right', 'close', 'pin', 'link', 'collect_rewards', 'arrow_collapsed', 'arrow_expanded', 'pagebreak'):
    jar_copy('ftb-quests', f'assets/ftbquests/textures/gui/{g}.png', f'{g}.png')
jar_copy('ftb-quests', 'assets/ftbquests/textures/item/book.png', 'book.png')
jar_copy('ftb-library', 'assets/ftblibrary/textures/gui/background_squares.png', 'background_squares.png')
for ic in ('accept', 'accept_gray', 'left', 'right', 'info', 'money_bag', 'remove', 'refresh', 'player', 'globe', 'support'):
    jar_copy('ftb-library', f'assets/ftblibrary/textures/icons/{ic}.png', f'icon_{ic}.png')

ICONS = set(os.path.splitext(f)[0] for f in os.listdir(os.path.join(SITE, 'icons')))


def image(ref):
    """ns:path or ns:textures/path.png -> url relative to the site, or None"""
    ref = ref.strip()
    ns, _, path = ref.partition(':')
    if not path:
        ns, path = 'minecraft', ref
    rel = path if path.startswith('textures/') else 'textures/' + path
    if not rel.endswith('.png'):
        rel += '.png'
    src = os.path.join(SRC, 'assets', ns, rel)
    if os.path.isfile(src):
        dest = (ns + '__' + rel[len('textures/'):]).replace('/', '_')
        shutil.copyfile(src, os.path.join(OUT_TEX, 'img', dest))
        return 'tex/quests/img/' + dest
    # item/block textures of other mods: fall back to the rendered item icon of the same name
    base = os.path.splitext(os.path.basename(rel))[0]
    for cand in (base, re.sub(r'_(top|side|front|bottom)$', '', base)):
        if f'{ns}__{cand}' in ICONS:
            return f'icons/{ns}__{cand}.png'
    print('  missing image:', ref, file=sys.stderr)
    return None


COLOR_CODES = dict(zip('black dark_blue dark_green dark_aqua dark_red dark_purple gold gray dark_gray blue green aqua red light_purple yellow white'.split(), '0123456789abcdef'))


def json_text(c, inherited=''):
    """a vanilla JSON text component -> [{'s': §-string, 'link'|'url'|'hover': ...}] (styles are inherited by children)"""
    if isinstance(c, str):
        return [{'s': inherited + fmt(c)}] if c else []
    if isinstance(c, list):
        out = []
        if c:  # like vanilla: the first element is the parent of the rest
            first = json_text(c[0], inherited)
            out += first
            style = inherited + (_style(c[0]) if isinstance(c[0], dict) else '')
            for x in c[1:]:
                out += json_text(x, style)
        return out
    style = inherited + _style(c)
    seg = {'s': style + fmt(c.get('text', '') or LANG.get(c.get('translate', ''), c.get('translate', '')))}
    ce = c.get('clickEvent') or {}
    if ce.get('action') == 'change_page': seg['link'] = ce.get('value')
    elif ce.get('action') == 'open_url': seg['url'] = ce.get('value')
    he = c.get('hoverEvent') or {}
    if he.get('action') == 'show_text':
        seg['hover'] = [x['s'] for x in json_text(he.get('contents', he.get('value')))]
    out = [seg] if seg['s'] != style else []
    for x in c.get('extra', []):
        out += json_text(x, style)
    return out


def _style(c):
    s = ''
    col = c.get('color')
    if col in COLOR_CODES: s += '§' + COLOR_CODES[col]
    elif isinstance(col, str) and col.startswith('#'): s += '§#' + col[1:]
    for k, code in (('bold', 'l'), ('italic', 'o'), ('underlined', 'n'), ('strikethrough', 'm')):
        if str(c.get(k)).lower() == 'true': s += '§' + code
    return s


IMG_RX = re.compile(r'^\{image:(\S+)((?:\s+\w+:\S+)*)\s*\}$')


def _json(raw):
    try:
        v = json.loads(raw)
        return v if isinstance(v, (list, dict)) else None
    except ValueError:
        return None


def description(lines):
    out = []
    for raw in lines or []:
        m = IMG_RX.match(raw.strip())
        if m:
            props = dict(p.split(':', 1) for p in m.group(2).split())
            out.append({'img': image(m.group(1)), 'w': float(props.get('width', 0)), 'h': float(props.get('height', 0)),
                        'align': props.get('align', 'center'), 'fit': props.get('fit') == 'true'})
        elif raw.lstrip()[:1] in '[{' and (js := _json(raw)) is not None:
            out.append({'j': json_text(js)})
        elif raw.strip() == '{@pagebreak}':
            out.append({'pb': 1})
        else:
            out.extend(fmt(raw).split('\n'))
    return out


# ------------------------------------------------------------------ items
def item_ref(it):
    """item as written by FTB Quests -> 'mod:id' | '#tag' | [refs]"""
    if it is None:
        return None
    if isinstance(it, str):
        return it
    iid = it.get('id')
    tag = it.get('tag') or {}
    if iid == 'itemfilters:or':
        return [item_ref(x) for x in tag.get('items', [])]
    if iid == 'itemfilters:tag':
        return '#' + tag.get('value', '')
    return iid


def custom_icon(it):
    if isinstance(it, dict) and it.get('id') == 'ftbquests:custom_icon':
        return image((it.get('tag') or {}).get('Icon', ''))
    return None


# ------------------------------------------------------------------ quests
Q = os.path.join(SRC, 'quests')
data = snbt.load(os.path.join(Q, 'data.snbt'))
groups = snbt.load(os.path.join(Q, 'chapter_groups.snbt')).get('chapter_groups', [])
chapters = [snbt.load(f) for f in sorted(glob.glob(os.path.join(Q, 'chapters', '*.snbt')))]
group_order = {'': -1, **{g['id']: k for k, g in enumerate(groups)}}
chapters.sort(key=lambda c: (group_order.get(c.get('group', ''), 99), c.get('order_index', 0)))


def quest(q, ch):
    o = {'id': q['id'], 'x': q['x'], 'y': q['y']}
    if q.get('title'): o['t'] = fmt(q['title'])
    if q.get('subtitle'): o['st'] = fmt(q['subtitle'])
    if q.get('description'): o['d'] = description(q['description'])
    if q.get('icon'):
        if custom_icon(q['icon']): o['iconImg'] = custom_icon(q['icon'])
        else: o['icon'] = item_ref(q['icon'])
    if q.get('size', 0) > 0: o['s'] = q['size']
    if q.get('shape') and q['shape'] != 'default': o['sh'] = q['shape']
    if q.get('dependencies'): o['deps'] = q['dependencies']
    if q.get('dependency_requirement'): o['dr'] = q['dependency_requirement']
    if q.get('min_required_dependencies'): o['mrd'] = q['min_required_dependencies']
    if q.get('progression_mode'): o['pm'] = q['progression_mode']
    for k, short in (('optional', 'opt'), ('can_repeat', 'rep'), ('invisible', 'inv'), ('hide_dependency_lines', 'hdl'),
                     ('hide_dependent_lines', 'hdt'), ('hide_text_until_complete', 'htc'), ('hide_lock_icon', 'hli'),
                     ('hide_details_until_startable', 'hds')):
        if q.get(k): o[short] = True
    if q.get('icon_scale'): o['is'] = q['icon_scale']
    if q.get('min_width'): o['mw'] = q['min_width']
    tasks = []
    for t in q.get('tasks', []):
        e = {'type': t['type']}
        if t.get('title'): e['t'] = fmt(t['title'])
        if t['type'] == 'item':
            e['item'] = item_ref(t['item'])
            if t.get('count', 1) != 1: e['n'] = t['count']
            if t.get('optional_task'): e['opt'] = True
            if t.get('consume_items'): e['consume'] = True
        elif t['type'] == 'dimension': e['dim'] = t['dimension']
        elif t['type'] == 'structure': e['struct'] = t['structure']
        if t.get('icon'): e['icon'] = item_ref(t['icon'])
        tasks.append(e)
    o['tasks'] = tasks
    rewards = []
    for r in q.get('rewards', []):
        e = {'type': r['type']}
        if r.get('title'): e['t'] = fmt(r['title'])
        if r['type'] == 'item':
            e['item'] = item_ref(r['item'])
            if r.get('count', 1) != 1: e['n'] = r['count']
            if r.get('random_bonus'): e['rb'] = r['random_bonus']
        elif r['type'] == 'command':
            e['cmd'] = r['command']
        if r.get('icon'): e['icon'] = item_ref(r['icon'])
        if r.get('team_reward'): e['team'] = True
        rewards.append(e)
    if rewards: o['rw'] = rewards
    return o


out_chapters = []
for c in chapters:
    print('chapter', c['filename'], len(c.get('quests', [])), file=sys.stderr)
    ch = {'id': c['id'], 'file': c['filename'], 't': fmt(c.get('title', c['filename'])), 'icon': item_ref(c.get('icon')),
          'group': c.get('group', ''), 'shape': c.get('default_quest_shape') or data.get('default_quest_shape', 'circle'),
          'pm': c.get('progression_mode', data.get('progression_mode', 'linear'))}
    if c.get('subtitle'): ch['st'] = [fmt(x) for x in c['subtitle']]
    if c.get('default_hide_dependency_lines'): ch['hdl'] = True
    if c.get('autofocus_id'): ch['focus'] = c['autofocus_id']
    ch['quests'] = [quest(q, c) for q in c.get('quests', [])]
    ch['links'] = [{'id': l['id'], 'q': l['linked_quest'], 'x': l['x'], 'y': l['y'],
                    **({'s': l['size']} if l.get('size') else {}), **({'sh': l['shape']} if l.get('shape') else {})}
                   for l in c.get('quest_links', [])]
    imgs = []
    for im in c.get('images', []):
        url = image(im['image'])
        if url:
            imgs.append({'img': url, 'x': im['x'], 'y': im['y'], 'w': im['width'], 'h': im['height'],
                         'rot': im.get('rotation', 0), 'order': im.get('order', 0),
                         **({'hover': [fmt(x) for x in im['hover']]} if im.get('hover') else {}),
                         **({'color': im['color']} if im.get('color') else {}),
                         **({'alpha': im['alpha']} if 'alpha' in im else {})})
    if imgs: ch['images'] = imgs
    out_chapters.append(ch)

out = {
    'title': fmt(data.get('title', 'Quests')),
    'icon': item_ref(data.get('icon')),
    'shape': data.get('default_quest_shape', 'circle'),
    'groups': [{'id': g['id'], 't': fmt(g.get('title', ''))} for g in groups],
    'chapters': out_chapters,
}
dest = os.path.join(SITE, 'data', 'quests.json')
with open(dest, 'w', encoding='utf-8') as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
print('wrote', dest, os.path.getsize(dest), 'bytes;', sum(len(c['quests']) for c in out_chapters), 'quests', file=sys.stderr)
