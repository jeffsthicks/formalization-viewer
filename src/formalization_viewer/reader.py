"""Read-only article and declaration queries over an edition."""

import re

from . import articles
from .lean_preview import declaration_preview


class Reader:
    def __init__(self, edition, *, index=None):
        self.edition = edition
        self.index = index
        self.checkout = edition.root, edition.revision
        self.declarations = {}
        self.owners = {}
        for identity, document in edition.documents.items():
            article = document["article"]
            sources = {source["id"]: source for source in article["sources"]}
            for label in sources:
                owner = self.owners.get(label)
                if owner is None or article["id"] == label:
                    self.owners[label] = identity
            for match_index, match in enumerate(document["correspondence"]["matches"]):
                source = sources[match["source_id"]]
                citation = {
                    "id": identity, "article": article["id"], "library": edition.name, "revision": edition.revision,
                    "module": match["module"], "match_index": match_index, "source_id": source["id"],
                    "source_excerpt": match.get("source_excerpt"), "source_title": articles.source_title(source["text"], source["id"]),
                    "source_is_context": bool(re.search(r'^%type:\s*"context"', source["text"], re.M)),
                }
                self.declarations.setdefault((match["module"], match["declaration"]), []).append(citation)
        if index:
            self.extra_declarations = sorted(self.declarations.keys() - index.names)
            self.available_declarations = index.names.union(self.declarations)

    def inventory(self, *, include_snippets=False):
        rows = []
        for identity, document in self.edition.documents.items():
            article, report = document["article"], document["correspondence"]
            root = next((source for source in article["sources"] if source["id"] == article["id"]), article["sources"][0])
            row = {"id": identity, "article": article["id"], "library": self.edition.name, "revision": self.edition.revision,
                   "source_revision": article["revision"], "repository": article["repository"], "created_at": 0,
                   "title": article.get("title") or articles.source_title(root["text"], article["id"]),
                   "matched": len({match["source_id"] for match in report["matches"]}),
                   "context": len(report.get("context_only", [])), "open": len(report.get("unmatched", [])),
                   "human_review": self.edition.reviews[identity], "verdict": report["verdict"]}
            if include_snippets:
                row["snippets"] = articles.snippet_outline(article["sources"])
            rows.append(row)
        return rows

    def document(self, identity, *, download=False):
        try:
            stored = self.edition.documents[identity]
        except KeyError as error:
            raise FileNotFoundError("Unknown annotation") from error
        doc = {**stored, "id": identity, "human_review": self.edition.reviews[identity],
               "human_reviews": [], "pair_reviews": [], "component_reviews": [], "assessments": [], "history": []}
        return doc if download else {**doc, "read_only": True, "retained": True}

    def citations(self, declaration):
        return [citation for (_, name), rows in self.declarations.items() if name == declaration for citation in rows]

    def annotation(self, identity, action, query, *, preview_state=None):
        doc = self.document(identity, download="download" in query)
        if action == "/source":
            module, declaration = query.get("module", ""), query.get("declaration", "")
            if not any(match["module"] == module and match["declaration"] == declaration
                       for match in doc["correspondence"]["matches"]):
                raise ValueError("Choose a declaration in this annotation")
            return self.source(module, declaration)
        if action in ("/presentation", "/passage"):
            rows, formatting = articles.article_presentation(self.checkout, doc)
            if action == "/passage":
                return {**articles.matched_passage(doc, rows, int(query.get("match_index", "-1"))),
                        "macros": formatting["macros"]}
            local_ids = {source["id"] for source in doc["article"]["sources"]}
            targets = {label: self.owners[label] for label in articles.snippet_labels(rows)
                       if label not in local_ids and label in self.owners}
            return {**formatting, "rows": rows, "snippet_targets": targets,
                    "figures": articles.article_figures(self.checkout, doc["article"], preview_state=preview_state)}
        return doc

    def source(self, module, declaration):
        path, source, package = self.edition.modules[module]
        return {"path": path, "source": source, "package": package, "revision": self.edition.revision,
                "preview": declaration_preview(source, declaration)}

    def browse(self, query):
        name, revision = self.edition.name, self.edition.revision
        if query.get("revision") not in (None, "", revision):
            raise ValueError("Unknown published library revision")
        base = dict(library=name, revision=revision, current=revision, package=name, archived=True, portable=True)
        declaration, module = query.get("declaration", ""), query.get("module", "")
        namespace, search = query.get("namespace", ""), query.get("search", "")
        if self.index and not declaration:
            return {**base, "archived": False, "package": self.index.package, **self.index.inventory(
                search, module, namespace, query.get("offset", "0"), self.extra_declarations
            )}
        if declaration:
            if self.index and (node := self.index.node(module, declaration)):
                node["citations"] = self.declarations.get((node["module"], declaration), [])
                # Keep external relationships visible while linking only to available source.
                for key in ("dependencies", "callers", "symbols", "constructors"):
                    for item in node.get(key, []):
                        if (item["module"], item["name"]) not in self.available_declarations:
                            item["available"] = False
                node["fields"] = [name for name in node["fields"]
                                  if (node["module"], name) in self.available_declarations]
                node["source_links"] = [span for span in node.get("source_links", [])
                                        if tuple(span[2:]) in self.available_declarations]
                return {**base, "archived": False, "package": self.index.package, "node": node}
            if not module:
                candidates = [m for m, n in self.declarations if n == declaration]
                if len(candidates) == 1:
                    module = candidates[0]
            uses = self.declarations.get((module, declaration))
            if not uses:
                raise ValueError("Choose a declaration linked to this published revision")
            resolved = self.source(module, declaration)
            preview = resolved["preview"]
            document = self.edition.documents[uses[0]["id"]]
            axioms = document["verification"]["axioms"]["axioms"].get(declaration)
            return {**base, "node": dict(name=declaration, module=module, path=resolved["path"], kind="Published declaration",
                                       signature=preview.get("text", ""), source=resolved["source"], excerpt="",
                                       line=preview.get("line"), dependencies=[], callers=[], citations=uses, fields=[], axioms=axioms)}
        search = search.casefold()
        offset = max(0, int(query.get("offset", "0")))
        results = [
            {"module": m, "name": n, "kind": "Audited declaration", "signature": ""}
            for m, n in sorted(self.declarations, key=lambda pair: (pair[1], pair[0]))
            if (not module or m == module) and (not namespace or n.startswith(namespace + ".")) and search in n.casefold()
        ]
        return {**base, "modules": sorted(self.edition.modules), "total": len(results), "results": results[offset:offset + 80]}
