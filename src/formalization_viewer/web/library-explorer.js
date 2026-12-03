"use strict";

function libraryIndexControl() {
  const controls = element("div", "explorer-index-controls");
  const button = element("button", "secondary", "Refresh library index");
  const status = element("span", "muted");
  status.setAttribute("role", "status");
  button.type = "button";
  controls.append(button, status);
  $("status").after(controls);
  async function update(start) {
    button.disabled = true;
    const url = "api/library/index";
    try {
      let job = start ? await post(url, {}) : await read(url);
      const refreshResults = start || job.status === "running";
      while (job.status === "running") {
        status.textContent = "Indexing the shared library…";
        await new Promise((resolve) => setTimeout(resolve, 1000));
        job = await read(url);
      }
      if (job.status === "complete") {
        status.textContent =
          job.declarations.toLocaleString() + " declarations indexed at " + job.revision.slice(0, 10);
        if (refreshResults) location.reload();
      } else if (job.status === "error") status.textContent = job.error;
      else status.textContent = "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = () => update(true);
  update(false);
}

// Lean names can occur in independently compiled modules. A board fixes the
// revision once and identifies each declaration by its full name and module.
function libraryBoardKey(node) {
  return JSON.stringify([node.module, node.name]);
}

function libraryBoardNode(data) {
  const n = data.node;
  const fields = n.fields.map((name) => ({ name, module: n.module }));
  const targets = [...fields, ...(n.constructors || []), ...n.dependencies, ...(n.symbols || [])]
    .filter((target) => target.available !== false);
  const components = [...new Set(targets.map(libraryBoardKey))];
  const names = new Map();
  for (const t of targets) {
    const key = libraryBoardKey(t);
    if (!names.has(t.name)) names.set(t.name, key);
    else if (names.get(t.name) !== key) names.set(t.name, null);
  }
  return { data, fields, names, node: { components }, indexed: !data.archived };
}

function explorerSource(node, card) {
  const pre = element("pre", "explorer-term");
  const ranges = new Map();
  for (const [start, end, module, name] of node.source_links || []) {
    const range = start + "," + end,
      key = libraryBoardKey({ module, name });
    const prior = ranges.get(range);
    if (!prior) ranges.set(range, { start, end, key });
    else if (prior.key !== key) prior.key = null;
  }
  let pos = 0;
  // A notation can overlap a smaller identifier. Link the innermost
  // unambiguous occurrence and preserve the exact spelling and whitespace.
  const ordered = [...ranges.values()].sort((a, b) => a.end - b.end || b.start - a.start);
  for (const { start, end, key } of ordered) {
    if (!key || start < pos || end <= start || end > node.excerpt.length) continue;
    pre.append(
      document.createTextNode(node.excerpt.slice(pos, start)),
      componentButton(node.excerpt.slice(start, end), key, card, "lean-term-link"),
    );
    pos = end;
  }
  pre.append(document.createTextNode(node.excerpt.slice(pos)));
  return pre;
}

function boardRelations(card, title, targets) {
  const group = element("details", "card-components");
  group.append(element("summary", "", title + " (" + targets.length + ")"));
  let shown = 0;
  function more() {
    for (const t of targets.slice(shown, shown + 60)) {
      group.append(t.available === false
        ? element("code", "unavailable-reference muted", t.name)
        : componentButton(t.name, libraryBoardKey(t), card));
    }
    shown = Math.min(shown + 60, targets.length);
    if (shown < targets.length) {
      const next = textButton("Show more", () => {
        next.remove();
        more();
      });
      group.append(next);
    }
  }
  group.addEventListener("toggle", () => {
    if (group.open && !shown) more();
  });
  return group;
}

// Load the typesetter only when the board actually shows a cited passage.
let explorerMathReady;
function loadExplorerMath() {
  if (!explorerMathReady)
    explorerMathReady = (async () => {
      for (const src of ["mathjax-config.js", "vendor/tex-svg.js"]) {
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = src;
          script.onload = resolve;
          script.onerror = () => reject(new Error("Could not load the math renderer."));
          document.head.append(script);
        });
      }
      await MathJax.startup.promise;
    })().catch((error) => {
      explorerMathReady = null;
      throw error;
    });
  return explorerMathReady;
}

function statementInspector(revision, nodeData, root) {
  const panel = element("aside", "statement-inspector");
  const heading = element("h2", "", "Article statement");
  heading.id = "article-statement-title";
  panel.setAttribute("aria-labelledby", heading.id);
  const name = element("code", "inspected-name");
  name.setAttribute("aria-live", "polite");
  const choices = element("label", "reader-field", "Linked passage");
  const select = element("select");
  choices.append(select);
  const passage = element("div", "inspected-passage");
  const comments = element("div", "inspected-comments");
  panel.append(heading, name, choices, passage, comments);
  const threads = new Map(),
    selected = new Map(),
    passages = new Map();
  let active,
    serial = 0,
    mathQueue = Promise.resolve();

  function clearPassage(message) {
    window.MathJax?.typesetClear?.([passage]);
    passage.replaceChildren(element("p", "muted", message));
  }
  async function showPassage(c) {
    const request = ++serial;
    const key = c.id + "/" + c.match_index;
    selected.set(active, key);
    clearPassage("Loading passage…");
    const href = "articles?id=" + encodeURIComponent(c.id) + "#lean-match-" + (c.match_index + 1);
    try {
      if (!passages.has(key))
        passages.set(
          key,
          read(
            "api/annotations/" +
              encodeURIComponent(c.id) +
              "/passage?" +
              new URLSearchParams({ match_index: c.match_index }),
          ).catch((error) => {
            passages.delete(key);
            throw error;
          }),
        );
      const data = await passages.get(key);
      if (request !== serial) return;
      if (libraryBoardKey({ module: data.module, name: data.declaration }) !== active)
        throw new Error("The selected passage refers to a different declaration.");
      const prose = linkedProse(data.text, data.excerpt ? [{ source_excerpt: data.excerpt }] : [], null, {
        highlight: true,
      });
      const title = element("h3", "", data.source);
      passage.replaceChildren(element("small", "muted", data.article), title);
      if (c.revision !== revision)
        passage.append(
          element(
            "p",
            "notice",
            "This passage was matched at library revision " + c.revision.slice(0, 10) + ".",
          ),
        );
      passage.append(prose, link("Read in article", href));
      if (data.excerpt) passage.append(details("Exact matched text", element("pre", "", data.excerpt)));
      mathQueue = mathQueue
        .then(async () => {
          await loadExplorerMath();
          if (request !== serial) return;
          configureArticleMath(data);
          await MathJax.typesetPromise([prose]);
          if (request !== serial) { MathJax.typesetClear([prose]); return; }
          for (const item of MathJax.startup.document.getMathItemsWithin([prose])) {
            if (item.typesetRoot.querySelector('[data-mml-node="merror"]')) {
              const original = element("code", "original-formula", item.math);
              original.title = "Original TeX for this formula";
              item.typesetRoot.replaceChildren(original);
            }
          }
          fitArticleMath(passage);
        })
        .catch((error) => {
          if (request === serial) passage.append(element("p", "muted", error.message));
        });
    } catch (error) {
      if (request === serial)
        passage.replaceChildren(
          element("p", "notice", error.message),
          textButton("Retry", () => showPassage(c)),
          link("Read in article", href),
        );
    }
  }
  async function onSelect(key) {
    if (active === key) return;
    active = key;
    const request = ++serial;
    const [module, declaration] = JSON.parse(key);
    name.textContent = declaration;
    choices.hidden = true;
    select.replaceChildren();
    clearPassage("Loading passages…");
    if (!threads.has(key)) threads.set(key, statementComments(revision, module, declaration));
    comments.replaceChildren(threads.get(key));
    try {
      const { data } = await nodeData(key);
      if (request !== serial) return;
      const citations = [...data.node.citations].sort(
        (a, b) =>
          Number(b.revision === revision) - Number(a.revision === revision) ||
          Number(a.source_is_context) - Number(b.source_is_context),
      );
      if (!citations.length) {
        clearPassage("No article passage is linked to this declaration.");
        return;
      }
      const fromArticle = key === root ? query.get("annotation") + "/" + query.get("match") : null;
      for (const [i, c] of citations.entries()) {
        const label =
          (c.source_title || c.source_id) +
          " · " +
          c.article +
          " · match " +
          (c.match_index + 1) +
          " · " +
          c.revision.slice(0, 10);
        select.add(new Option(label, String(i)));
      }
      const preferred = selected.get(key) || fromArticle;
      select.selectedIndex = Math.max(
        0,
        citations.findIndex((c) => c.id + "/" + c.match_index === preferred),
      );
      choices.hidden = citations.length === 1;
      select.onchange = () => showPassage(citations[select.selectedIndex]);
      showPassage(citations[select.selectedIndex]);
    } catch (error) {
      if (request === serial)
        passage.replaceChildren(
          element("p", "notice", error.message),
          textButton("Retry", () => {
            active = null;
            onSelect(key);
          }),
        );
    }
  }
  return { panel, onSelect };
}

function showLibraryBoard(initial) {
  const revision = initial.revision;
  const root = libraryBoardKey(initial.node);
  const cache = new Map([[root, Promise.resolve(libraryBoardNode(initial))]]);
  function nodeData(key) {
    if (!cache.has(key)) {
      const [module, declaration] = JSON.parse(key);
      const params = new URLSearchParams({ revision, module, declaration });
      cache.set(
        key,
        read("api/library/explorer?" + params)
          .then((data) => {
            if (data.revision !== revision || libraryBoardKey(data.node) !== key)
              throw new Error("The index returned a different declaration or revision.");
            return libraryBoardNode(data);
          })
          .catch((error) => {
            cache.delete(key);
            throw error;
          }),
      );
    }
    return cache.get(key);
  }

  async function render(card) {
    const { data, names, fields } = await nodeData(card.name);
    if (!card.node.isConnected) return;
    const n = data.node,
      body = card.content;
    card.origin.textContent = n.kind + " · " + n.module;
    body.replaceChildren();
    const info = element("p", "binder-info muted");
    info.setAttribute("role", "status");
    if (n.fragments?.length)
      body.append(
        renderTerm(n.fragments, card, (name) => names.get(name), info),
        info,
      );
    else if (n.signature) body.append(element("pre", "explorer-term", n.signature));
    if (n.excerpt) {
      const source = details(
        n.kind === "Theorem" ? "Declaration and proof" : "Lean source",
        explorerSource(n, card),
      );
      source.open = n.kind === "Definition";
      body.append(source);
    }
    if (data.archived) {
      if (!data.portable)
        body.append(element("p", "muted", "This archived revision has source evidence only."));
      if (data.current_module)
        body.append(
          link(
            "Explore current declaration",
            libraryLink(data.current, data.current_module, n.name, "explorer"),
          ),
        );
    }
    for (const [title, targets] of [
      ["Structure fields", fields],
      ["Constructors", n.constructors || []],
      ["Dependencies", n.dependencies],
      ["Used by", n.callers],
    ]) {
      if (targets.length) body.append(boardRelations(card, title, targets));
    }
    body.append(link("Library entry", libraryLink(revision, n.module, n.name)));
  }

  // A bookmark opened without a revision starts at the published head. All
  // navigation from this board uses the resolved revision, including refresh.
  const url = new URL(location.href);
  url.searchParams.set("revision", revision);
  url.searchParams.set("module", initial.node.module);
  history.replaceState(null, "", url);
  document.title = initial.node.name + " · Lean Explorer";
  $("title").textContent = initial.node.name;
  const actions = element("nav", "declaration-actions");
  actions.append(link("Find a declaration", "explorer?" + new URLSearchParams({ revision })));
  if ((initial.archived && !initial.portable) || revision !== initial.current)
    actions.append(link("Browse current Explorer", "explorer"));
  const board = element("section", "definition-board");
  board.id = "definition-board";
  board.setAttribute("aria-labelledby", "board-title");
  const inspector = statementInspector(revision, nodeData, root);
  const workspace = element("div", "library-board-workspace");
  workspace.append(board, inspector.panel);
  content.append(actions, workspace);
  setupBoard({ nodeData, render, onSelect: inspector.onSelect, label: (key) => JSON.parse(key)[1] });
  resetBoard(root);
}
