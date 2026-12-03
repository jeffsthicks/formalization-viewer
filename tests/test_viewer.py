from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from zipfile import ZipFile

from formalization_viewer.explorer_index import INDEX_FILENAME, open_index
from formalization_viewer.git_source import git
from formalization_viewer.manifest import load_library
from formalization_viewer.reader import Reader
from formalization_viewer.server import make_server


class ViewerTests(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(self.directory)
        git(self.root, "init", "-q")

    def file(self, path, content):
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(content.encode())
        return sha256(file.read_bytes()).hexdigest()

    def record(self, path, value):
        return self.file(path, json.dumps(value))

    def commit(self):
        git(self.root, "-c", "core.autocrlf=false", "add", ".")
        git(self.root, "-c", "user.name=Viewer Fixture", "-c", "user.email=viewer@example.test",
            "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "Example edition")

    def publish(self):
        text = r"\section{Claim} Every natural number is itself. \cite{example}."
        paper = self.file("notes/paper.tex", text)
        self.file("notes/references.bib", "@article{example,author={Fixture, A.},title={An example},year={2026}}")
        self.record("notes/paper.json", {"id": "art:identity", "sources": [
            {"id": "art:identity", "path": "notes/paper.tex", "sha256": paper}]})
        lean = "theorem identity (n : Nat) : n = n := rfl\ntheorem previous : 0 = 0 := identity 0\n"
        files = {
            "Proof.lean": self.file("Proof.lean", lean),
            "lean-toolchain": self.file("lean-toolchain", "leanprover/lean4:v4.37.0-rc1\n"),
            "lakefile.toml": self.file("lakefile.toml", 'name = "example"\n[[lean_lib]]\nname = "Proof"\n'),
        }
        self.record("correspondence.json", {
            "format": "autoformalizer.repository-correspondence.v1", "article": "art:identity",
            "sources": {"art:identity": paper}, "build_inputs": files,
            "modules": {"Proof": {"path": "Proof.lean", "sha256": files["Proof.lean"]}},
            "correspondence": {"verdict": "match", "summary": "One checked claim.", "unmatched": [],
                               "matches": [{"source_id": "art:identity", "module": "Proof", "declaration": "identity",
                                            "explanation": "The statement is reflexivity."}]},
            "verification": {"build": {"passed": True}, "axioms": {"passed": True, "axioms": {"identity": []},
                             "declaration_modules": {"identity": "Proof"}}},
        })
        self.record("autoformalizer.json", {
            "format": "autoformalizer.repository.v1", "name": "example", "title": "Example edition",
            "articles": [{"manifest": "notes/paper.json", "correspondence": "correspondence.json"}],
        })
        self.commit()
        return lean

    def test_reader_opens_checked_artifacts_without_authoring_routes(self):
        lean = self.publish()
        edition = load_library(self.root)
        identity, = edition.documents
        self.file("Proof.lean", "-- A later working copy\n")
        server = self.enterContext(make_server(edition, 0))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.shutdown)
        conn = HTTPConnection("127.0.0.1", server.server_port)
        self.addCleanup(conn.close)

        def get(path):
            conn.request("GET", path)
            response = conn.getresponse()
            self.assertEqual(response.status, 200)
            return response.read()

        body = get("/")
        self.assertIn(b'data-viewer="true"', body)
        self.assertNotIn(b'>Activity</a>', body)
        self.assertTrue(get("/vendor/tex-svg.js"))
        row, = json.loads(get("/api/articles?outline=1"))
        self.assertEqual(row["snippets"][0]["id"], "art:identity")
        route = f"/api/annotations/{identity}"
        self.assertEqual(json.loads(get(route + "/presentation"))["bibliography"]["example"]["title"], "An example")
        self.assertEqual(json.loads(get(route + "/source?module=Proof&declaration=identity"))["source"], lean)
        self.assertEqual(json.loads(get(route + "/passage?match_index=0"))["declaration"], "identity")
        node = json.loads(get("/api/library/explorer?module=Proof&declaration=identity"))["node"]
        self.assertEqual(node["axioms"], [])
        self.assertEqual(node["citations"][0]["id"], identity)
        conn.request("GET", "/api/runs")
        unavailable = conn.getresponse()
        self.assertEqual(unavailable.status, 404)
        unavailable.read()
        conn.request("POST", "/api/contributions", body="{}")
        blocked = conn.getresponse()
        self.assertEqual(blocked.status, 405)
        blocked.read()

    def test_reader_rejects_tampered_committed_evidence(self):
        self.publish()
        self.file("Proof.lean", "theorem forged : True := trivial\n")
        self.commit()
        with self.assertRaisesRegex(ValueError, "Companion file has changed"):
            load_library(self.root)

    def test_zip_adds_indexed_proofs_and_rejects_a_different_checkout(self):
        lean = self.publish()
        edition = load_library(self.root)
        path = self.root / INDEX_FILENAME
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript("""
                PRAGMA user_version=1;
                CREATE TABLE revisions(library,revision,package);
                CREATE TABLE modules(library,revision,module,version,path);
                CREATE TABLE declarations(version,name,kind,signature,location,axioms,fields);
                CREATE TABLE edges(version,caller,target,target_module);
                CREATE TABLE source_links(version,spans);
                INSERT INTO declarations VALUES ('v','identity','Theorem','Nat','[0,0,0,39]','[]','[]');
                INSERT INTO declarations VALUES ('v','previous','Theorem','0 = 0','[1,0,1,38]','[]','[]');
                INSERT INTO edges VALUES ('v','previous','identity','Proof');
                INSERT INTO edges VALUES ('v','previous','Eq','Init.Prelude');
                INSERT INTO source_links VALUES ('v','{"previous":[[28,36,"Proof","identity"]]}');
            """)
            db.execute("INSERT INTO revisions VALUES ('local-alias',?,'example')", (edition.revision,))
            db.execute("INSERT INTO modules VALUES ('local-alias',?,'Proof','v','Proof.lean')", (edition.revision,))
        archive = self.root / "test.zip"
        with ZipFile(archive, "w") as zipped:
            zipped.write(path, INDEX_FILENAME)
        with open_index(edition, archive) as index:
            reader = Reader(edition, index=index)
            self.assertEqual(reader.browse({})["total"], 2)
            node = reader.browse({"declaration": "previous"})["node"]
            self.assertEqual(node["source"], lean)
            self.assertEqual(node["excerpt"], lean.splitlines()[1])
            self.assertEqual(node["dependencies"], [
                {"module": "Init.Prelude", "name": "Eq", "available": False},
                {"module": "Proof", "name": "identity"},
            ])
            start, end, _, _ = node["source_links"][0]
            self.assertEqual(node["excerpt"][start:end], "identity")
            node = reader.browse({"declaration": "identity"})["node"]
            self.assertEqual(node["callers"], [{"module": "Proof", "name": "previous"}])
            self.assertEqual(len(node["citations"]), 1)
        self.file("README.md", "New edition")
        self.commit()
        with self.assertRaisesRegex(ValueError, "different Git revision"):
            with open_index(load_library(self.root), archive):
                self.fail("The index was accepted for a different commit")
