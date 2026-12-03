"""Read the declaration index shared by the Viewer and Autoformalizer."""

from contextlib import closing, contextmanager
import json
from pathlib import Path
import shutil
import sqlite3
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZipFile
import zlib

from .git_source import blob


DECLARATIONS = " FROM modules m JOIN declarations d ON m.version=d.version WHERE m.library=? AND m.revision=?"
INDEX_FILENAME = "library-index.sqlite"
INDEX_VERSION = 1


class ExplorerIndex:
    def __init__(self, path, edition):
        self.path = path
        self.edition = edition
        with closing(self.connect()) as db:
            if db.execute("PRAGMA user_version").fetchone()[0] != INDEX_VERSION:
                raise ValueError("Unsupported Lean index version")
            revisions = db.execute("SELECT library, revision, package FROM revisions").fetchall()
            if len(revisions) != 1 or revisions[0]["revision"] != edition.revision:
                raise ValueError("Lean index belongs to a different Git revision")
            self.args = revisions[0]["library"], edition.revision
            self.package = revisions[0]["package"]
            self.names = frozenset(tuple(row) for row in db.execute("SELECT m.module,d.name" + DECLARATIONS, self.args))

    def connect(self):
        db = sqlite3.connect(self.path.as_uri() + "?mode=ro&immutable=1", uri=True)
        db.execute("PRAGMA trusted_schema=OFF")
        db.row_factory = sqlite3.Row
        return db

    def node(self, module, declaration):
        def source(path):
            if not path.endswith(".lean"):
                raise ValueError("Expected a committed Lean source path")
            return blob(self.edition.root, self.edition.revision, path).decode()

        with closing(self.connect()) as db:
            return indexed_node(db, self.args, module, declaration, source, explorer=True)

    def inventory(self, search, module, namespace, offset, extra):
        with closing(self.connect()) as db:
            return indexed_inventory(db, self.args, search, module, namespace, offset, extra=extra)


@contextmanager
def open_index(edition, archive=None):
    if archive is None:
        archive = edition.root.with_name(edition.root.name + ".lean-index.zip")
        if not archive.exists():
            yield None
            return
    archive = Path(archive).expanduser()
    with TemporaryDirectory(prefix="formalization-viewer-") as directory:
        database = Path(directory).resolve() / INDEX_FILENAME
        try:
            with ZipFile(archive) as zipped:
                if zipped.namelist() != [INDEX_FILENAME]:
                    raise ValueError("Expected a ZIP containing one " + INDEX_FILENAME)
                with zipped.open(INDEX_FILENAME) as source, database.open("wb") as output:
                    shutil.copyfileobj(source, output)
            index = ExplorerIndex(database, edition)
        except (BadZipFile, sqlite3.Error, RuntimeError, zlib.error) as error:
            raise ValueError("Unreadable Lean index archive: " + str(error)) from error
        yield index


def unpack(value):
    return zlib.decompress(value).decode() if isinstance(value, bytes) else value


def source_range(source, loc):
    if not loc:
        return ""
    lines = source.splitlines(keepends=True)
    start, col, end, last = loc[:4]
    if not (0 <= start <= end < len(lines)):
        return ""

    def offset(line, utf16):
        return len(line.encode("utf-16-le")[: 2 * utf16].decode("utf-16-le", errors="ignore"))

    lines = lines[start : end + 1]
    lines[-1] = lines[-1][: offset(lines[-1], last)]
    lines[0] = lines[0][offset(lines[0], col) :]
    return "".join(lines)


def callers(db, args, module, name):
    return [
        dict(r)
        for r in db.execute(
            """SELECT DISTINCT e.caller AS name,m.module FROM edges e JOIN modules m ON e.version=m.version
        WHERE m.library=? AND m.revision=? AND e.target_module=? AND e.target=? ORDER BY e.caller""",
            (*args, module, name),
        )
    ]


def indexed_node(db, args, module, declaration, read_source, *, explorer):
    row = db.execute(
        "SELECT d.*,m.module,m.path" + DECLARATIONS + " AND d.name=?" + (" AND m.module=?" if module else ""),
        (*args, declaration, *([module] if module else [])),
    ).fetchone()
    if not row:
        return None
    node = dict(row)
    code = read_source(row["path"])
    loc = json.loads(node.pop("location"))
    node.update(
        source=code,
        excerpt=source_range(code, loc),
        line=loc[0] + 1 if loc else None,
        axioms=json.loads(row["axioms"]),
        fields=json.loads(row["fields"]),
    )
    node.pop("version")
    if explorer and db.execute("SELECT 1 FROM sqlite_master WHERE name='source_links'").fetchone():
        links = db.execute("SELECT spans FROM source_links WHERE version=?", (row["version"],)).fetchone()
        if links:
            node["source_links"] = json.loads(unpack(links[0])).get(declaration, [])
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='display'").fetchone():
        rendered = db.execute(
            "SELECT fragments,explicit_type FROM display WHERE version=? AND name=?",
            (row["version"], declaration),
        ).fetchone()
        if rendered:
            node.update(fragments=json.loads(unpack(rendered[0])), explicit_type=unpack(rendered[1]))
    node["dependencies"] = [
        dict(r)
        for r in db.execute(
            "SELECT target AS name,target_module AS module FROM edges WHERE version=? AND caller=? ORDER BY target",
            (row["version"], declaration),
        )
    ]
    node["callers"] = callers(db, args, row["module"], declaration)
    if explorer and node["kind"] in ("Inductive", "Structure"):
        node["constructors"] = [
            {"name": r[0], "module": row["module"]} for r in db.execute(
                """SELECT d.name FROM declarations d JOIN edges e ON d.version=e.version AND d.name=e.caller
                WHERE d.version=? AND d.kind='Constructor' AND e.target_module=? AND e.target=?
                ORDER BY d.name""", (row["version"], row["module"], declaration))
            if r[0].rpartition(".")[0] == declaration
        ]
    additional = {
        info["name"] for _, info in node.get("fragments", []) if info and "name" in info
    } - {d["name"] for d in node["dependencies"]}
    node["symbols"] = []
    for symbol in sorted(additional):
        origins = db.execute(
            """SELECT DISTINCT e.target_module FROM edges e JOIN modules m ON m.version=e.version
            WHERE e.target=? AND m.library=? AND m.revision=? LIMIT 2""",
            (symbol, *args),
        ).fetchall()
        if len(origins) == 1:
            node["symbols"].append({"name": symbol, "module": origins[0][0]})
    return node


def indexed_inventory(db, args, search, module, namespace, offset, *, extra=()):
    entries = "SELECT d.name,d.kind,d.signature,m.module" + DECLARATIONS
    params = list(args)
    if extra:
        entries += """ UNION ALL SELECT json_extract(value,'$[1]'), 'Audited declaration', '', json_extract(value,'$[0]')
                       FROM json_each(?)"""
        params.append(json.dumps(extra))
    base = " FROM (" + entries + ") WHERE 1"
    for condition, value in (
        ("module=?", module),
        ("instr(name, ?)=1", namespace and namespace + "."),
        ("instr(lower(name),lower(?))>0", search),
    ):
        if value:
            base += " AND " + condition
            params.append(value)
    total = db.execute("SELECT count(*)" + base, params).fetchone()[0]
    rows = db.execute(
        "SELECT name,kind,signature,module" + base + " ORDER BY (substr(name,1,1)='_'),name LIMIT 80 OFFSET ?",
        (*params, max(0, int(offset))),
    )
    modules = {r[0] for r in db.execute("SELECT module FROM modules WHERE library=? AND revision=?", args)}
    modules.update(module for module, _ in extra)
    return {
        "total": total,
        "results": [dict(r) for r in rows],
        "modules": sorted(modules),
    }
