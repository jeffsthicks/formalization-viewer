"use strict";
function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
function link(label, url) {
  const node = element("a", "source-link", label);
  node.href = url;
  return node;
}
function details(label, ...nodes) {
  const box = element("details", "exact-source tex2jax_ignore");
  box.append(element("summary", "", label), ...nodes);
  return box;
}
async function read(url, options) {
  const response = await fetch(url, options);
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (error.name !== "SyntaxError") throw error;
    throw new Error(`The dashboard returned an unreadable response (HTTP ${response.status}). Refresh to check the current state.`);
  }
  if (!response.ok) throw new Error(data?.error || `Dashboard request failed (HTTP ${response.status}).`);
  return data;
}

function libraryLink(revision, module, declaration, path = "library") {
  return path + "?" + new URLSearchParams({ revision, module, declaration });
}
function post(url, body) {
  return read(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
function statementComments(revision, module, declaration) {
  if (document.body.dataset.viewer) return element("div");
  const target = { revision, module, declaration };
  const url = "api/library/comments";
  const notes = element("div", "statement-notes");
  const form = element("form", "statement-comment-form");
  const author = element("input"),
    body = element("textarea");
  author.maxLength = 120;
  author.autocomplete = "name";
  body.required = true;
  body.maxLength = 3000;
  body.rows = 3;
  body.placeholder = "For example, please make the hypotheses explicit in the Lean statement.";
  for (const [label, field] of [
    ["Your name (optional)", author],
    ["Comment on this statement", body],
  ]) {
    const wrapper = element("label", "", label);
    wrapper.append(field);
    form.append(wrapper);
  }
  const submit = element("button", "secondary", "Save comment");
  submit.type = "submit";
  const status = element("p", "muted");
  status.setAttribute("role", "status");
  form.append(submit, status);
  const box = details("Statement comments", notes, form);
  box.classList.add("statement-comments");
  let sequence = 0,
    lastDraft,
    requestId,
    saving = false;

  function display(data) {
    notes.replaceChildren();
    for (const comment of data.comments) {
      const item = element("article", "statement-note");
      item.append(
        element(
          "small",
          "muted",
          comment.author + " · " + new Date(comment.created_at * 1000).toLocaleString(),
        ),
        element("p", "comment-text", comment.body),
      );
      if (data.can_revise)
        item.append(contributionForm("Use comment in a revision", { ...target, feedback: comment.body }));
      notes.append(item);
    }
    if (!data.comments.length) notes.append(element("p", "muted", "No comments on this revision yet."));
  }
  box.addEventListener("toggle", async () => {
    if (!box.open || saving) return;
    const request = ++sequence;
    try {
      const data = await read(url + "?" + new URLSearchParams(target));
      if (request === sequence) display(data);
    } catch (error) {
      if (request === sequence) status.textContent = error.message;
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) return;
    if (!body.value.trim()) {
      status.textContent = "Enter a comment.";
      body.focus();
      return;
    }
    const draft = JSON.stringify([author.value, body.value]);
    if (draft !== lastDraft) requestId = crypto.randomUUID().replaceAll("-", "");
    lastDraft = draft;
    ++sequence;
    saving = submit.disabled = body.disabled = author.disabled = true;
    status.textContent = "Saving…";
    try {
      display(await post(url, { ...target, author: author.value, body: body.value, request_id: requestId }));
      body.value = "";
      lastDraft = null;
      status.textContent = "Comment saved.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      saving = submit.disabled = body.disabled = author.disabled = false;
    }
  });
  return box;
}

function contributionForm(label, target, intake = false, repositories = []) {
  const form = element("form", "service-form"),
    result = element("div");
  const fields = {};
  const add = (key, title, required, tag = "input") => {
    const field = element(tag),
      wrapper = element("label", "", title);
    field.required = required;
    field.value = target[key] || "";
    fields[key] = field;
    wrapper.append(field);
    form.append(wrapper);
    return field;
  };
  if (intake) {
    if (repositories.length > 1) {
      const repository = add("repository", "Article repository", true, "select");
      repository.append(new Option("Choose a repository", ""));
      for (const name of repositories) repository.append(new Option(name, name));
    }
    add("manifest", "Article manifest in the snippets repository", true);
    add("selection", "Section or selection ID", false);
  } else add("feedback", "What needs to change?", true, "textarea");
  const preview = element("button", "secondary", "Preview affected articles"),
    start = element("button", "review-approve", intake ? "Start contribution" : "Start revision");
  preview.type = start.type = "submit";
  start.value = "start";
  form.append(preview, start, result);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    preview.disabled = start.disabled = true;
    try {
      const body = { ...target, preview: event.submitter !== start };
      Object.entries(fields).forEach(([k, v]) => {
        if (v.value.trim()) body[k] = v.value.trim();
      });
      const answer = await post("api/contributions", body);
      if (answer.id) {
        location.href = "activity?contribution=" + encodeURIComponent(answer.id);
      } else {
        result.replaceChildren(
          element("p", "", "Library " + answer.revision.slice(0, 10)),
          element(
            "p",
            "",
            "Initial review scope · " + (answer.affected_articles.join(", ") || answer.article),
          ),
        );
        if (answer.modules?.length)
          result.append(
            details(
              "Affected Lean files (" + answer.modules.length + ")",
              element("pre", "source-code", answer.modules.join("\n")),
            ),
          );
        for (const item of answer.passages || [])
          result.append(
            details(
              item.article + " · passages to recheck",
              ...item.sources.map((id) =>
                link(id, "articles?id=" + item.annotation + "#" + encodeURIComponent(id)),
              ),
            ),
          );
      }
    } catch (error) {
      result.textContent = error.message;
    } finally {
      preview.disabled = start.disabled = false;
    }
  });
  return details(label, form);
}

function signature(text, dependencies, rev, fragments) {
  if (fragments?.length) {
    const code = element("pre", "library-signature");
    const targets = new Map(dependencies.map((d) => [d.name, d]));
    for (const [part, info] of fragments) {
      const target = targets.get(info?.name);
      if (target) code.append(link(part, libraryLink(rev, target.module, target.name)));
      else if (info?.binder) {
        const binder = element("span", "lean-binder", part);
        binder.title = info.binder + " : " + info.type;
        binder.tabIndex = 0;
        code.append(binder);
      } else code.append(document.createTextNode(part));
    }
    return code;
  }
  const code = element("pre", "library-signature"),
    names = new Map();
  for (const dep of dependencies) {
    for (const name of new Set([dep.name, dep.name.split(".").at(-1)])) {
      names.set(name, names.has(name) ? null : dep);
    }
  }
  for (const part of text.split(/([\p{L}_][\p{L}\p{N}_'.]*)/gu)) {
    const target = names.get(part);
    code.append(
      target ? link(part, libraryLink(rev, target.module, target.name)) : document.createTextNode(part),
    );
  }
  return code;
}
