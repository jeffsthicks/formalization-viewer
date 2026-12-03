"""Optional frozen reading aids, kept outside the mathematical proof request."""

import hashlib
from pathlib import Path
import re
import unicodedata

from .schema import digest
from .tex_preamble import document_parts, group


def validate_context(value, state, sources):
    if not isinstance(value, dict) or value.get("sources_sha256") != digest(sources):
        raise ValueError("Reader context does not identify these exact sources")
    documents, notes = value.get("documents"), value.get("notes", [])
    if not isinstance(documents, list) or len(documents) > 32:
        raise ValueError("Reader context requires a bounded documents list")
    if not isinstance(notes, list) or len(notes) > 20 or any(not isinstance(n, str) or len(n) > 4000 for n in notes):
        raise ValueError("Reader notes must be short plain-text summaries")
    seen = set()
    for doc in documents:
        if not isinstance(doc, dict) or doc.get("role") not in ("math_preamble", "notation", "bibliography"):
            raise ValueError("Unknown reader document role")
        name, text = doc.get("name"), doc.get("text")
        if not isinstance(name, str) or name in seen or not isinstance(text, str) or len(text) > 256 * 1024:
            raise ValueError("Invalid reader document")
        seen.add(name)
        checksum = hashlib.sha256(text.encode()).hexdigest()
        if checksum != doc.get("sha256") or checksum != state.get("initial_project", {}).get(name):
            raise ValueError("Reader document differs from the frozen seed snapshot")
    return {"documents": documents, "notes": notes}


def bibtex_text(value):
    accents = {"'": "\u0301", '"': "\u0308", "\x60": "\u0300", "^": "\u0302",
               "~": "\u0303", "=": "\u0304", "c": "\u0327", "v": "\u030c"}
    value = re.sub(r"""\\(['"\x60^~=]|[cv](?![A-Za-z]))\s*(?:\{([A-Za-z])\}|([A-Za-z]))""",
                   lambda match: (match[2] or match[3]) + accents[match[1]], value)
    return unicodedata.normalize("NFC", " ".join(re.sub(r"[{}]", "", value).split()))


def bibliography(text):
    """Read basic BibTeX fields as text, never execute TeX or follow links."""
    result = {}
    entry = re.compile(r"@\w+\s*\{\s*([^,\s]+)\s*,")
    field = re.compile(r"\s*,?\s*(\w+)\s*=\s*")
    cursor = 0
    while match := entry.search(text, cursor):
        key, cursor = match[1], match.end()
        values = {}
        while item := field.match(text, cursor):
            cursor = item.end()
            try:
                if text[cursor:cursor + 1] == "{":
                    value, cursor = group(text, cursor)
                elif text[cursor:cursor + 1] == '"':
                    end = cursor + 1
                    while end < len(text) and (text[end] != '"' or text[end - 1] == "\\"):
                        end += 1
                    value, cursor = text[cursor + 1:end], end + 1
                else:
                    end = re.search(r"[,}\n]", text[cursor:])
                    if end is None:
                        break
                    value, cursor = text[cursor:cursor + end.start()], cursor + end.start()
                values[item[1].lower()] = bibtex_text(value)
            except ValueError:
                break
        authors = [a.split(",")[0] if "," in a else a.split()[-1]
                   for a in values.get("author", "").split(" and ") if a.strip()]
        author = " & ".join(authors) if len(authors) <= 2 else authors[0] + " et al."
        label = " ".join(filter(None, (author, values.get("year", "")))) or key
        venue = values.get("journal") or values.get("booktitle") or values.get("publisher", "")
        result[key] = {"label": label, "title": values.get("title", ""), "author": values.get("author", ""),
                       "year": values.get("year", ""), "doi": values.get("doi", ""), "venue": venue}
    return result


# Expansion uses only frozen source records, never paths supplied by TeX.
INPUT = re.compile(r"\\(?:input|include)\s*\{([^{}]+)\}")


def article(sources, *, keep_containers=False):
    obligations = [s for s in sources if s.get("kind", "snippet") != "snippet"]
    sources = [s for s in sources if s.get("kind", "snippet") == "snippet"]
    aliases = {}
    for source in sources:
        for key in {source["id"], source["id"].replace(":", "_"), re.sub(r"[:-]", "_", source["id"])}:
            aliases.setdefault(key, []).append(source)
    paths = {}
    for source in sources:
        if source.get("path"):
            paths.setdefault(source["path"], []).append(source)
    def resolve(name, source):
        name = name.strip().removesuffix(".tex")
        if source.get("path"):
            path = Path(source["path"]).parent / (name + ".tex")
            candidates = paths.get(path.as_posix(), [])
            if candidates:
                return candidates[0] if len(candidates) == 1 else None
        candidates = aliases.get(name, [])
        return candidates[0] if len(candidates) == 1 else None
    # Comments are ignored only in the presentation, never in stored sources.
    def visible(text):
        return re.sub(r"(?<!\\)%[^\n]*", "", text)
    def body(source):
        return visible(document_parts(source)[1])
    def is_tex(source):
        return not source.get("path") or source["path"].lower().endswith(".tex")
    referenced = set()
    for source in sources:
        if not is_tex(source):
            continue
        for match in INPUT.finditer(body(source)):
            target = resolve(match[1], source)
            if target:
                referenced.add(target["id"])
    rows, visited = [], set()
    def expand(source, stack=()):
        identity = source["id"]
        if identity in stack or len(stack) >= 32 or len(rows) >= 2000:
            rows.append({"source_id": identity, "text": "", "warning": "Recursive input or expansion limit: " + identity})
            return
        visited.add(identity)
        text = body(source) if is_tex(source) else source["text"]
        cursor = 0
        first = True
        def append(chunk, warning=None):
            nonlocal first
            if chunk.strip() or warning or (keep_containers and first):
                rows.append({"source_id": identity, "text": chunk, "first": first, "warning": warning})
                if stack:
                    rows[-1]["ancestors"] = list(stack)
                first = False
        for match in INPUT.finditer(text) if is_tex(source) else ():
            append(text[cursor:match.start()])
            target = resolve(match[1], source)
            if target:
                expand(target, (*stack, identity))
            else:
                append(match[0], "Input unavailable or ambiguous in retained sources: " + match[1])
            cursor = match.end()
            if len(rows) >= 2000:
                append(text[cursor:], "Expansion limit reached; remaining TeX shown verbatim.")
                return
        append(text[cursor:])
    for source in sources:
        if source["id"] not in referenced:
            expand(source)
    for source in sources:
        if source["id"] not in visited:
            expand(source)
    if keep_containers:
        rows.extend({"source_id": s["id"], "text": s["text"], "first": True} for s in obligations)
    return rows
