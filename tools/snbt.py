"""Minimal SNBT reader for FTB Quests files (newline-separated, unquoted keys, typed numbers)."""
import re

_NUM = re.compile(r'[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?([bBsSlLfFdD]?)$')

class _P:
    def __init__(self, s): self.s, self.i = s, 0
    def ws(self):
        s = self.s
        while self.i < len(s) and (s[self.i] in ' \t\r\n,'): self.i += 1
    def val(self):
        self.ws(); c = self.s[self.i]
        if c == '{': return self.comp()
        if c == '[': return self.lst()
        if c in '"\'': return self.string()
        return self.bare()
    def string(self):
        q = self.s[self.i]; self.i += 1; out = []
        while True:
            c = self.s[self.i]
            if c == '\\':
                n = self.s[self.i + 1]
                out.append({'n': '\n', 't': '\t'}.get(n, n)); self.i += 2; continue
            self.i += 1
            if c == q: return ''.join(out)
            out.append(c)
    def bare(self):
        j = self.i
        while self.i < len(self.s) and self.s[self.i] not in ' \t\r\n,:]}': self.i += 1
        t = self.s[j:self.i]
        if t == 'true': return True
        if t == 'false': return False
        m = _NUM.match(t)
        if m:
            suf = m.group(1).lower(); body = t[:-1] if suf else t
            if suf in ('f', 'd') or '.' in body or 'e' in body.lower(): return float(body)
            return int(body)
        return t
    def key(self):
        self.ws()
        if self.s[self.i] in '"\'': return self.string()
        j = self.i
        while self.s[self.i] not in ' \t\r\n:': self.i += 1
        return self.s[j:self.i]
    def comp(self):
        self.i += 1; d = {}
        while True:
            self.ws()
            if self.s[self.i] == '}': self.i += 1; return d
            k = self.key(); self.ws(); assert self.s[self.i] == ':', (k, self.s[self.i-20:self.i+20]); self.i += 1
            d[k] = self.val()
    def lst(self):
        self.i += 1; self.ws()
        m = re.match(r'([BIL]);', self.s[self.i:self.i+2])
        if m: self.i += 2
        out = []
        while True:
            self.ws()
            if self.s[self.i] == ']': self.i += 1; return out
            out.append(self.val())

def loads(s): return _P(s).val()
def load(path):
    with open(path, encoding='utf-8') as f: return loads(f.read())
