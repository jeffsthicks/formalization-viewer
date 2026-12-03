"""Published TikZ preview naming and validation."""

import re
from xml.etree import ElementTree

from .tex_preamble import uncomment


NATIVE_NAME = re.compile(r"(fig|dig)_(.+)\.tex\Z")
TIKZ = re.compile(r"\\begin\s*\{(?:tikzpicture|tikzcd)\}|\\tikz(?![A-Za-z])")
CAPTION = re.compile(r"\\(?:sub)?caption\b\*?\s*")
CAPTION_FREE = b"\n<!-- autoformalizer-caption-free -->"
SVG_TAG = "{http://www.w3.org/2000/svg}svg"


def svg_path(path):
    match = NATIVE_NAME.fullmatch(path.name)
    if not match or path.parent.name != "tags":
        return None
    kind, name = match.groups()
    return path.parent / ("figures" if kind == "fig" else "diagrams") / (name + ".svg")


def checked_svg(raw):
    try:
        svg = ElementTree.fromstring(raw)
    except ElementTree.ParseError as error:
        raise ValueError("Malformed SVG preview") from error
    if svg.tag != SVG_TAG:
        raise ValueError("Expected an SVG document")
    return raw


def reader_svg(raw, source):
    if CAPTION_FREE not in raw and CAPTION.search(uncomment(source)):
        raise ValueError("The SVG must be regenerated with HTML captions")
    return checked_svg(raw)
