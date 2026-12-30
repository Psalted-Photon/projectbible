#!/usr/bin/env python3
"""
Give Spurgeon pills outside the Psalms, from his Verse Expositions.

Run after fix-spurgeon-treasury.py. In the Psalms the Treasury of David keeps
every verse it covers and the expositions only fill the verses it lacks.
Everywhere else the expositions are all there is.

The expositions pack needs three repairs first:
  - A verse he merely mentions ("readings from Gen_8:20-22; and ...") was taken
    for a heading, so comments were broken off and filed under it.
  - Headings in numbered books, Ruth and Philippians were never recognized, so
    whole chapters sat on one verse.
  - He often took the same verse more than once. The app keeps one entry per
    author and verse, so those are combined, "* * *" between them.

Usage:
  python3 scripts/add-spurgeon-expositions.py <commentaries.sqlite> \
      <spurgeon-expositions.sqlite> <translations.sqlite> <new file>
"""

import collections
import os
import re
import shutil
import sqlite3
import sys

AUTHOR = 'Charles Spurgeon'
TITLE = "Spurgeon's Verse Expositions"
SOURCE = 'BibleSupport.com'
YEAR = 1900
BREAK = '* * *'

ABBR = {
    'Gen': 'Genesis', 'Exo': 'Exodus', 'Lev': 'Leviticus', 'Num': 'Numbers',
    'Deu': 'Deuteronomy', 'Jos': 'Joshua', 'Jdg': 'Judges', 'Rth': 'Ruth',
    '1Sa': '1 Samuel', '2Sa': '2 Samuel', '1Ki': '1 Kings', '2Ki': '2 Kings',
    '1Ch': '1 Chronicles', '2Ch': '2 Chronicles', 'Ezr': 'Ezra', 'Neh': 'Nehemiah',
    'Est': 'Esther', 'Job': 'Job', 'Psa': 'Psalms', 'Pro': 'Proverbs',
    'Ecc': 'Ecclesiastes', 'Son': 'Song of Solomon', 'Isa': 'Isaiah',
    'Jer': 'Jeremiah', 'Lam': 'Lamentations', 'Eze': 'Ezekiel', 'Dan': 'Daniel',
    'Hos': 'Hosea', 'Joe': 'Joel', 'Amo': 'Amos', 'Oba': 'Obadiah', 'Jon': 'Jonah',
    'Mic': 'Micah', 'Nah': 'Nahum', 'Hab': 'Habakkuk', 'Zep': 'Zephaniah',
    'Hag': 'Haggai', 'Zec': 'Zechariah', 'Mal': 'Malachi', 'Mat': 'Matthew',
    'Mar': 'Mark', 'Luk': 'Luke', 'Joh': 'John', 'Act': 'Acts', 'Rom': 'Romans',
    '1Co': '1 Corinthians', '2Co': '2 Corinthians', 'Gal': 'Galatians',
    'Eph': 'Ephesians', 'Php': 'Philippians', 'Col': 'Colossians',
    '1Th': '1 Thessalonians', '2Th': '2 Thessalonians', '1Ti': '1 Timothy',
    '2Ti': '2 Timothy', 'Tit': 'Titus', 'Phm': 'Philemon', 'Heb': 'Hebrews',
    'Jas': 'James', '1Pe': '1 Peter', '2Pe': '2 Peter', '1Jn': '1 John',
    '2Jn': '2 John', '3Jn': '3 John', 'Jud': 'Jude', 'Rev': 'Revelation',
}
REF = r'(\d?[A-Z][a-z]{1,2})_(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?'
PAGE = re.compile(r'^PAGE \* Arabic 1\s*')
READINGS = re.compile(r'\s*(?:This|These) expositions? consisted of readings? from.*\Z',
                      re.I | re.S)

Piece = collections.namedtuple('Piece', 'book chapter start end text')


def clean(text):
    # Windows-1252 bytes kept as code points; 3/4 is a dash in the Symbol font.
    text = text.encode('latin-1', 'ignore').decode('cp1252', 'ignore')
    return text.replace('\u00be', '\u2014')


def ref_text(book, chapter, start, end):
    return f'{book} {chapter}:{start}' + (f'-{end}' if end and end != start else '')


def is_mention(prev, row):
    """True if this row's heading was really a reference inside the last comment."""
    if prev is None:
        return False
    if re.match(r'[,;:).\]?!]', row.text) or not re.search(r'[A-Za-z]', row.text):
        return True
    if re.search(r'(?:\(|\b(?:from|in|to|of|see|at|and|with|by|read|compare|verse|also))$',
                 prev.text, re.I):
        # He does break a verse mid-phrase, but then the next piece carries on
        # in the same place.
        return (row.book, row.chapter) != (prev.book, prev.chapter) or \
            row.start < prev.start
    return False


def rejoin(rows):
    out = []
    for row in rows:
        if out and is_mention(out[-1], row):
            last = out[-1]
            gap = '' if last.text.endswith('(') else ' '
            tail = row.text if re.match(r'[,;:).\]?!]', row.text) else ' ' + row.text
            out[-1] = last._replace(
                text=last.text + gap + ref_text(row.book, row.chapter, row.start, row.end) + tail)
        else:
            out.append(row)
    return out


def split_headings(row):
    """Split a comment on the headings the first conversion walked past."""
    paged = PAGE.match(row.text)
    text = PAGE.sub('', row.text)
    marks = []
    for m in re.finditer(rf'(?m)^\s*{REF}\s*\.?\s*', text):
        if ABBR.get(m[1]) == row.book:
            end = int(m[5]) if m[5] and not (m[4] and m[4] != m[2]) else int(m[3])
            marks.append((m.start(), m.end(), int(m[2]), int(m[3]), end))
    if paged:
        # A few passages number their verses "1, 2." instead.
        for m in re.finditer(r'(?m)^\s*(\d+)(?:\s?[-,]\s?(\d+))?\.\s+(?=\S)', text):
            a, b = int(m[1]), int(m[2] or m[1])
            if row.start <= a <= b and (row.end < row.start or b <= row.end):
                marks.append((m.start(), m.end(), row.chapter, a, b))
        marks.sort()
    if not marks:
        return [row._replace(text=text.strip())]
    out = []
    head = text[:marks[0][0]].strip()
    for i, (_, body, chapter, a, b) in enumerate(marks):
        stop = marks[i + 1][0] if i + 1 < len(marks) else len(text)
        piece = text[body:stop].strip()
        if i == 0 and head:
            if paged:
                # A word about the chapter before he starts reading.
                piece = f'{head}\n\n{piece}'
            else:
                out.append(row._replace(text=head))
        if piece:
            out.append(Piece(row.book, chapter, a, max(a, b), piece))
    return out


def tidy(text):
    text = READINGS.sub('', text).replace(' o\u00a3 ', ' of ')
    text = re.sub(REF, lambda m: (
        f'{ABBR[m[1]]} {m[2]}:{m[3]}' + (f'-{m[4]}:{m[5]}' if m[4] else f'-{m[5]}' if m[5] else '')
        if m[1] in ABBR else m[0]), text)
    text = re.sub(r'[ \t]+', ' ', text)
    return text.strip()


def load(path):
    db = sqlite3.connect(path)
    rows = [Piece(b, c, a, e or a, clean(t)) for b, c, a, e, t in db.execute(
        'SELECT book, chapter, verse_start, verse_end, text FROM commentary_entries ORDER BY id')]
    db.close()
    pieces = []
    for row in rejoin(rows):
        for p in split_headings(row):
            text = tidy(p.text)
            # What is left of some "readings from" lists is only a reference.
            if re.fullmatch(r'(?:\d )?[A-Z][a-z]+ \d+:[\d:-]+\.?|[a-z ]+\.\)', text):
                continue
            if re.search(r'[A-Za-z]{2}', text):
                pieces.append(p._replace(text=text))
    return pieces


def kjv_verses(path):
    db = sqlite3.connect(path)
    verses = {}
    for b, c, v, t in db.execute(
            "SELECT book, chapter, verse, text FROM verses WHERE translation_id = 'kjv'"):
        verses['Psalms' if b == 'Psalm' else b, c, v] = t
    db.close()
    return verses


def three_words(text, limit=None):
    words = re.findall(r'[a-z]+', text.lower())[:limit]
    return set(zip(words, words[1:], words[2:]))


def correct_labels(pieces, verses):
    """Move a comment whose opening quotation is plainly another verse nearby.

    The source mislabels about a hundred, such as 1 Chronicles 22 under 21.
    """
    where = collections.defaultdict(set)
    for key, text in verses.items():
        for words in three_words(text):
            where[words].add(key)
    out, moved = [], 0
    for p in pieces:
        hits = collections.Counter(
            k for words in three_words(p.text, 14) for k in where.get(words, ())
            if k[0] == p.book and abs(k[1] - p.chapter) <= 1)
        here = max((hits[p.book, p.chapter, v] for v in range(p.start, p.end + 1)), default=0)
        best = max(hits.values(), default=0)
        if best >= 4 and here < best * 0.5:
            _, chapter, verse = min(
                (k for k in hits if hits[k] == best),
                key=lambda k: (abs(k[1] - p.chapter), abs(k[2] - p.start)))
            p = p._replace(chapter=chapter, start=verse, end=verse)
            moved += 1
        out.append(p)
    print(f'{moved} comments moved to the verse they quote')
    return out


def combine(pieces):
    """{(book, chapter, verse): (verse_end, text)}, a break between readings."""
    found = collections.OrderedDict()
    reading, prev = 0, None
    for p in pieces:
        if prev and (p.book != prev.book or
                     (p.chapter, p.start) < (prev.chapter, prev.start)):
            reading += 1
        prev = p
        found.setdefault((p.book, p.chapter, p.start), []).append((reading, p))
    out = {}
    for key, items in found.items():
        text, last = '', None
        seen = set()
        for reading, p in items:
            if p.text in seen:
                continue
            seen.add(p.text)
            if text:
                text += '\n\n' if reading == last else f'\n\n{BREAK}\n\n'
            text += p.text
            last = reading
        ends = {p.end for _, p in items}
        end = ends.pop() if len(ends) == 1 else None
        out[key] = (end if end and end > key[2] else None, text)
    return out


def main():
    if len(sys.argv) != 5:
        raise SystemExit(__doc__)
    src, expositions, translations, dst = sys.argv[1:]
    if os.path.abspath(src) == os.path.abspath(dst):
        raise SystemExit('Write to a new file, not over the input')

    db = sqlite3.connect(src)
    books = [r[0] for r in db.execute(
        'SELECT DISTINCT book FROM commentary_entries WHERE author = ?', (AUTHOR,))]
    taken = {(b, c, v) for b, c, v in db.execute(
        'SELECT book, chapter, verse_start FROM commentary_entries WHERE author = ?', (AUTHOR,))}
    db.close()
    if books != ['Psalms']:
        raise SystemExit(f'{AUTHOR} is in {books}: run fix-spurgeon-treasury.py first, once')

    verses = kjv_verses(translations)
    pieces = correct_labels(load(expositions), verses)
    bad = [p for p in pieces if (p.book, p.chapter, p.start) not in verses]
    for p in bad:
        print(f'  no such verse, left out: {p.book} {p.chapter}:{p.start}  {p.text[:60]!r}')
    entries = combine([p for p in pieces if (p.book, p.chapter, p.start) in verses])

    shutil.copyfile(src, dst)
    db = sqlite3.connect(dst)
    count = fill = 0
    for (book, chapter, verse), (end, text) in entries.items():
        if (book, chapter, verse) in taken:
            continue
        db.execute(
            'INSERT INTO commentary_entries (book, chapter, verse_start, verse_end,'
            ' author, title, text, source, year) VALUES (?,?,?,?,?,?,?,?,?)',
            (book, chapter, verse, end, AUTHOR, TITLE, text, SOURCE, YEAR))
        count += 1
        fill += book == 'Psalms'
    db.commit()
    db.execute('ANALYZE')
    db.execute('VACUUM')
    db.close()
    print(f'{len(pieces)} comments -> {count} entries added, {fill} of them filling gaps in Psalms')


if __name__ == '__main__':
    main()
