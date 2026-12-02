#!/usr/bin/env python3
"""Wrap the trailing content of icon+label buttons in a <span>.

The global rule `button:has(> svg:only-child) { width: var(--control-height) }`
matches when the icon is the control's only ELEMENT child - CSS :only-child
ignores text nodes AND {expressions}. The control is then forced to a fixed
36px width and its label is clipped.

Wrapping the label in a <span> makes the icon no longer the only element
child, so the rule stops matching and the control keeps its intended,
content-driven width. The span is inline and inherits the same typography,
so nothing changes visually.
"""
import re, os, sys

ROOT = "/workspace/deku-ai/src"
APPLY = "--apply" in sys.argv


def analyse(inner):
    children = []
    ranges = []
    stack = []
    i, n = 0, len(inner)
    seg = None
    while i < n:
        c = inner[i]
        if c == '{':
            depth, j = 0, i
            while j < n:
                if inner[j] == '{':
                    depth += 1
                elif inner[j] == '}':
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            if not stack:
                if seg is None:
                    seg = i
                ranges.append((seg, j + 1))
                seg = None
            i = j + 1
            continue
        if c == '<':
            if not stack:
                if seg is not None:
                    ranges.append((seg, i))
                    seg = None
            if inner.startswith('</', i):
                j = inner.find('>', i)
                if j == -1:
                    break
                mm = re.match(r'</\s*([A-Za-z0-9_.:-]+)', inner[i:j + 1])
                if mm and stack and stack[-1] == mm.group(1):
                    stack.pop()
                i = j + 1
                continue
            m = re.match(r'<([A-Za-z][A-Za-z0-9_.:-]*)', inner[i:])
            if not m:
                if not stack:
                    if seg is None:
                        seg = i
                i += 1
                continue
            name = m.group(1)
            j, quote, braces = i, None, 0
            while j < n:
                ch = inner[j]
                if quote:
                    if ch == quote:
                        quote = None
                elif ch in '"\'':
                    quote = ch
                elif ch == '{':
                    braces += 1
                elif ch == '}':
                    braces = max(0, braces - 1)
                elif ch == '>' and braces == 0:
                    break
                j += 1
            selfclose = inner[j - 1] == '/'
            if not stack:
                children.append((name, selfclose))
            if not selfclose:
                stack.append(name)
            i = j + 1
            continue
        if not stack:
            if seg is None:
                seg = i
        i += 1
    if not stack and seg is not None:
        ranges.append((seg, n))
    return children, ranges


def find_controls(src):
    out = []
    for m in re.finditer(r'<(button|a)\b', src):
        tag = m.group(1)
        j, quote, braces = m.end(), None, 0
        while j < len(src):
            ch = src[j]
            if quote:
                if ch == quote:
                    quote = None
            elif ch in '"\'':
                quote = ch
            elif ch == '{':
                braces += 1
            elif ch == '}':
                braces = max(0, braces - 1)
            elif ch == '>' and braces == 0:
                break
            j += 1
        if j >= len(src):
            continue
        attrs = src[m.end():j]
        if tag == 'a' and 'role="button"' not in attrs and "role='button'" not in attrs:
            continue
        inner_start = j + 1
        depth, k = 1, inner_start
        pat = re.compile(r'</?' + tag + r'\b', re.I)
        while k < len(src) and depth > 0:
            mm = pat.search(src, k)
            if not mm:
                break
            seg = src[mm.start():mm.end() + 1]
            if seg.startswith('</'):
                depth -= 1
            else:
                after = src[mm.end():mm.end() + 2]
                if not after.startswith('/>'):
                    depth += 1
            k = mm.end()
        if depth != 0:
            continue
        out.append((m.start(), inner_start, mm.start()))
    return out


changed = []
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = [d for d in dirnames if d not in ('node_modules', '.git', 'test', 'tests')]
    for fn in sorted(filenames):
        if not fn.endswith('.tsx'):
            continue
        path = os.path.join(dirpath, fn)
        src = open(path, encoding='utf-8').read()
        edits = []
        for cstart, inner_start, inner_end in find_controls(src):
            inner = src[inner_start:inner_end]
            children, ranges = analyse(inner)
            if len(children) != 1:
                continue
            name, selfclose = children[0]
            if not (selfclose or name == 'svg'):
                continue
            if name.lower() in ('br', 'hr', 'img', 'input'):
                continue
            if not ranges:
                continue
            content = ''.join(inner[s:e] for s, e in ranges).strip()
            if not content:
                continue
            s = ranges[0][0]
            e = ranges[-1][1]
            region = inner[s:e]
            if region.lstrip().startswith('<span'):
                continue
            new_inner = inner[:s] + '<span>' + region + '</span>' + inner[e:]
            edits.append((inner_start, inner_end, new_inner))
        if not edits:
            continue
        for (s, e, rep) in reversed(edits):
            src = src[:s] + rep + src[e:]
        changed.append((os.path.relpath(path, "/workspace/deku-ai"), len(edits)))
        if APPLY:
            open(path, 'w', encoding='utf-8').write(src)

for f, n in changed:
    print(("FIXED " if APPLY else "WOULD FIX ") + f + "  (" + str(n) + ")")
print("files:", len(changed), "controls:", sum(n for _, n in changed))
