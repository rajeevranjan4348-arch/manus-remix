#!/usr/bin/env python3
"""Find Tailwind utility classes used in src/ that the compiler silently dropped.

Tailwind only emits the classes it recognises. Anything it does not know is
removed from the bundle with no warning, so the element silently loses the
style the author intended (e.g. min-h-16 does not exist in Tailwind 3.3).
"""
import re, os, json

ROOT = "/workspace/deku-ai"
SRC = os.path.join(ROOT, "src")

css_files = [f for f in os.listdir(os.path.join(ROOT, "dist", "assets")) if f.endswith(".css")]
css = open(os.path.join(ROOT, "dist", "assets", css_files[0]), encoding="utf-8").read()

emitted = set()
for m in re.finditer(r"\.((?:[A-Za-z0-9_-]|\\.)+)", css):
    emitted.add(m.group(1).replace("\\\\", "\\"))

candidates = {}
CLASS_ATTR = re.compile(r"""class(?:Name)?\s*=\s*["'`]([^"'`]{2,600})["'`]""")
for dirpath, dirnames, filenames in os.walk(SRC):
    dirnames[:] = [d for d in dirnames if d not in ("node_modules", ".git", "test")]
    for fn in filenames:
        if not (fn.endswith(".tsx") or fn.endswith(".ts")):
            continue
        p = os.path.join(dirpath, fn)
        text = open(p, encoding="utf-8").read()
        for m in CLASS_ATTR.finditer(text):
            for tok in re.split(r"\s+", m.group(1)):
                tok = tok.strip()
                if not tok or "$" in tok or "{" in tok or "}" in tok:
                    continue
                if not re.match(r"^[a-zA-Z0-9]", tok):
                    continue
                candidates.setdefault(tok, set()).add(os.path.relpath(p, ROOT))

def esc(tok):
    out = []
    for ch in tok:
        if ch in "[]()/.:%#,!=*&@>|~+\$^":
            out.append("\\" + ch)
        else:
            out.append(ch)
    return "".join(out)

missing = {}
for tok, files in sorted(candidates.items()):
    if len(tok) < 2 or tok.startswith(("http", "data-", "aria-")):
        continue
    if tok in emitted or esc(tok) in emitted:
        continue
    missing[tok] = sorted(files)

print(json.dumps(missing, indent=1))
print("MISSING:", len(missing))
