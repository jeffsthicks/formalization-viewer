"""Serve the standalone reader over localhost."""

import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import parse_qsl, urlsplit

from . import articles
from .explorer_index import open_index
from .manifest import load_library
from .reader import Reader


ASSETS = Path(__file__).with_name("web")
ANNO = re.compile(r"/api/annotations/([0-9a-f]{64})(/source|/presentation|/passage|/figure)?")
PAGE_CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
SVG_CSP = ("sandbox; default-src 'none'; style-src 'unsafe-inline'; "
           "img-src data:; frame-ancestors 'none'")
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml"}
STATIC = {"/": "annotations.html", "/articles": "annotations.html", "/snippets": "annotations.html",
          "/library": "library.html", "/explorer": "library.html"}
STATIC.update({"/" + name: name for name in (
    "annotations.js", "article.js", "board.js", "favicon.svg", "library.js", "library-explorer.js",
    "mathjax-config.js", "service.js", "style.css", "vendor/tex-svg.js",
)})


def static_asset(name, *, standalone=False):
    data = (ASSETS / name).read_bytes()
    if standalone and name.endswith(".html"):
        data = data.replace(b"<body>", b'<body data-read-only="true" data-viewer="true">', 1)
        data = data.replace(b'<a href="activity">Activity</a>', b"", 1)
        data = data.replace(b'<script src="library-updates.js" defer></script>', b"", 1)
        data = data.replace(b"Autoformalizer</title>", b"Formalization Viewer</title>", 1)
    return data


def make_server(edition, port=3401, *, index=None):
    reader = Reader(edition, index=index)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def send(self, status, value, mime="application/json; charset=utf-8", *, etag=None, policy=PAGE_CSP, download=False):
            data = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", policy)
            self.send_header("Cache-Control", "private, no-cache" if etag else "no-store")
            if etag:
                self.send_header("ETag", etag)
            if download:
                self.send_header("Content-Disposition", 'attachment; filename="article-annotation.json"')
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                self.close_connection = True

        def do_GET(self):
            port = self.server.server_port
            if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
                self.send(403, {"error": "Use the local Viewer address"})
                return
            request = urlsplit(self.path)
            route = request.path
            if self.headers.get("Sec-Fetch-Site") == "cross-site" and not (
                    route in STATIC and self.headers.get("Sec-Fetch-Mode") == "navigate"):
                self.send(403, {"error": "Cross-site requests are not supported"})
                return
            try:
                query = dict(parse_qsl(request.query, max_num_fields=32))
                if route in STATIC:
                    name = STATIC[route]
                    data = static_asset(name, standalone=True)
                    etag = '"' + hashlib.sha256(data).hexdigest() + '"'
                    if self.headers.get("If-None-Match") == etag:
                        self.send(304, b"", TYPES[Path(name).suffix], etag=etag)
                    else:
                        self.send(200, data, TYPES[Path(name).suffix], etag=etag)
                    return
                if route == "/api/articles":
                    result = reader.inventory(include_snippets=query.get("outline") == "1")
                elif route == "/api/article-repositories":
                    result = [edition.name]
                elif route == "/api/annotations":
                    result = reader.citations(query["declaration"]) if "declaration" in query else reader.inventory()
                elif route in ("/api/library", "/api/library/explorer"):
                    result = reader.browse(query)
                elif route == "/api/library/comments":
                    result = {"comments": [], "read_only": True}
                elif annotation := ANNO.fullmatch(route):
                    identity, action = annotation.groups()
                    if action == "/figure":
                        doc = reader.document(identity)
                        svg = articles.article_figure(reader.checkout, doc["article"], query.get("source_id", ""))
                        self.send(200, svg, TYPES[".svg"], policy=SVG_CSP)
                        return
                    result = reader.annotation(identity, action, query)
                    self.send(200, result, download=action is None and "download" in query)
                    return
                else:
                    raise FileNotFoundError("Unknown page")
                self.send(200, result)
            except FileNotFoundError as error:
                self.send(404, {"error": str(error)})
            except (OSError, ValueError, sqlite3.Error) as error:
                self.send(422, {"error": str(error)})

        def read_only(self):
            self.close_connection = True
            self.send(405, {"error": "The Viewer is read only"})

        do_POST = do_PUT = do_PATCH = do_DELETE = read_only

        def log_message(self, *_):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def serve(repository, port=3401, *, index_archive=None):
    edition = load_library(repository) if isinstance(repository, (str, Path)) else repository
    with open_index(edition, index_archive) as index, make_server(edition, port, index=index) as server:
        print(f"{edition.title} Viewer: http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
