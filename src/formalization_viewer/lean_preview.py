"""Conservative textual Lean previews; never a semantic parser or proof check."""

import re


NAME = r"[\w'’]+(?:\.[\w'’]+)*"
ATTRIBUTES = r"(?:@\[[^\[\]\n]*\]\s*)*"
MODIFIERS = r"(?:(?:public|noncomputable|unsafe|partial|protected)\s+)*"
DECL = re.compile(ATTRIBUTES + MODIFIERS + r"(theorem|lemma|def|abbrev|opaque|axiom|structure|class|instance|inductive)\s+(" + NAME + r")(?=\s|[({:]|$)")
SCOPE = re.compile(ATTRIBUTES + r"(?:(?:public|noncomputable)\s+)*(?:namespace\s+(" + NAME + r")|section(?:\s+" + NAME + r")?)")
SCOPE_START = re.compile(ATTRIBUTES + r"(?:(?:public|private|noncomputable)\s+)*(?:namespace|section|end)\b")
COMMAND = re.compile(r"(?:@\[|#|(?:(?:public|noncomputable|local|scoped)\s+)*(?:theorem|lemma|def|abbrev|opaque|axiom|structure|class|instance|inductive|namespace|section|end|open|variable|universe|set_option|attribute|example|private|protected|unsafe|partial|include|omit)\b)")


def uncomment(text):
    """Remove nested comments, retaining offsets/newlines and quoted strings."""
    clean, masked = list(text), list(text)
    depth, string, i = 0, False, 0
    while i < len(text):
        pair = text[i:i + 2]
        if depth:
            width = 2 if pair in ("/-", "-/") else 1
            if pair == "/-":
                depth += 1
            elif pair == "-/":
                depth -= 1
            for j in range(i, min(i + width, len(text))):
                if text[j] != "\n":
                    clean[j] = masked[j] = " "
            i += width
        elif string:
            masked[i] = " " if text[i] != "\n" else "\n"
            if text[i] == "\\" and i + 1 < len(text):
                masked[i + 1] = " "
                i += 2
                continue
            if text[i] == '"':
                string = False
            i += 1
        elif pair == "/-":
            depth = 1
            clean[i:i + 2] = masked[i:i + 2] = [" ", " "]
            i += 2
        elif pair == "--":
            end = text.find("\n", i)
            end = len(text) if end < 0 else end
            clean[i:end] = masked[i:end] = [" "] * (end - i)
            i = end
        else:
            if text[i] == '"':
                string = True
                masked[i] = " "
            i += 1
    return "".join(clean), "".join(masked), not (depth or string)


def declaration_index(text, truncated=False):
    """Find textual declaration candidates, without claiming Lean name resolution."""
    _, masked, complete = uncomment(text)
    if truncated or not complete:
        return []
    stack, candidates = [], []
    for number, line in enumerate(masked.splitlines(), 1):
        stripped = line.strip()
        if not stripped:
            continue
        if line[0].isspace():
            if SCOPE_START.match(stripped):
                return []
            continue
        if re.match(r"(?:mutual|macro|syntax|elab)\b", stripped):
            return []
        match = DECL.match(line)
        if match:
            kind, name = match.groups()
            namespace = ".".join(filter(None, stack))
            full = name.removeprefix("_root_.") if name.startswith("_root_.") else ".".join(filter(None, (namespace, name)))
            candidates.append({"name": full, "kind": kind, "line": number})
        elif scope := SCOPE.fullmatch(stripped):
            stack.append(scope[1])
        elif re.fullmatch(r"end(?:\s+" + NAME + r")?", stripped):
            if not stack:
                return []
            stack.pop()
        elif SCOPE_START.match(stripped):
            return []
    return candidates


def declaration_preview(text, name, truncated=False):
    """Recognize ordinary column-zero declarations, otherwise require full source.

    This intentionally does not guess short names, generated declarations, quoted
    identifiers, custom command syntax, or indented namespace commands.
    """
    failure = {"available": False, "reason": "A unique declaration could not be isolated safely. Inspect the exact module."}
    if truncated:
        return dict(failure, reason="Module preview is truncated; download the artifact for complete source.")
    clean, masked, complete = uncomment(text)
    if not complete:
        return failure
    lines, clean_lines = masked.splitlines(keepends=True), clean.splitlines(keepends=True)
    stack, variables, candidates = [], [], []
    for index, line in enumerate(lines):
        stripped = line.strip()
        if line[:1].isspace() and SCOPE_START.match(stripped):
            return failure
        if re.match(r"(?:mutual|macro|syntax|elab)\b", stripped):
            return failure
        if not stripped or line[0].isspace():
            continue
        # Simple same-line attributes don't change a declaration's name.
        # Private/generated names still need Lean elaboration to resolve.
        match = DECL.match(line)
        if match:
            kind, local_name = match.groups()
            namespace = ".".join(value for value, _ in stack if value)
            full_name = local_name.removeprefix("_root_.") if local_name.startswith("_root_.") else ".".join(filter(None, (namespace, local_name)))
            if full_name == name:
                candidates.append((index, kind, list(variables), namespace))
        elif scope := SCOPE.fullmatch(stripped):
            stack.append((scope[1], len(variables)))
        elif re.fullmatch(r"end(?:\s+" + NAME + r")?", stripped):
            if not stack:
                return failure
            _, count = stack.pop()
            variables = variables[:count]
        elif stripped.startswith("variable "):
            end = index + 1
            while end < len(lines) and (not lines[end].strip() or lines[end][0].isspace()):
                end += 1
            variables.append("".join(clean_lines[index:end]).strip())
        elif SCOPE_START.match(stripped):
            return failure
    if len(candidates) != 1:
        return failure
    start, kind, context, namespace = candidates[0]
    end = start + 1
    while end < len(lines):
        if lines[end].strip() and not lines[end][0].isspace():
            break
        end += 1
    body = "".join(clean_lines[start:end]).strip()
    # Column-zero continuations are not safely separable with this recognizer.
    if end < len(lines) and not COMMAND.match(lines[end]):
        return failure
    if kind in ("theorem", "lemma"):
        # Locate the outer assignment, never one inside a binder/default value.
        depth, assignment = 0, None
        fragment = "".join(lines[start:end])
        for i, char in enumerate(fragment):
            if char in "([{":
                depth += 1
            elif char in ")]}":
                depth -= 1
            elif depth == 0 and fragment[i:i + 2] == ":=":
                assignment = i
                break
        if assignment is None or depth != 0:
            return failure
        body = "".join(clean_lines[start:end])[:assignment].strip()
    body = re.sub(r"\A" + ATTRIBUTES, "", body).lstrip()
    return {"available": True, "text": body, "line": start + 1,
            "namespace": namespace, "context": context, "proof_hidden": kind in ("theorem", "lemma"),
            "note": "Textual display excerpt; comments removed. Enclosing variables are shown as context and may not all be used. Exact module retains all syntax."}
