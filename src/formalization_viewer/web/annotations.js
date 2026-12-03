"use strict";
const content = document.getElementById("content");
const message = document.getElementById("message");
const heading = document.getElementById("heading");
function reviewLabel(decision) {
  return decision === "pending" ? "unreviewed" : decision.replaceAll("_", " ");
}
function leanSource(api, match, revision, elaborate = true) {
  const panel = element("div");
  const box = details(match.declaration, panel);
  box.addEventListener("toggle", async () => {
    if (!box.open || panel.childNodes.length) return;
    panel.textContent = "Loading Lean source…";
    try {
      const result = await read(
        api + "/source?" + new URLSearchParams({ module: match.module, declaration: match.declaration }),
      );
      panel.replaceChildren();
      if (result.current_declaration) {
        const current = result.current_declaration;
        panel.append(link("Explore current declaration",
          libraryLink(current.revision, current.module, current.declaration, "explorer")));
      }
      if (result.preview.available) {
        const preview = result.preview;
        const code = [...preview.context, preview.text].join("\n\n");
        panel.append(
          element("small", "muted", result.path + " · line " + preview.line),
          element("pre", "code", code),
          details("Full Lean module", element("pre", "code", result.source)),
        );
      } else {
        panel.append(
          element("small", "muted", "Full Lean module · " + result.path),
          element("pre", "code", result.source),
        );
      }
      if (!elaborate) return;
      const url =
        "api/library?" +
        new URLSearchParams({ revision, module: match.module, declaration: match.declaration });
      read(url)
        .then(({ node }) => {
          if (node.fragments?.length)
            panel.append(
              details(
                "Elaborated Lean statement",
                signature(
                  node.signature,
                  [...node.dependencies, ...(node.symbols || [])],
                  revision,
                  node.fragments,
                ),
              ),
            );
          if (node.excerpt)
            panel.append(details("Declaration and proof", element("pre", "code", node.excerpt)));
        })
        .catch(() => {}); // The pinned module remains readable from an archival admission.
    } catch (error) {
      panel.textContent = error.message;
    }
  });
  return box;
}

function renderPassages(doc, presentation, inspect, api = null) {
  const sources = new Map(doc.article.sources.map((s) => [s.id, s]));
  const numberSections = doc.article.id.startsWith("art:") || sourceType(sources.get(doc.article.id)) === "article";
  const layout = articleLayout(presentation.rows, sources, row => row.source_id, numberSections);
  const targets = new Map(Object.entries(presentation.snippet_targets || {}));
  const matches = doc.correspondence.matches || [];
  const paper = element("article", "paper-prose");
  paper.setAttribute("aria-labelledby", "heading");
  const shown = new Set();
  const figures = new Set(presentation.figures || []);
  const citations = articleBibliography(presentation.bibliography);
  const options = { references: layout.references, ...citations.options };
  for (const [index, row] of presentation.rows.entries()) {
    const source = sources.get(row.source_id);
    const first = !shown.has(source.id);
    const part = element("div", "annotation-part");
    part.dataset.passage = source.id;
    part.dataset.snippetRow = index;
    let text = row.text.trim();
    let proofHeading;
    if (first) {
      shown.add(source.id);
      part.id = source.id;
      part.tabIndex = -1;
      if (source.id === doc.article.id && !numberSections && sectionCommand.test(text)) {
        text = readerText(text, heading.textContent);
      } else if (
        source.id !== doc.article.id &&
        ["article", "exposition", "construction"].includes(sourceType(source)) &&
        sourceTitle(source) !== source.id &&
        !layout.headings[index].length
      ) {
        part.append(articleProse(sourceTitle(source), options, element("h2", "source-title")));
      } else {
        const environment = snippetEnvironmentHeading(source, text, {
          ...options, nativeItem: layout.nativeItems[index], hasExplicitItem: numberSections && layout.explicitItems.has(source.id),
        });
        if (environment) {
          part.classList.add("snippet-environment");
          if (sourceType(source) === "proof") proofHeading = environment;
          else part.append(environment);
        }
      }
    }
    if (row.warning) part.append(element("p", "notice", row.warning));
    const excerpts = [];
    matches.forEach((m, index) => {
      if (m.source_id !== source.id || !m.source_excerpt) return;
      // A quotation can cross an included equation. Anchor its unique source fragments.
      for (const fragment of m.source_excerpt.split(/\\(?:input|include)\s*\{[^{}]+\}/)) {
        const quote = fragment.trim();
        const start = source.text.indexOf(quote);
        if (quote && start >= 0 && start === source.text.lastIndexOf(quote) && text.includes(quote)) {
          excerpts.push({ ...m, source_excerpt: quote, index });
        }
      }
    });
    if (text.trim()) {
      const body = linkedProse(text, excerpts, null, {
        ...options,
        rowHeadings: layout.headings[index],
        rowItems: layout.items[index],
        figureUrl: api && !row.warning && figures.has(source.id)
          ? api + "/figure?" + new URLSearchParams({source_id: source.id}) : null,
        snippetHref: (label) =>
          targets.has(label) && (doc.library_base || "") + "articles?id=" + targets.get(label) + "#" + encodeURIComponent(label),
        passageHref: (i) => "#lean-match-" + (excerpts[i].index + 1),
        inspect: (i, anchor) => inspect(excerpts[i].index, anchor),
      });
      if (proofHeading) body.prepend(proofHeading);
      part.append(body);
    }
    paper.append(part);
  }
  citations.appendTo(paper);
  content.append(paper);
}

function matchDetails(doc, api, index) {
  const m = doc.correspondence.matches[index];
  const mapping = element("section", "annotation-mapping");
  const libraryBase = doc.library_base || "";
  if (api) {
    const box = leanSource(api, m, doc.library.revision, !libraryBase && !doc.retained);
    box.open = true;
    const links = element("nav", "declaration-actions");
    const origin = new URLSearchParams({annotation:doc.id, match:String(index)});
    links.append(link("Open in Explorer", libraryLink(doc.library.revision, m.module, m.declaration, libraryBase + "explorer") + "&" + origin),
      link("Open in library", libraryLink(doc.library.revision, m.module, m.declaration, libraryBase + "library")));
    mapping.append(links, box);
    if (!doc.read_only) mapping.append(statementComments(doc.library.revision, m.module, m.declaration));
  } else {
    mapping.append(element("code", "", m.declaration));
  }
  mapping.append(element("p", "", m.explanation));
  if (m.source_excerpt) mapping.append(details("Matched passage", element("pre", "", m.source_excerpt)));
  else mapping.append(element("small", "muted", "Match applies to the whole passage"));
  if (api && !doc.read_only) {
    const decisions = (doc.pair_reviews || []).filter(
      (r) =>
        r.source_id === m.source_id &&
        r.module === m.module &&
        r.declaration === m.declaration &&
        (r.match_index == null || r.match_index === index),
    );
    mapping.append(
      reviewForm(api, doc, m, decisions, index),
      contributionForm("Revise this correspondence", {
        annotation: doc.id,
        source_id: m.source_id,
        module: m.module,
        declaration: m.declaration,
        match_index: index,
      }),
    );
  }
  if (api) mapping.append(link("Passages using " + m.declaration,
    libraryBase + "articles?" + new URLSearchParams({ declaration: m.declaration })));
  return mapping;
}

async function showPaper(doc, api, presentation, overview) {
  document.body.classList.add("reading-paper");
  const sources = new Map(doc.article.sources.map((s) => [s.id, s]));
  const root = sources.get(doc.article.id);
  heading.textContent = doc.article.title || sourceTitle(root) || doc.article.id;
  document.title = heading.textContent + " · Annotated articles";
  const panel = document.getElementById("reader-panel");
  const toolbar = document.getElementById("article-tools");
  const close = document.getElementById("reader-close");
  const passage = document.getElementById("reader-source");
  const declaration = document.getElementById("reader-declaration");
  const inspection = document.getElementById("reader-inspection");
  const scroller = panel.querySelector(".reader-panel-scroll");
  const matches = doc.correspondence.matches || [];
  const latest = doc.assessments?.at(-1)?.report || doc.correspondence;
  const matchViews = new Map(),
    passageViews = new Map();
  let opener, marked;
  const ordered = new Set([...presentation.rows.map((r) => r.source_id), ...sources.keys()]);
  passage.add(new Option("Whole article", ""));
  for (const id of ordered) {
    const gap = latest.unmatched?.some((m) => m.source_id === id);
    passage.add(new Option(sourceTitle(sources.get(id)) + (gap ? " · open claim" : ""), id));
  }

  function passageDetails(id) {
    if (passageViews.has(id)) return passageViews.get(id);
    const s = sources.get(id);
    const view = element("section", "passage-tools");
    for (const gap of latest.unmatched || []) {
      if (gap.source_id === id) view.append(element("p", "notice", gap.reason));
    }
    const context = doc.correspondence.context_only?.find((c) => c.source_id === id);
    if (context) view.append(element("p", "", context.reason));
    view.append(
      details("Exact source", element("small", "muted", s.path || s.id), element("pre", "", s.text)),
    );
    if (api && !doc.read_only) view.append(contributionForm("Revise this passage", { annotation: doc.id, source_id: id }));
    const go = link("Go to passage", "#" + encodeURIComponent(id));
    go.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      dismiss(false);
      document.getElementById(id)?.focus({ preventScroll: true });
    });
    view.append(go);
    passageViews.set(id, view);
    return view;
  }
  function showPanel(id, index, trigger) {
    if (trigger) opener = trigger;
    const indices = matches.map((m, i) => (m.source_id === id ? i : -1)).filter((i) => i >= 0);
    marked?.classList.remove("reading-selection");
    marked =
      index == null
        ? null
        : trigger?.closest(".linked-passage") ||
          content
            .querySelector('[data-matches~="#lean-match-' + (index + 1) + '"]')
            ?.closest(".linked-passage");
    marked?.classList.add("reading-selection");
    passage.value = id;
    declaration.replaceChildren(new Option("Passage details", ""));
    const anchor = marked?.querySelector("[data-matches]");
    const linked = (anchor?.dataset.matches || "").split(" ");
    if (anchor && linked.length > 1 && linked.length < indices.length) {
      const here = element("optgroup"),
        other = element("optgroup");
      here.label = "At this underline";
      other.label = "Elsewhere in this passage";
      for (const i of indices) {
        const group = linked.includes("#lean-match-" + (i + 1)) ? here : other;
        group.append(new Option(matches[i].declaration, String(i)));
      }
      declaration.append(here, other);
    } else {
      for (const i of indices) declaration.add(new Option(matches[i].declaration, String(i)));
    }
    declaration.value = index == null ? "" : String(index);
    declaration.parentElement.hidden = !indices.length;
    document.getElementById("reader-panel-title").textContent =
      index == null ? "Article tools" : "Lean correspondence";
    if (index != null && !matchViews.has(index)) matchViews.set(index, matchDetails(doc, api, index));
    inspection.replaceChildren(
      ...(index == null ? [] : [matchViews.get(index)]),
      id ? passageDetails(id) : overview,
    );
    if (trigger) {
      const bounds = trigger.getBoundingClientRect();
      const headerBottom = toolbar.closest("header").getBoundingClientRect().bottom;
      const midpoint = (headerBottom + window.innerHeight) / 2;
      panel.dataset.edge = bounds.top + bounds.height / 2 > midpoint ? "top" : "bottom";
    }
    panel.hidden = false;
    toolbar.setAttribute("aria-expanded", "true");
    scroller.scrollTop = 0;
    if (trigger || !panel.contains(document.activeElement)) close.focus({ preventScroll: true });
  }
  function dismiss(restoreFocus) {
    panel.hidden = true;
    marked?.classList.remove("reading-selection");
    toolbar.setAttribute("aria-expanded", "false");
    if (restoreFocus) (opener || toolbar).focus({ preventScroll: true });
  }
  function inspect(index, trigger) {
    const hash = "#lean-match-" + (index + 1);
    if (location.hash !== hash) {
      const method =
        history.state?.readerMatch || /^#lean-match-\d+$/.test(location.hash) ? "replaceState" : "pushState";
      const sourceHash = method === "pushState" ? location.hash : history.state?.sourceHash || "";
      history[method]({ readerMatch: true, sourceHash }, "", hash);
    }
    showPanel(matches[index].source_id, index, trigger);
  }
  function clearMatchHash() {
    if (/^#lean-match-\d+$/.test(location.hash)) {
      history.replaceState(null, "", location.pathname + location.search + (history.state?.sourceHash || ""));
    }
  }
  function closePanel() {
    clearMatchHash();
    dismiss(true);
  }
  close.onclick = closePanel;
  toolbar.onclick = () => {
    if (!panel.hidden && passage.value === "") closePanel();
    else {
      clearMatchHash();
      showPanel("", null, toolbar);
    }
  };
  passage.onchange = () => {
    clearMatchHash();
    showPanel(passage.value, null);
  };
  declaration.onchange = () => {
    if (declaration.value !== "") inspect(Number(declaration.value));
    else {
      clearMatchHash();
      showPanel(passage.value, null);
    }
  };
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      closePanel();
    }
  });

  renderPassages(doc, presentation, inspect, api);
  if (api && !doc.read_only) enableSuggestions(api, doc);
  toolbar.hidden = false;
  function revealFragment() {
    const match = /^#lean-match-([1-9]\d*)$/.exec(location.hash);
    const index = match ? Number(match[1]) - 1 : -1;
    if (matches[index]) {
      const anchor = content.querySelector('[data-matches~="#lean-match-' + (index + 1) + '"]');
      const source = document.getElementById(matches[index].source_id);
      const target = anchor || source;
      target?.scrollIntoView({ block: "center" });
      showPanel(matches[index].source_id, index, target);
    } else {
      dismiss(false);
      if (location.hash) {
        const row = /^#snippet-row-(\d+)$/.exec(location.hash);
        const passage = row
          ? content.querySelector('[data-snippet-row="' + row[1] + '"]')
          : document.getElementById(decodeURIComponent(location.hash.slice(1)));
        passage?.scrollIntoView({ block: "start" });
      }
    }
  }
  window.addEventListener("hashchange", revealFragment);
  const initialHash = location.hash;
  await window.MathJax?.startup?.promise;
  if (window.MathJax?.typesetPromise) {
    configureArticleMath(presentation);
    await window.MathJax.typesetPromise([...content.querySelectorAll(".article-passage, .source-title")]);
    fitArticleMath(content);
  }
  if (initialHash && initialHash === location.hash && panel.hidden) revealFragment();
}

function reviewForm(api, doc, match, decisions, index) {
  const form = element("form", "human-review");
  if (!match) form.id = "review-form";
  const reviewer = element("input");
  reviewer.required = true;
  const name = element("label", "", "Reviewer name");
  name.append(reviewer);
  const note = element("textarea");
  note.required = true;
  const noteLabel = element("label", "", "Review note");
  noteLabel.append(note);
  const history = match ? decisions : doc.human_reviews;
  const decision = match ? history.at(-1)?.decision || "pending" : doc.human_review;
  form.append(
    element("h2", "", match ? "Correspondence review" : "Human review"),
    element("p", "", "Current decision · " + reviewLabel(decision)),
  );
  for (const r of history)
    form.append(
      element(
        "p",
        "",
        r.reviewer +
          " · " +
          reviewLabel(r.decision) +
          " · " +
          new Date(1000 * r.created_at).toLocaleString() +
          " · " +
          r.note,
      ),
    );
  form.append(name, noteLabel);
  const actions = element("div", "review-actions");
  for (const [value, title] of [
    ["approve", match ? "Approve correspondence" : "Approve annotation"],
    ["request_changes", "Request changes"],
  ]) {
    const button = element("button", "secondary", title);
    button.type = "submit";
    button.value = value;
    actions.append(button);
  }
  form.append(actions);
  const feedback = element("p");
  feedback.setAttribute("role", "status");
  form.append(feedback);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await read(api + (match ? "/pair-review" : "/review"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(match
            ? {
                source_id: match.source_id,
                module: match.module,
                declaration: match.declaration,
                match_index: index,
              }
            : {}),
          reviewer: reviewer.value,
          note: note.value,
          decision: event.submitter.value,
        }),
      });
      location.reload();
    } catch (error) {
      feedback.textContent = error.message;
    }
  });
  return match ? details("Review correspondence · " + reviewLabel(decision), form) : form;
}
function articleIndexRow(row, citation = false, version = false) {
  const entry = element("div", "article-index-row");
  const where =
    row.match_index != null ? "#lean-match-" + (row.match_index + 1) :
      row.source_id ? "#" + encodeURIComponent(row.source_id) : "";
  const href = row.href || (row.run_id ? "activity#" + encodeURIComponent(row.run_id) : "articles?id=" + row.id);
  const status = row.local_edition ? "Local edition" : row.run_id ? "Stored run" :
    row.retained ? "Retained annotation" : row.historical ? "Historical admission" : "Published";
  const title = version
    ? status + " · " + new Date(1000 * row.created_at).toLocaleDateString()
    : (row.title || row.article) + (row.source_id ? " · " + row.source_id : "");
  entry.append(link(title, href + where));
  if (row.library) entry.append(element("small", "muted", " · " + row.library + " @ " + row.revision.slice(0, 10)));
  if (!citation) {
    entry.append(
      element("p", "muted", [
        version ? "" : status,
        row.matched + " matched passages",
        row.context ? row.context + " context" : "",
        row.open ? row.open + " open" : "",
        row.verdict && row.verdict !== "match" ? "Matcher " + row.verdict : "",
        "Human review " + reviewLabel(row.human_review),
      ].filter(Boolean).join(" · ")),
    );
  }
  if (row.section_links?.length) {
    entry.append(details("Sections", ...row.section_links.map((section) =>
      link(section.title, href + "#" + encodeURIComponent(section.id))),
    ));
  }
  return entry;
}

function passageLink(edition, node) {
  if (edition.local_edition) return edition.href + "#article-row-" + node.row;
  if (edition.run_id) return "activity?passage=" + node.row + "#" + encodeURIComponent(edition.run_id);
  return "articles?id=" + edition.id + "#snippet-row-" + node.row;
}

function snippetTree(edition) {
  const list = element("ul", "snippet-tree");
  const branches = new Map();
  for (const source of edition.snippets || []) {
    const key = JSON.stringify([...source.parents, source.id]);
    const item = element("li", "snippet-node");
    const title = link(source.title, passageLink(edition, source));
    title.title = source.id;
    const children = element("ul");
    branches.set(key, {item, title, children, key: [source.title, source.id].join(" ").toLowerCase()});
    const parent = branches.get(JSON.stringify(source.parents));
    (parent?.children || list).append(item);
  }
  for (const branch of branches.values()) {
    if (branch.children.children.length) {
      const fold = document.createElement("details");
      const summary = document.createElement("summary");
      summary.append(branch.title);
      fold.append(summary, branch.children);
      branch.item.append(fold);
      branch.fold = fold;
      fold.open = branch.item.parentElement === list;
    } else {
      branch.item.append(branch.title);
    }
  }
  const items = [...branches.values()].reverse();
  let searching = false;
  return {
    list,
    filter(words, showAll) {
      for (const {item, key, children, fold} of items) {
        const visibleChild = [...children.children].some(child => !child.hidden);
        item.hidden = !showAll && !visibleChild && !words.every(word => key.includes(word));
        if (!fold) continue;
        if (!searching && words.length) fold.dataset.wasOpen = String(fold.open);
        if (words.length && visibleChild) fold.open = true;
        if (searching && !words.length) fold.open = fold.dataset.wasOpen === "true";
      }
      searching = Boolean(words.length);
      return [...list.children].some(item => !item.hidden);
    },
  };
}

function showSnippetIndex(rows, repositories) {
  const actions = element("div", "article-index-actions");
  if (!document.body.dataset.readOnly) actions.append(contributionForm("Add an article", {}, true, repositories));
  actions.append(link("Contribution activity", "activity?view=contributions"));
  const search = element("input");
  search.type = "search";
  search.placeholder = "Search snippet titles or labels";
  const searchField = element("label", "article-search", "Find a snippet");
  searchField.append(search);
  const list = element("div");
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.repository, row.article]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const cards = [];
  for (const editions of groups.values()) {
    const primary = editions.find(row => !row.superseded && !row.retained && !row.historical && !row.run_id && !row.local_edition) ||
      editions.find(row => !row.superseded) || editions[0];
    const card = element("section", "snippet-paper");
    const href = primary.href || (primary.run_id ? "activity#" + encodeURIComponent(primary.run_id) : "articles?id=" + primary.id);
    if (!(primary.snippets || []).some(node => !node.parents.length && node.id === primary.article))
      card.append(link(primary.title || primary.article, href));
    const tree = snippetTree(primary);
    card.append(tree.list);
    if (repositories.length > 1 && primary.repository)
      card.append(element("small", "muted", primary.repository));
    const others = editions.filter(row => row !== primary);
    if (others.length) card.append(details("Other versions (" + others.length + ")",
      ...others.map(row => articleIndexRow(row, false, true))));
    list.append(card);
    cards.push({card, tree, key: [primary.article, primary.title, primary.repository].join(" ").toLowerCase()});
  }
  function filter() {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    for (const {card, tree, key} of cards) {
      const paperMatches = words.every(word => key.includes(word));
      const snippetMatches = tree.filter(words, paperMatches);
      card.hidden = !paperMatches && !snippetMatches;
    }
    message.textContent = !cards.length ? "No snippets to browse yet." :
      cards.every(({card}) => card.hidden) ? "No snippets match your search." : "";
  }
  search.addEventListener("input", filter);
  content.append(searchField, actions, list);
  filter();
}

async function show() {
  const params = new URLSearchParams(location.search),
    id = params.get("id"),
    decl = params.get("declaration");
  if (location.pathname.endsWith("/") && !id && location.hash) {
    location.replace("activity" + location.hash);
    return;
  }
  if (params.has("contribution")) {
    const draft = await read(
      "api/contributions/" +
        encodeURIComponent(params.get("contribution")) +
        "/partial?" +
        new URLSearchParams({ article: params.get("article") || "" }),
    );
    const overview = element("div", "article-overview");
    const status = ["Contribution preview", draft.status.status, draft.status.round && "Round " + draft.status.round];
    if (draft.assessment_round) {
      const verdict = { match: "Matched", revise: "Changes requested", blocked: "Blocked" }[draft.correspondence.verdict];
      const result = draft.build_passed === false ? "Lake build failed" : "Independent review · " + verdict;
      if (draft.assessment_round !== draft.status.round) status.push("Review from round " + draft.assessment_round);
      status.push(result);
    }
    message.textContent = status.filter(Boolean).join(" · ");
    overview.append(element("p", "", draft.correspondence.summary));
    for (const entry of draft.scope_entries || [])
      if (entry.key !== draft.selected) {
        overview.append(
          link(
            "Review " + [entry.repository, entry.article].filter(Boolean).join(" / "),
            "articles?" + new URLSearchParams({ contribution: params.get("contribution"), article: entry.key }),
          ),
        );
      }
    for (const next of draft.status.annotations || [])
      overview.append(link("Published annotation", "articles?id=" + next));
    await showPaper(draft, null, { ...draft.presentation, rows: draft.rows }, overview);
    return;
  }
  if (!id) {
    const rows = await read(
      decl ? "api/annotations?" + new URLSearchParams({ declaration: decl }) : "api/articles?outline=1",
    );
    if (decl) {
      heading.textContent = "Articles using " + decl;
      if (!rows.length) message.textContent = "No published passage uses this declaration.";
      content.append(...rows.map(row => articleIndexRow(row, true)));
    } else {
      heading.textContent = "Snippet Explorer";
      showSnippetIndex(rows, await read("api/article-repositories"));
    }
    return;
  }
  const api = "api/annotations/" + encodeURIComponent(id);
  const [doc, presentation] = await Promise.all([read(api), read(api + "/presentation")]);
  const overview = element("div", "article-overview");
  overview.append(
    element(
      "p",
      "muted",
      doc.library.name +
        " @ " +
        doc.library.revision.slice(0, 10) +
        " · Article revision " +
        doc.article.revision.slice(0, 10),
    ),
  );
  const report = element(
    "p",
    "",
    doc.verification.build?.passed && doc.verification.axioms?.passed
      ? "Lake build passed · Axiom audit passed · Human review " + reviewLabel(doc.human_review)
      : "No checked Lean correspondence",
  );
  const exported = link("Export annotated article", api + "?download=1");
  exported.download = "article-annotation.json";
  overview.append(report, exported, element("p", "review-summary", doc.correspondence.summary));
  if (!doc.portable && (doc.library_base || doc.retained))
    overview.append(element("p", "muted", "Retained annotation at its original verified revision"));
  for (const note of doc.correspondence.coverage_notes || []) overview.append(element("p", "notice", note));
  for (const warning of presentation.warnings || []) overview.append(element("p", "notice", warning));
  for (const item of doc.assessments || []) {
    overview.append(
      details(
        "Later assessment · " + item.report.verdict + " · " + item.revision.slice(0, 10),
        element("p", "", item.report.summary),
        ...item.report.unmatched.map((r) => element("p", "", r.source_id + " · " + r.reason)),
      ),
    );
  }
  for (const h of doc.history || [])
    overview.append(
      link(
        h.previous === doc.id ? "Successor annotation" : "Previous annotation",
        (doc.library_base || "") + "articles?id=" + (h.previous === doc.id ? h.successor : h.previous),
      ),
    );
  if (doc.legacy && !doc.retained)
    overview.append(
      link("Historical run and original evidence", (doc.library_base || "") + "activity#" + encodeURIComponent(doc.legacy.run)),
    );
  if (!doc.read_only) {
    overview.append(contributionForm("Revise this annotation", { annotation: doc.id }));
    overview.append(details("Review annotation", reviewForm(api, doc)));
  }
  await showPaper(doc, api, presentation, overview);
}
show().catch((error) => {
  message.textContent = error.message;
});

function enableSuggestions(api, doc) {
  const panel = element("aside", "passage-search");
  const button = element("button", "secondary", "Find Lean for selection"),
    close = element("button", "secondary", "Close"),
    output = element("div");
  panel.hidden = true;
  panel.append(button, close, output);
  document.body.append(panel);
  let selection,
    source,
    sequence = 0;
  function select() {
    const range = window.getSelection();
    if (!range?.rangeCount || range.isCollapsed) return;
    const parent = (node) => (node.nodeType === 1 ? node : node.parentElement);
    const a = parent(range.anchorNode)?.closest(".annotation-part"),
      b = parent(range.focusNode)?.closest(".annotation-part");
    if (!a || a !== b || !parent(range.anchorNode)?.closest(".article-passage")) return;
    selection = range.toString().trim().slice(0, 4000);
    if (!selection) return;
    source = a.dataset.passage;
    sequence++;
    panel.hidden = false;
    output.textContent = selection;
  }
  content.addEventListener("mouseup", select);
  content.addEventListener("keyup", select);
  close.onclick = () => {
    sequence++;
    panel.hidden = true;
  };
  button.onclick = async () => {
    const request = ++sequence;
    button.disabled = true;
    try {
      const data = await post(api + "/suggest", { source_id: source, selection });
      if (sequence !== request) return;
      output.replaceChildren(element("p", "", data.summary));
      for (const m of data.matches)
        output.append(
          link(m.name, libraryLink(doc.library.revision, m.module, m.name)),
          element("p", "", m.explanation),
          contributionForm("Submit this suggestion for verification", {
            annotation: doc.id,
            source_id: source,
            feedback:
              "Check whether " +
              m.name +
              " in " +
              m.module +
              " justifies the selected passage.\n\n" +
              selection,
          }),
        );
    } catch (e) {
      output.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
}
