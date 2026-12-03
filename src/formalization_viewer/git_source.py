"""Read exact source bytes from committed Git trees."""

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess


GIT_COMMAND = ("git", "-c", "core.longpaths=true") if os.name == "nt" else ("git",)


def git(root, *args):
    result = subprocess.run([*GIT_COMMAND, "-C", str(root), *args], capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "Git command failed")
    return result.stdout


def relative_path(path):
    return (isinstance(path, str) and path not in ("", ".") and not PurePosixPath(path).is_absolute()
            and PurePosixPath(path).as_posix() == path and ".." not in PurePosixPath(path).parts
            and "\0" not in path)


def blob(root, revision, path):
    if not relative_path(path):
        raise ValueError("Use an exact repository-relative article path")
    entry = git(root, "--literal-pathspecs", "ls-tree", "-z", revision, "--", path)
    if not entry.startswith((b"100644 blob ", b"100755 blob ")):
        raise ValueError("Article input is not a committed regular file: " + path)
    return git(root, "cat-file", "blob", revision + ":" + path)


def read_article(repository, manifest, selection=None, *, revision=None, repository_key=None):
    revision = revision or git(repository, "rev-parse", "HEAD").decode().strip()
    record = json.loads(blob(repository, revision, manifest))
    if isinstance(record, list):
        choices = [r for r in record if selection and selection in (r.get("id"), r.get("root"), r.get("artifact"))]
        if len(choices) != 1:
            raise ValueError("Choose one unique article in this manifest with --selection")
        record = choices[0]
    elif selection:
        raise ValueError("--selection applies to a multi-article manifest")
    if not isinstance(record, dict):
        raise ValueError("Expected an article manifest")
    identity = record.get("id") or record.get("root")
    if not isinstance(identity, str) or not identity.strip():
        raise ValueError("The article needs a stable id")
    if not isinstance(record.get("sources"), list) or not record["sources"]:
        raise ValueError("The article needs a nonempty list of passages")
    sources, ids = [], set()
    for ref in record["sources"]:
        if not isinstance(ref, dict) or not isinstance(ref.get("id"), str) or not ref["id"].strip() or ref["id"] in ids:
            raise ValueError("Article passage ids must be nonempty and unique")
        if ref.get("kind", "snippet") != "snippet":
            raise ValueError("Use the proof-obligation workflow for a non-article record")
        data = blob(repository, revision, ref.get("path"))
        checksum = hashlib.sha256(data).hexdigest()
        if "sha256" in ref and checksum != ref["sha256"]:
            raise ValueError("Article passage differs from its manifest: " + ref["id"])
        text = data.decode()
        if not text.strip():
            raise ValueError("Empty article passage: " + ref["id"])
        sources.append({"id": ref["id"], "path": ref["path"], "sha256": checksum, "text": text})
        ids.add(ref["id"])
    return {"id": identity, "repository": repository_key or Path(repository).name, "revision": revision, "manifest": manifest, "sources": sources,
            **({"title": record["title"]} if isinstance(record.get("title"), str) else {})}
