"""Load the committed edition and verify the hashes in its publication record."""

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import tomllib

from .git_source import blob, git, read_article, relative_path
from .schema import ALLOWED_AXIOMS, digest, local_dependency_path, module_files, validate_matches


@dataclass(frozen=True)
class LibraryEdition:
    root: Path
    name: str
    title: str
    revision: str
    documents: dict
    reviews: dict
    modules: dict

    def summary(self):
        return {"name": self.name, "title": self.title, "revision": self.revision, "articles": len(self.documents)}


def require_path(path):
    if not relative_path(path) or any(part.startswith(".") for part in Path(path).parts) or "\\" in path:
        raise ValueError("Use a visible repository-relative companion path")


def read(repository, revision, path, checksum=None):
    require_path(path)
    raw = blob(repository, revision, path)
    if len(raw) > 16 * 1024 * 1024:
        raise ValueError("Companion file is too large: " + path)
    if checksum is not None and hashlib.sha256(raw).hexdigest() != checksum:
        raise ValueError("Companion file has changed: " + path)
    return raw


def required_build_inputs(repository, revision, tracked):
    required = {"lean-toolchain"}
    manifest = "lake-manifest.json"
    roots = [""]
    if manifest in tracked:
        required.add(manifest)
        packages = json.loads(read(repository, revision, manifest))["packages"]
        roots.extend(local_dependency_path(p).as_posix() + "/" for p in packages if p["type"] == "path")
    for prefix in roots:
        configs = {prefix + name for name in ("lakefile.toml", "lakefile.lean")} & tracked
        if not configs:
            raise ValueError("Checked companions require a committed Lake configuration in " + (prefix or "the root"))
        required.update(configs)
        if prefix + manifest in tracked:
            required.add(prefix + manifest)
        toml = prefix + "lakefile.toml"
        if toml in configs:
            spec = tomllib.loads(read(repository, revision, toml).decode())
            if spec.get("require"):
                required.add(manifest)
            files = [path[len(prefix):] for path in tracked if path.startswith(prefix)]
            required.update(prefix + path for path in module_files(spec, files).values())
        else:
            # Use the committed dependency and source list for executable Lake configurations.
            required.add(manifest)
            required.update(path for path in tracked if path.startswith(prefix) and path.endswith(".lean")
                            and not path.startswith("correspondence/upstream/"))
    return required


def require_digest(checksum, path):
    if not isinstance(checksum, str) or not re.fullmatch(r"[a-f0-9]{64}", checksum):
        raise ValueError("Expected a SHA-256 digest for " + path)


def checked_inputs(paper, build_files):
    inputs = paper["build_inputs"]
    if not isinstance(inputs, dict):
        raise ValueError("build_inputs must map file paths to SHA-256 digests")
    required = set(build_files)
    required.update(m["path"] for m in paper["modules"].values() if not m.get("package"))
    if missing := required - inputs.keys():
        raise ValueError("Missing checked build inputs: " + ", ".join(sorted(missing)))
    for path, checksum in inputs.items():
        require_digest(checksum, path)
    return inputs


def load_library(repository):
    try:
        return _load_library(Path(repository).expanduser().resolve())
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError("Invalid formalization library manifest: " + str(error)) from error


def _load_library(repository):
    if Path(git(repository, "rev-parse", "--show-toplevel").decode().strip()).resolve() != repository:
        raise ValueError("Choose the root of a Git checkout")
    revision = git(repository, "rev-parse", "HEAD").decode().strip()
    info = json.loads(read(repository, revision, "autoformalizer.json"))
    if info["format"] != "autoformalizer.repository.v1":
        raise ValueError("Unsupported Autoformalizer repository format")
    name, title = info["name"], info["title"]
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", name) or not title.strip():
        raise ValueError("A formalization library needs a stable name and title")
    if not isinstance(info["articles"], list) or not info["articles"]:
        raise ValueError("List at least one article manifest")

    edition = LibraryEdition(repository, name, title, revision, {}, {}, {})
    seen = set()
    files = {}
    build_files = None

    def checked_blob(path, checksum):
        if (path, checksum) not in files:
            files[path, checksum] = read(repository, revision, path, checksum)
        return files[path, checksum]

    for entry in info["articles"]:
        manifest = entry["manifest"]
        for source in json.loads(read(repository, revision, manifest))["sources"]:
            require_path(source["path"])
            require_digest(source["sha256"], source["path"])
        article = read_article(repository, manifest, revision=revision, repository_key=name)
        if article["id"] in seen:
            raise ValueError("Each article needs a unique ID")
        seen.add(article["id"])
        document = {"format": "autoformalizer.article.v1", "article": article,
                    "library": {"name": name, "revision": revision}, "portable": True}
        review = "pending"
        if "correspondence" in entry:
            paper = json.loads(read(repository, revision, entry["correspondence"]))
            _check_correspondence(paper, article)
            review = paper.get("human_review", "pending")
            if review not in {"pending", "approve", "request_changes"}:
                raise ValueError("Unknown human review status")
            if build_files is None:
                tracked = set(git(repository, "ls-tree", "-rz", "--name-only", revision).decode().split("\0"))
                build_files = required_build_inputs(repository, revision, tracked)
            for path, checksum in checked_inputs(paper, build_files).items():
                checked_blob(path, checksum)
            for module, record in paper["modules"].items():
                path, checksum = record["path"], record["sha256"]
                require_path(path)
                require_digest(checksum, path)
                suffix = module.replace(".", "/") + ".lean"
                if path != suffix and not path.endswith("/" + suffix):
                    raise ValueError("Cited module path differs from its import name: " + module)
                held = (path, checked_blob(path, checksum).decode(), record.get("package"))
                if edition.modules.setdefault(module, held) != held:
                    raise ValueError("Conflicting source files for " + module)
            document.update({key: paper[key] for key in ("correspondence", "verification", "matcher", "source_edition")
                             if key in paper})
        else:
            document.update(correspondence={"verdict": "unreviewed", "summary": "Manuscript available for reading.",
                                            "matches": [], "context_only": [], "unmatched": []}, verification={})
        identity = digest(document)
        edition.documents[identity] = document
        edition.reviews[identity] = review
    return edition


def _check_correspondence(paper, article):
    if paper["format"] != "autoformalizer.repository-correspondence.v1":
        raise ValueError("Unsupported repository correspondence format")
    if paper["article"] != article["id"] or paper["sources"] != {s["id"]: s["sha256"] for s in article["sources"]}:
        raise ValueError("Correspondence cites another edition of " + article["id"])
    report, verification = paper["correspondence"], paper["verification"]
    if any(verification[key]["passed"] is not True for key in ("build", "axioms")):
        raise ValueError("Published build and axiom checks must have passed")
    validate_matches(report, article["sources"])
    if report["verdict"] != "match" or not (report["matches"] or report.get("context_only")):
        raise ValueError("Admission requires both exact correspondence and successful Lean/axiom checks")
    axioms = verification["axioms"]
    matches = {(m["declaration"], m["module"]) for m in report["matches"]}
    if set(axioms["axioms"]) != {name for name, _ in matches}:
        raise ValueError("Axiom evidence does not cover the matched declarations")
    if matches != set(axioms["declaration_modules"].items()) or any(
            set(used) - ALLOWED_AXIOMS for used in axioms["axioms"].values()):
        raise ValueError("Declaration origins or axioms differ from the published checks")
    if {module for _, module in matches} != set(paper["modules"]):
        raise ValueError("List one source for each cited Lean module")
