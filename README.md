# Formalization Viewer

Open a published formalization library to compare the exact article snippets
with their linked Lean statements and proofs. The Viewer displays the retained
correspondence, build and axiom evidence, and recorded human review.

## Open a library

Install the Viewer with Python 3.11 or later and Git on your path.

```sh
python -m pip install /path/to/formalization-viewer
formalization-viewer /path/to/paper
```

Open the local address printed by the command. A Git bundle can be cloned first.
Pass `--check` to check a library without starting the server, or `--port` to choose
another local port. Restart the Viewer after switching the checkout to another
revision. Reading works offline with the installed Viewer and the checkout.

### Browse the Lean index

Pass the ZIP exported by Autoformalizer for the same library commit.

```sh
formalization-viewer /path/to/paper --index /path/to/paper.lean-index.zip
```

The Viewer also discovers `paper.lean-index.zip` next to a checkout named `paper`.
It unpacks the SQLite database into a temporary directory and opens it read
only. The index adds declaration search, links in proof source, dependencies, and
callers for the declarations available in the library. Article links and cited
Lean source remain available on checkouts without an index.

## Published format

A formalization library pins articles, correspondence, and Lean evidence in
`autoformalizer.json` using `autoformalizer.repository.v1`. The Viewer reads the
committed manifest and validates the exact source hashes and correspondence.
It uses the recorded Lean results to present the edition. Readers can inspect
the original proof sources and make their own correspondence judgment.

For HTML citations, put `references.bib` beside an article manifest. Put
committed TikZ SVG assets beside their snippet collection under
`tags/figures/` or `tags/diagrams/`. Viewer captions are rendered from the
exact TeX.
