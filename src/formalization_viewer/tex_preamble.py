"""Presentation-only handling of frozen TeX setup; never execute document TeX."""

import re


def uncomment(text):
    return re.sub(r"(?<!\\)%[^\n]*", "", text)


def document_parts(source):
    text = source["text"]
    visible = uncomment(text)
    start = re.search(r"\\begin\s*\{document\}", visible)
    if start:
        # Work on the presentation copy; exact originals remain in sources.
        return visible[:start.start()], re.split(r"\\end\s*\{document\}", visible[start.end():], maxsplit=1)[0].replace(r"\maketitle", "")
    if re.search(r"\\documentclass\b", visible) or (
        source["id"].lower().endswith("preamble")
        and re.search(r"\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator)\b", visible)
    ):
        return visible, ""
    return "", text


def group(text, offset):
    while offset < len(text) and text[offset].isspace():
        offset += 1
    if offset >= len(text) or text[offset] != "{":
        raise ValueError("Expected a braced argument")
    start, depth = offset + 1, 1
    offset += 1
    while offset < len(text):
        if text[offset] == "\\":
            offset += 2
            continue
        if text[offset] == "{":
            depth += 1
        elif text[offset] == "}":
            depth -= 1
            if not depth:
                return text[start:offset], offset + 1
        offset += 1
    raise ValueError("Unclosed braced argument")


def presentation(sources):
    """Extract ordinary macros/operators from setup, with no filesystem inputs.

    Unsupported definitions are reported rather than interpreted as LaTeX.
    Definitions are sent as data and scoped to the article by a fresh MathJax input instance.
    """
    setup, macros, warnings = [], {}, []
    command = re.compile(r"\\(newcommand|renewcommand|providecommand|DeclareMathOperator)(\*)?\s*")
    for source in sources:
        preamble, _ = document_parts(source)
        if not preamble:
            continue
        setup.append({"source_id": source["id"], "text": source["text"]})
        offset = 0
        while match := command.search(preamble, offset):
            offset = match.end()
            try:
                if offset < len(preamble) and preamble[offset] == "{":
                    name, offset = group(preamble, offset)
                else:
                    name_match = re.match(r"\\[A-Za-z]+", preamble[offset:])
                    if not name_match:
                        raise ValueError("Expected a macro name")
                    name = name_match[0]
                    offset += len(name)
                if not re.fullmatch(r"\\[A-Za-z]+", name):
                    raise ValueError("Unsupported macro name")
                while offset < len(preamble) and preamble[offset].isspace():
                    offset += 1
                args = 0
                if offset < len(preamble) and preamble[offset] == "[":
                    count = re.match(r"\[([0-9])\]\s*", preamble[offset:])
                    if not count:
                        raise ValueError("Unsupported argument count")
                    args = int(count[1])
                    offset += len(count[0])
                body, offset = group(preamble, offset)
                if len(body) > 4096:
                    raise ValueError("Definition too large")
                if match[1] == "DeclareMathOperator":
                    body = r"\operatorname" + ("*" if match[2] else "") + "{" + body + "}"
                if match[1] != "providecommand" or name[1:] not in macros:
                    macros[name[1:]] = {"body": body, "args": args}
            except ValueError as error:
                warnings.append(f"{source['id']}: unsupported presentation definition ({error}).")
    return {"setup": setup, "macros": macros, "warnings": warnings}
