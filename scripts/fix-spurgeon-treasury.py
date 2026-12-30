#!/usr/bin/env python3
"""
Put Spurgeon's Treasury of David back on the right verses in commentaries.sqlite.

The pack shipped it as 270 slices filed under Job 47 to Psalm 122, cut mid-word:
the extractor read the module's index with the wrong versification, so neither
the labels nor the cuts meant anything. The slices are still in reading order,
so this rejoins them, then splits the text on its own headings ("Psalm 23
OVERVIEW", "EXPOSITION", "Verse 4.") into one entry per verse.

Some slices never reached the pack. Where one is missing the text shows "[...]",
and GAPS lists every such seam. Ten of them swallow the end of one psalm and
the start of the next; those carry the psalm the text picks up in.

Usage:
  python3 scripts/fix-spurgeon-treasury.py <old commentaries.sqlite> <new file>

Every other author is copied through untouched. Stops if the input isn't the
pack with the 270 slices, so it can't be run twice.
"""

import collections
import os
import re
import shutil
import sqlite3
import sys

AUTHOR = 'Charles Spurgeon'
TITLE = 'The Treasury of David'
SOURCE = 'CrossWire'
YEAR = 1885
EXPECTED_SLICES = 270

# Seam number (slice i to slice i+1) -> psalm the text resumes in, or None if
# it is still in the same psalm.
GAPS = {
    16: 13, 34: None, 48: None, 57: 36, 62: 39, 73: 45, 98: None, 100: 60,
    109: None, 112: None, 128: 76, 150: None, 158: 92, 161: 94, 171: None,
    198: None, 205: None, 211: 121, 223: None, 232: None,
}
# Nothing is lost here, but Psalm 3's own heading is.
NEW_PSALM = {2: 3}
# Whole words that only look like halves of one, the pair being so rare.
WORD_BREAKS = {266}

NOTES = 'EXPLANATORY NOTES AND QUAINT SAYINGS'
HINTS = 'HINTS TO THE VILLAGE PREACHER'
WORKS = 'WORKS UPON THIS PSALM'

GAP = '\x01'
PSALM = '\x02'  # \x02<n>\x02 opens psalm n


def rejoin(slices):
    raw = ' '.join(slices)
    words = [w.lower() for w in re.findall(r'[A-Za-z]+', raw)]
    single = collections.Counter(words)
    pair = collections.Counter(zip(words, words[1:]))

    out = [slices[0]]
    for i, (a, b) in enumerate(zip(slices, slices[1:])):
        if i in GAPS:
            if b.startswith('se 5.'):
                b = 'Ver' + b
            out.append(f' {GAP}{PSALM}{GAPS[i]}{PSALM} ' if GAPS[i] else f' {GAP} ')
        elif i in NEW_PSALM:
            out.append(f' {PSALM}{NEW_PSALM[i]}{PSALM} ')
        else:
            left, right = re.search(r'[A-Za-z]+$', a), re.match(r'[A-Za-z]+', b)
            glue = ' '
            if left and right and i not in WORD_BREAKS:
                l, r = left[0].lower(), right[0].lower()
                # The seam itself counted once as a pair.
                if single[l + r] > max(pair[l, r] - 1, 0):
                    glue = ''
            elif re.match(r"[,.;:]|'s\b", b):
                glue = ''
            out.append(glue)
        out.append(b)
    return ''.join(out)


def split_psalms(text):
    """{psalm: text}. Text resuming after a gap starts with the GAP mark."""
    text = re.sub(r'\bPsalm (\d+) OVERVIEW\b', rf'{PSALM}\1{PSALM}', text)
    text = re.sub(r'\bPsalms 119 (?=TITLE\.)', f'{PSALM}119{PSALM} ', text, count=1)
    parts = re.split(rf'({GAP}?){PSALM}(\d+){PSALM}', text)
    psalms, preface = {}, parts[0].strip()
    for resumed, n, body in zip(parts[1::3], parts[2::3], parts[3::3]):
        n = int(n)
        if n in psalms:
            raise SystemExit(f'Psalm {n} found twice')
        psalms[n] = f'{resumed} {body.strip()}'.strip()
        if resumed:
            psalms[n - 1] += f' {GAP}'
    if sorted(psalms) != list(range(1, 151)):
        raise SystemExit(f'Missing psalms: {sorted(set(range(1, 151)) - set(psalms))}')
    psalms[1] = f'{preface}\n\n{psalms[1]}'
    return psalms


SECTION_RE = re.compile(
    r'\b(?:(?P<expo>EXPOSITION\b)'
    r'|(?P<notes>EXPLANATORY NOTES AND QUAINT SAYINGS\b)'
    r'|(?P<hints>HINTS TO (?:THE )?(?:VILLAGE )?PREACHERS?\b)'
    r'|(?P<works>WORKS? (?:UP)?ON THE [A-Z \-]*PSALM\b))\.?')
MARK_RE = re.compile(
    r'(?:^|(?<=[.!?"\')\]\d\u201d\x01\n;:\u2014-]\s)|(?<=[a-z]\s))'
    r'(?:(?P<whole>Whole Psalm|Title|TITLE)(?=[ .,:(])'
    r'|(?:Verses?|Ver)\.? (?P<a>\d+)(?:(?P<sep>\s?[-\u2013,&]\s?|, etc)(?P<b>\d+)?)?(?=\s?[.,:;( \u2014-]))')


def longest_run(marks):
    """The marks in rising verse order; the rest are mentions, not headings."""
    best = []
    for i, m in enumerate(marks):
        score, prev = max(((best[j][0], j) for j in range(i) if marks[j][1] <= m[1]),
                          default=(0, None))
        best.append((score + 1, prev))
    keep, i = [], max(range(len(best)), key=lambda k: best[k][0], default=None)
    while i is not None:
        keep.append(marks[i])
        i = best[i][1]
    return keep[::-1]


def split_marks(text, last_verse, resumed=False):
    """[(verse, verse_end, label or '', text)]; verse 0 is the whole psalm."""
    marks = []
    for m in MARK_RE.finditer(text):
        if m['whole']:
            marks.append((m, 0, 0))
            continue
        # A heading ends in a full stop or carries a "( first clause )".
        if not re.match(r'\s?[.(,:;]', text[m.end():m.end() + 2]):
            continue
        a = int(m['a'])
        b = int(m['b']) if m['b'] else a
        if 1 <= a <= last_verse:
            marks.append((m, a, b if a <= b <= last_verse else a))
    marks = longest_run(marks)

    out = []
    head = text[:marks[0][0].start()] if marks else text
    if head.strip():
        # Text that picks up mid-comment belongs to the verse before the next
        # heading; otherwise it stands ahead of verse 1.
        v = max(marks[0][1] - 1, 1) if resumed and marks else 0
        out.append((v, v, '', head.strip()))
    for (m, a, b), nxt in zip(marks, marks[1:] + [None]):
        body = text[m.end():nxt[0].start() if nxt else len(text)].strip()
        plain = body.startswith('.') and a == b and a > 0
        body = re.sub(r'^[.\s]+', '', body)
        label = '' if plain else m[0].strip()
        if label and not re.match(r'[(,:;]', body):
            label += '.'
        # A gap inside an exposition may have taken a heading with it.
        if GAP in body and nxt and nxt[1] > a + 1:
            before, after = body.split(GAP, 1)
            out.append((a, b, label, before.strip() + f' {GAP}'))
            out.append((nxt[1] - 1, nxt[1] - 1, '', after.strip()))
        elif body:
            out.append((a, b, label, body))
    return out


def psalm_entries(n, text, last_verse):
    """{verse: (verse_end, text)} for one psalm."""
    if n == 119:
        # Laid out a verse at a time, every section repeated for each. Most
        # verses open "Psalms 119:9* EXPOSITION. Ver. 9.", a few leave some out.
        text = re.sub(r'Psalms 119:(\d+)\* (?:EXPOSITION\b\.? ?)?(?:Ver\. \1\. )?',
                      r'EXPOSITION. Ver. \1. ', text)
        # "Ver. 17. Ver. 17-24" would leave the first as a paragraph by itself.
        text = re.sub(r'Ver\. (\d+)\. (?=Ver\. \1-)', '', text)
        text = re.sub(r'\s*Continued\.\.\.See Psalms "[^"]*"', '', text)
    resumed = text.startswith(GAP)
    found = list(SECTION_RE.finditer(text))
    blocks = []
    head = (text[:found[0].start()] if found else text).strip()
    # After a gap the text may already be inside the exposition: it is if no
    # EXPOSITION heading is still to come.
    if resumed and found and not found[0]['expo']:
        blocks.append(('expo', head, True))
    else:
        # Psalm 25 goes straight to verse 1 with no EXPOSITION heading.
        start = None if any(m['expo'] for m in found) else re.search(r'\bVerse 1\. ', head)
        if start:
            blocks.append(('intro', head[:start.start()].strip(), False))
            blocks.append(('expo', head[start.start():], False))
        else:
            blocks.append(('intro', head, False))
    for m, nxt in zip(found, found[1:] + [None]):
        body = text[m.end():nxt.start() if nxt else len(text)].strip()
        blocks.append((m.lastgroup, body, False))

    verses = collections.defaultdict(lambda: collections.defaultdict(list))
    ends = {}
    here = 1
    for kind, body, cont in blocks:
        if kind in ('intro', 'works'):
            if body:
                verses[0][kind].append(body)
            continue
        if n == 119:
            if kind == 'expo':
                m = re.match(r'Ver\. (\d+)', body)
                if not m:
                    raise SystemExit(f'Psalm 119: no verse on {body[:60]!r}')
                here = int(m[1])
            bits = re.split(rf'(?<=[.!?"\')\]] )(?=Ver\. {here}\b)', body)
            for bit in bits:
                bit = re.sub(rf'^Ver(?:se)?\. {here}\. ', '', bit.strip())
                if bit:
                    verses[here][kind].append(bit)
            continue
        for a, b, label, piece in split_marks(body, last_verse, cont):
            verses[a][kind].append(f'{label} {piece}'.strip())
            if kind == 'expo' and b > a:
                ends[a] = max(b, ends.get(a, 0))

    out = {}
    for v, kinds in sorted(verses.items()):
        parts = kinds['intro'] + kinds['expo']
        for kind, heading in (('notes', NOTES), ('hints', HINTS), ('works', WORKS)):
            if kinds[kind]:
                parts += [heading] + kinds[kind]
        body = '\n\n'.join(parts).replace(GAP, '[...]')
        body = re.sub(r'\[\.\.\.\](\s*\[\.\.\.\])+', '[...]', body)
        body = re.sub(r'[ \t]+', ' ', body)
        body = re.sub(r' ([,.;:])(?=\s|$)', r'\1', body)
        if body.strip() not in ('', '[...]'):
            out[v] = (ends.get(v), body.strip())
    return out


def build(slices, last_verses):
    psalms = split_psalms(rejoin(slices))
    return {n: psalm_entries(n, psalms[n], last_verses[n]) for n in range(1, 151)}


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    src, dst = sys.argv[1:]
    if os.path.abspath(src) == os.path.abspath(dst):
        raise SystemExit('Write to a new file, not over the input')

    shutil.copyfile(src, dst)
    db = sqlite3.connect(dst)
    rows = db.execute('SELECT id, text FROM commentary_entries WHERE author = ? ORDER BY id',
                      (AUTHOR,)).fetchall()
    if len(rows) != EXPECTED_SLICES:
        db.close()
        os.remove(dst)
        raise SystemExit(f'{len(rows)} {AUTHOR} rows, expected {EXPECTED_SLICES}: '
                         'already fixed, or not the pack this was written for')
    entries = build([r[1] for r in rows], dict(enumerate(PSALM_LENGTHS, 1)))

    db.execute('DELETE FROM commentary_entries WHERE author = ?', (AUTHOR,))
    count = 0
    for n, verses in entries.items():
        for v, (end, text) in verses.items():
            db.execute(
                'INSERT INTO commentary_entries (book, chapter, verse_start, verse_end,'
                ' author, title, text, source, year) VALUES (?,?,?,?,?,?,?,?,?)',
                ('Psalms', n, v, end, AUTHOR, TITLE, text, SOURCE, YEAR))
            count += 1
    db.commit()
    db.execute('ANALYZE')
    db.execute('VACUUM')
    db.close()
    print(f'{AUTHOR}: {len(rows)} slices -> {count} entries in {dst}')


# Verses in each psalm, KJV.
PSALM_LENGTHS = [
    6, 12, 8, 8, 12, 10, 17, 9, 20, 18, 7, 8, 6, 7, 5, 11, 15, 50, 14, 9, 13, 31, 6, 10, 22,
    12, 14, 9, 11, 12, 24, 11, 22, 22, 28, 12, 40, 22, 13, 17, 13, 11, 5, 26, 17, 11, 9, 14, 20, 23,
    19, 9, 6, 7, 23, 13, 11, 11, 17, 12, 8, 12, 11, 10, 13, 20, 7, 35, 36, 5, 24, 20, 28, 23, 10,
    12, 20, 72, 13, 19, 16, 8, 18, 12, 13, 17, 7, 18, 52, 17, 16, 15, 5, 23, 11, 13, 12, 9, 9, 5,
    8, 28, 22, 35, 45, 48, 43, 13, 31, 7, 10, 10, 9, 8, 18, 19, 2, 29, 176, 7, 8, 9, 4, 8, 5,
    6, 5, 6, 8, 8, 3, 18, 3, 3, 21, 26, 9, 8, 24, 13, 10, 7, 12, 15, 21, 10, 20, 14, 9, 6,
]

if __name__ == '__main__':
    main()
