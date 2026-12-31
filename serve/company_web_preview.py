"""Static previews of HTML in an authorized proposal's worktree."""
from html import escape
from html.parser import HTMLParser
from pathlib import PurePosixPath
from urllib.parse import unquote, urlsplit

from serve import local_workspace as workspace

TAGS = set("h1 h2 h3 h4 h5 h6 div span p pre code main section article aside nav header footer figure figcaption "
           "details summary a ul ol li dl dt dd table thead tbody tr th td label button strong em small b i "
           "blockquote br hr mark time form input textarea select option".split())
ATTRS = set("class id title lang dir style role aria-label colspan rowspan placeholder type value disabled checked open".split())
SKIP = {"script", "iframe", "object", "svg", "math", "template", "noscript"}
VOID = {"br", "hr", "input"}


class StaticPage(HTMLParser):
    def __init__(self, base, entry):
        super().__init__(convert_charrefs=True)
        self.base = base
        self.entry = PurePosixPath(entry)
        self.output = []
        self.skipping = []
        self.style = False

    def handle_starttag(self, tag, attrs):
        if tag in SKIP:
            self.skipping.append(tag)
            return
        if self.skipping:
            return
        if tag == "style":
            self.style = True
            self.output.append("<style>")
        elif tag == "link":
            values = dict(attrs)
            if values.get("rel") == "stylesheet" and isinstance(values.get("href"), str):
                try:
                    url = urlsplit(values["href"])
                    if url.scheme or url.netloc:
                        return
                    relative = unquote(url.path)
                    candidate = relative.lstrip("/") if relative.startswith("/") else str(self.entry.parent / relative)
                    file = workspace.safe_path(self.base, candidate)
                    if file.suffix.lower() == ".css" and file.is_file() and file.stat().st_size <= 96000:
                        css = file.read_text(encoding="utf-8", errors="replace").replace("<", "\\3c ")
                        self.output.append("<style>" + css + "</style>")
                except (OSError, ValueError):
                    pass
        elif tag in TAGS:
            safe = "".join(f' {name}="{escape(value, quote=True)}"' for name, value in attrs
                           if name in ATTRS and value is not None)
            self.output.append(f"<{tag}{safe}>")

    def handle_endtag(self, tag):
        if self.skipping:
            if tag == self.skipping[-1]:
                self.skipping.pop()
        elif tag == "style" and self.style:
            self.output.append("</style>")
            self.style = False
        elif tag in TAGS - VOID:
            self.output.append(f"</{tag}>")

    def handle_data(self, data):
        if not self.skipping:
            self.output.append(data.replace("<", "\\3c ") if self.style else escape(data))


def preview(base, paths):
    choices = [path for path in paths if path.lower().endswith((".html", ".htm"))]
    choices.extend(["index.html", "public/index.html", "web/index.html", "src/index.html"])
    for path in dict.fromkeys(choices):
        try:
            file = workspace.safe_path(base, path)
            if not file.is_file() or file.stat().st_size > 160000:
                continue
            page = StaticPage(base, path)
            page.feed(file.read_text(encoding="utf-8", errors="replace"))
            page.close()
            policy = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
            document = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">'
            return {"path": path, "html": document + "".join(page.output)[:300000]}
        except (OSError, ValueError):
            continue
    raise ValueError("No hay una página HTML estática en la copia. La vista previa no ejecuta el servidor del proyecto.")
