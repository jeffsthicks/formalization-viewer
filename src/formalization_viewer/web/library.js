"use strict";
const query = new URLSearchParams(location.search),
  content = document.getElementById("library-content");
const page = location.pathname.split("/").at(-1);
const exploring = page === "explorer";
const $ = id => document.getElementById(id);
const canEditLibrary = !document.body.dataset.readOnly;

function importPriorities() {
  const url = "api/library/imports";
  const rows = element("ol", "import-priority-list");
  const status = element("p", "muted");
  status.setAttribute("role", "status");
  const save = element("button", "secondary", "Save priority");
  save.type = "button";
  save.disabled = true;
  const transitive = details("Transitive Lake packages");
  transitive.hidden = true;
  const updates = libraryUpdatePanel(async () => display(await read(url), true));
  const panel = details(
    "Imports & priority",
    element("p", "muted", "For equally suitable definitions, the service prefers libraries higher in the list. Reference checkouts require a compatible Lake dependency before they can supply imports."),
    rows, save, status, transitive, updates.node,
  );
  panel.classList.add("library-section", "import-priorities");
  panel.id = "imports";
  content.before(panel);
  let libraries = [], savedOrder, saving = false, loading = false;

  function packageInfo(row) {
    if (row.status === "local")
      return row.kind === "snippet" ? "Shared Lean library · Article-linked declarations" : "Shared Lean library · Checked proof-only results";
    if (row.status === "reference")
      return "Reference checkout" + (row.toolchain ? " · " + row.toolchain : "");
    const kind = row.status === "direct" ? "Direct Lake dependency" : "Transitive Lake dependency";
    return kind + (row.revision ? " · " + row.revision.slice(0, 12) : "");
  }

  function render(focusedId, step) {
    rows.replaceChildren();
    libraries.forEach((row, i) => {
      const item = element("li");
      const label = element("div");
      label.append(element("strong", "", row.name), element("small", "muted", packageInfo(row)));
      const controls = element("div", "import-priority-controls");
      const buttons = [-1, 1].map((direction) => {
        const up = direction === -1;
        const button = element("button", "secondary", up ? "Move up" : "Move down");
        button.type = "button";
        button.setAttribute("aria-label", `Move ${row.name} ${up ? "up" : "down"}`);
        const next = i + direction;
        button.disabled = saving || next < 0 || next >= libraries.length;
        button.addEventListener("click", () => {
          [libraries[i], libraries[next]] = [libraries[next], libraries[i]];
          status.textContent = `${row.name} moved to priority ${next + 1}.`;
          render(row.id, direction);
        });
        controls.append(button);
        return button;
      });
      item.append(label, controls);
      rows.append(item);
      if (row.id === focusedId) {
        const button = buttons[step === -1 ? 0 : 1];
        (button.disabled ? buttons.find((candidate) => !candidate.disabled) : button)?.focus();
      }
    });
    save.disabled = saving || savedOrder === JSON.stringify(libraries.map((row) => row.id));
  }

  function display(data, preserveOrder = false) {
    const previousOrder = libraries.map((row) => row.id);
    const pendingOrder = preserveOrder && savedOrder !== JSON.stringify(previousOrder);
    libraries = data.libraries;
    savedOrder = JSON.stringify(libraries.map((row) => row.id));
    if (pendingOrder) {
      const priority = new Map(previousOrder.map((id, i) => [id, i]));
      libraries.sort((a, b) => (priority.get(a.id) ?? priority.size) - (priority.get(b.id) ?? priority.size));
    }
    render();
    const list = element("ul");
    for (const row of data.transitive)
      list.append(element("li", "", `${row.name} · ${packageInfo(row)}`));
    transitive.replaceChildren(transitive.querySelector("summary"), list);
    transitive.hidden = !data.transitive.length;
    updates.setPackages([...libraries, ...data.transitive]);
  }

  panel.addEventListener("toggle", async () => {
    if (!panel.open || savedOrder !== undefined || loading) return;
    loading = true;
    status.textContent = "Loading library imports…";
    try {
      display(await read(url));
      status.textContent = "";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      loading = false;
    }
  });
  save.addEventListener("click", async () => {
    saving = true;
    render();
    status.textContent = "Saving priority…";
    try {
      display(await post(url, { order: libraries.map((row) => row.id) }));
      status.textContent = "Priority saved for new jobs.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      saving = false;
      render();
    }
  });
  if (["#imports", "#library-updates"].includes(location.hash)) panel.open = true;
}

function declLink(rev, node) {
  if (node.available === false) return element("span", "muted", node.name);
  return link(node.name, libraryLink(rev, node.module, node.name, location.pathname));
}
function list(title, items, render, empty) {
  const section = element("section", "library-section");
  section.append(element("h2", "", title));
  if (!items.length) section.append(element("p", "muted", empty));
  for (const item of items) {
    const row = element("div", "library-entry");
    row.append(render(item));
    section.append(row);
  }
  return section;
}
function showNode(data) {
  const n = data.node,
    rev = data.revision;
  document.getElementById("title").textContent = n.name;
  content.append(
    link(n.module, "library?" + new URLSearchParams({ revision: rev, module: n.module })),
    link("Open in Explorer", libraryLink(rev, n.module, n.name, "explorer")),
    element("p", "muted", n.kind + " · " + data.package),
    signature(n.signature, [...n.dependencies, ...(n.symbols || [])].filter((item) => item.available !== false), rev, n.fragments),
  );
  if (n.explicit_type)
    content.append(details("Show implicit arguments", element("pre", "source-code", n.explicit_type)));
  content.append(statementComments(rev, n.module, n.name));
  if (rev !== data.current) {
    if (data.current_module === null)
      content.append(
        element(
          "p",
          "notice",
          "This name is absent from the current library. Follow a successor annotation to see its revised correspondence.",
        ),
      );
    else
      content.append(
        link("Open current declaration", libraryLink(data.current, data.current_module || n.module, n.name)),
      );
    if (data.successors?.length)
      content.append(
        list(
          "Revised correspondences for these passages",
          data.successors,
          (r) => {
            const group = element("div");
            group.append(
              link(
                r.article + " · " + r.source_id,
                "articles?id=" + r.id + "#" + encodeURIComponent(r.source_id),
              ),
              declLink(r.revision, r),
            );
            return group;
          },
          "",
        ),
      );
  }
  if (n.excerpt) content.append(details("Declaration and proof", element("pre", "source-code", n.excerpt)));
  content.append(details("Full module · " + n.path, element("pre", "source-code", n.source)));
  content.append(
    element(
      "p",
      "",
      "Transitive axioms · " +
        (n.axioms ? n.axioms.join(", ") || "None" : "See retained verification evidence"),
    ),
  );
  if (n.fields.length)
    content.append(
      list("Structure fields", n.fields, (x) => declLink(rev, { name: x, module: n.module }), ""),
    );
  const articles = new Map();
  for (const citation of n.citations) {
    if (!articles.has(citation.id)) articles.set(citation.id, []);
    articles.get(citation.id).push(citation);
  }
  content.append(
    list(
      "Cited in articles",
      [...articles.values()],
      (rows) => {
        const first = rows[0],
          group = element("div");
        group.append(link(first.article + " · " + first.revision.slice(0, 10), "articles?id=" + first.id));
        for (const r of rows)
          group.append(
            link(
              r.source_id + (r.source_excerpt ? " · " + r.source_excerpt.slice(0, 100) : ""),
              "articles?id=" + r.id + "#lean-match-" + (r.match_index + 1),
            ),
          );
        return group;
      },
      "No published article cites this declaration.",
    ),
  );
  if (data.archived) {
    content.append(
      element(
        "p",
        "muted",
        data.portable ? "This companion includes the cited source and axiom audit." :
          "This historical admission retained the source and axiom audit. Caller and dependency information is unavailable for this version.",
      ),
    );
    return;
  }
  content.append(
    list(
      "Used by Lean declarations",
      n.callers,
      (x) => declLink(rev, x),
      "No recorded callers in this library.",
    ),
  );
  const depList = list("Dependencies", n.dependencies, (x) => declLink(rev, x), "No recorded dependencies.");
  content.append(details("Dependencies (" + n.dependencies.length + ")", depList));
  if (canEditLibrary && rev === data.current && !data.external)
    content.append(
      contributionForm("Revise this declaration", { revision: rev, module: n.module, declaration: n.name }),
    );
}
function showResults(data) {
  const form = element("form", "library-filters");
  form.action = location.pathname;
  const revision = element("input");
  revision.type = "hidden";
  revision.name = "revision";
  revision.value = data.revision;
  form.append(revision);
  for (const [key, title] of [
    ["search", "Declaration name"],
    ["namespace", "Namespace"],
    ["module", "Module"],
  ]) {
    const label = element("label", "", title),
      input = element(key === "module" ? "select" : "input");
    input.name = key;
    if (key === "module")
      for (const opt of ["", ...data.modules]) {
        const o = element("option", "", opt || "All modules");
        o.value = opt;
        input.append(o);
      }
    input.value = query.get(key) || "";
    label.append(input);
    form.append(label);
  }
  const submit = element("button", "secondary", "Search");
  form.append(submit);
  content.append(form);
  content.append(
    element(
      "p",
      "muted",
      data.total + (data.archived ? (data.portable ? " cited declarations" : " declarations retained in the historical audits") : " declarations"),
    ),
  );
  const ul = element("div", "library-results");
  for (const n of data.results) {
    const row = element("article", "library-result");
    row.append(
      element("small", "muted", n.kind + " · " + data.package + " / " + n.module),
      declLink(data.revision, n),
      element("pre", "library-signature", n.signature),
    );
    ul.append(row);
  }
  content.append(ul);
  const offset = Number(query.get("offset") || 0);
  for (const [label, next] of [
    ["Previous", offset - 80],
    ["Next", offset + 80],
  ])
    if (next >= 0 && next < data.total) {
      const params = new URLSearchParams(query);
      params.set("revision", data.revision);
      params.set("offset", String(next));
      content.append(link(label, location.pathname + "?" + params));
    }
}
async function show() {
  document.querySelector('nav a[href="' + page + '"]').setAttribute("aria-current", "page");
  if (exploring) {
    document.title = "Lean Explorer · Autoformalizer";
    $("title").textContent = "Lean Explorer";
    document.querySelector("main").classList.add("library-explorer");
  }
  const data = await read((exploring ? "api/library/explorer?" : "api/library?") + query);
  document.getElementById("status").textContent = data.library + " @ " + data.revision.slice(0, 12);
  if (canEditLibrary && exploring && !data.node && data.revision === data.current) libraryIndexControl();
  if (data.node && exploring) showLibraryBoard(data);
  else if (data.node) showNode(data);
  else showResults(data);
}
if (canEditLibrary && !exploring && !query.has("declaration")) importPriorities();
show().catch((error) => {
  document.getElementById("status").textContent = error.message;
  if (canEditLibrary && exploring && !query.has("revision") && !query.has("declaration")) libraryIndexControl();
  content.append(link("Browse current library", location.pathname));
});
