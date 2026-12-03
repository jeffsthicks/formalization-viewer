"""Shared validation for published formalization evidence."""

import hashlib
import json
from os.path import normpath
from pathlib import Path


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                     separators=(",", ":")).encode()).hexdigest()


ALLOWED_AXIOMS = {"propext", "Classical.choice", "Quot.sound"}


def lean_name(name):
    return isinstance(name, str) and bool(name) and all(
        part.replace("'", "_").isidentifier() for part in name.split("."))


def validate_matches(report, sources, *, omit_ambiguous_excerpts=False):
    if not isinstance(report, dict) or report.get("verdict") not in ("match", "revise", "blocked"):
        raise ValueError("Matcher returned an invalid verdict")
    if not isinstance(report.get("summary"), str) or not report["summary"].strip():
        raise ValueError("Matcher must explain its verdict")
    matches, unmatched = report.get("matches"), report.get("unmatched")
    if not isinstance(matches, list) or not isinstance(unmatched, list):
        raise ValueError("Matcher must return matches and unmatched statements")
    sources_by_id = {s["id"]: s["text"] for s in sources}
    ids = set(sources_by_id)
    validated = []
    for item in matches:
        if item.get("source_id") not in ids or not lean_name(item.get("module")) or not lean_name(item.get("declaration")):
            raise ValueError("Unknown source id or invalid Lean declaration/module")
        if not isinstance(item.get("explanation"), str) or not item["explanation"].strip():
            raise ValueError("Each correspondence needs an explanation")
        # Older retained reports have no excerpt. New reports can leave one
        # empty if no single passage accurately describes the correspondence.
        if "source_excerpt" in item:
            excerpt = item["source_excerpt"]
            if not isinstance(excerpt, str):
                raise ValueError("Correspondence source excerpt must be a string")
            if excerpt:
                source_text = sources_by_id[item["source_id"]]
                start = source_text.find(excerpt)
                if not excerpt.strip() or start < 0:
                    raise ValueError("Correspondence source excerpt must occur exactly once in the original source")
                if source_text.find(excerpt, start + 1) >= 0:
                    if not omit_ambiguous_excerpts:
                        raise ValueError("Correspondence source excerpt must occur exactly once in the original source")
                    # Keep the source-level match. The raw response retains the quotation.
                    item = dict(item, source_excerpt="")
        validated.append(item)
    for item in unmatched:
        if item.get("source_id") not in ids or not isinstance(item.get("reason"), str) or not item["reason"].strip():
            raise ValueError("Unmatched statements need known ids and reasons")
    # Context is a fresh reviewer's explicit judgment, never an automatic
    # exemption inferred from a label or from the absence of a declaration.
    context = report.get("context_only", [])  # Retained reports predate this field.
    if not isinstance(context, list):
        raise ValueError("Context-only records must be a list")
    context_ids = set()
    occupied = {m["source_id"] for m in matches + unmatched}
    kinds = {s["id"]: s.get("kind", "snippet") for s in sources}
    for item in context:
        if (not isinstance(item, dict) or item.get("source_id") not in ids
                or not isinstance(item.get("reason"), str) or not item["reason"].strip()):
            raise ValueError("Context-only records need known ids and reasons")
        source_id = item["source_id"]
        if kinds[source_id] != "snippet":
            raise ValueError("Proof obligations cannot be classified as context-only")
        if source_id in occupied or source_id in context_ids:
            raise ValueError("Context-only records must have a single, disjoint disposition")
        context_ids.add(source_id)
    if report["verdict"] == "match" and (unmatched or {m["source_id"] for m in matches} | context_ids != ids):
        raise ValueError("A match verdict must cover every requested statement")
    return dict(report, matches=validated)


def local_dependency_path(package):
    directory = package.get("dir")
    if not isinstance(directory, str) or "\\" in directory:
        raise ValueError("Use a package directory inside the Lake project")
    path = Path(directory)
    if path.anchor or not path.parts or any(part.startswith(".") for part in path.parts):
        raise ValueError("Use a package directory inside the Lake project")
    return path


def module_matches_glob(module, pattern):
    if pattern.endswith(".+"):
        return module.startswith(pattern[:-1])
    if pattern.endswith(".*"):
        return module == pattern[:-2] or module.startswith(pattern[:-1])
    return module == pattern


def module_files(spec, files):
    modules = {}
    lean_files = [Path(name) for name in files if name.endswith(".lean")]
    for lib in spec.get("lean_lib", []):
        source_root = Path(normpath(Path(spec.get("srcDir", ".")) / lib.get("srcDir", ".")))
        roots = lib.get("roots", [lib["name"]])
        globs = lib.get("globs", [])
        if isinstance(roots, str):
            roots = [roots]
        if isinstance(globs, str):
            globs = [globs]
        for file in lean_files:
            if not file.is_relative_to(source_root):
                continue
            module = ".".join(file.relative_to(source_root).with_suffix("").parts)
            if not (any(module == root or module.startswith(root + ".") for root in roots)
                    or any(module_matches_glob(module, glob) for glob in globs)):
                continue
            name = file.as_posix()
            if module in modules and modules[module] != name:
                raise ValueError("Conflicting local modules: " + module)
            modules[module] = name
    return modules
