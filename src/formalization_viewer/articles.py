"""Read-only presentation shared by the Viewer and Autoformalizer."""

import hashlib
from pathlib import PurePosixPath
import re

from . import figures
from .git_source import blob, git, relative_path
from .reader_context import article, bibliography
from .tex_preamble import group, presentation, uncomment


def source_title(text, fallback):
    label = re.search(r'^%name:\s*"([^"\n]+)"', text, re.M)
    return label[1] if label else fallback


def snippet_outline(sources, *, rows=None):
    if rows is None:
        rows = article(sources, keep_containers=True)
    by_id = {source["id"]: source for source in sources}
    visited, nodes = set(), []
    for index, row in enumerate(rows):
        path = (*row.get("ancestors", ()), row["source_id"])
        for depth, identity in enumerate(path, start=1):
            key = path[:depth]
            if identity not in by_id or key in visited:
                continue
            visited.add(key)
            nodes.append({"id": identity, "title": source_title(by_id[identity]["text"], identity),
                          "parents": list(key[:-1]), "row": index})
    return nodes


def matched_passage(document, rows, index):
    matches = document["correspondence"]["matches"]
    if not 0 <= index < len(matches):
        raise ValueError("Unknown correspondence in this annotation")
    match = matches[index]
    source_id = match["source_id"]
    parts = []
    for row in rows:
        if row["source_id"] == source_id:
            if parts and row.get("first"):
                break
        elif not parts or source_id not in row.get("ancestors", []):
            if parts:
                break
            continue
        parts.append(row["text"])
    article_doc = document["article"]
    sources = {s["id"]: s for s in article_doc["sources"]}
    def title(source_id):
        return source_title(sources.get(source_id, {}).get("text", ""), source_id)
    return {"article": article_doc.get("title") or title(article_doc["id"]), "source": title(source_id),
            "text": "\n".join(parts).strip() or match.get("source_excerpt") or sources[source_id]["text"],
            "excerpt": match.get("source_excerpt"), "module": match["module"], "declaration": match["declaration"]}


def article_figure_path(source):
    path = source.get("path")
    if (relative_path(path) and (asset := figures.svg_path(PurePosixPath(path)))
            and figures.TIKZ.search(uncomment(source["text"]))):
        return asset.as_posix()
    return None


def cached_figure(state, article, source):
    revision = article.get("revision")
    if state is None or not isinstance(revision, str) or not re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", revision):
        return None
    checksum = hashlib.sha256(source["text"].encode()).hexdigest()
    path = state / "figure-previews" / revision / (checksum + ".svg")
    return path if path.resolve() == path and path.is_file() else None


def article_bibliography(checkout, article):
    manifest = article.get("manifest")
    if not checkout or not relative_path(manifest):
        return {}
    root, revision = checkout
    paths = ((PurePosixPath(manifest).parent / "references.bib").as_posix(), "code/preambles/references.bib")
    for path in dict.fromkeys(paths):
        try:
            return bibliography(blob(root, revision, path).decode("utf-8-sig"))
        except (OSError, ValueError):
            continue
    return {}


def article_figures(checkout, article, *, preview_state=None):
    paths = {source["id"]: path for source in article["sources"] if (path := article_figure_path(source))}
    if not paths:
        return []
    tree = b""
    if checkout:
        root, revision = checkout
        try:
            tree = git(root, "--literal-pathspecs", "ls-tree", "-rz", revision, "--", *dict.fromkeys(paths.values()))
        except (OSError, ValueError):
            pass
    assets = {entry.split(b"\t", 1)[1].decode() for entry in tree.split(b"\0")
              if entry.startswith((b"100644 blob ", b"100755 blob "))}
    return [source["id"] for source in article["sources"] if source["id"] in paths
            and (paths[source["id"]] in assets or cached_figure(preview_state, article, source))]


def article_figure(checkout, article, source_id, *, preview_state=None):
    source = next((record for record in article["sources"] if record["id"] == source_id), None)
    if not source or not (path := article_figure_path(source)):
        raise FileNotFoundError("Figure preview unavailable")
    if checkout:
        root, revision = checkout
        try:
            return figures.reader_svg(blob(root, revision, path), source["text"])
        except (OSError, ValueError):
            pass
    if preview := cached_figure(preview_state, article, source):
        try:
            return figures.reader_svg(preview.read_bytes(), source["text"])
        except (OSError, ValueError) as error:
            raise FileNotFoundError("Figure preview unavailable") from error
    raise FileNotFoundError("Figure preview unavailable")


def snippet_labels(rows):
    for row in rows:
        text = row["text"]
        for match in re.finditer(r"\\snip\b", text):
            try:
                _, offset = group(text, match.end())
                label, _ = group(text, offset)
            except ValueError:
                continue
            yield label.strip()


def article_presentation(checkout, document, *, preamble=None):
    sources = document["article"]["sources"]
    rows = article(sources, keep_containers=True)
    formatting = presentation([{"id": "reader-preamble", "text": preamble}, *sources] if preamble else sources)
    formatting["bibliography"] = article_bibliography(checkout, document["article"])
    return rows, formatting
