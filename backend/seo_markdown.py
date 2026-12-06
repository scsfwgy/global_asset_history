"""Convert server-rendered knowledge panels to clean Markdown for AI/GEO discovery."""

from html.parser import HTMLParser
import re


def _extract_panel_html(full_html: str, panel_id: str) -> str | None:
    """Return inner HTML of `<div ... id="<panel_id>" ...>...</div>` using div depth tracking."""
    marker = re.search(rf'<div\b[^>]*\bid="{re.escape(panel_id)}"[^>]*>', full_html)
    if not marker:
        return None
    start = marker.end()
    depth = 1
    pos = start
    tag_re = re.compile(r"<(/?)div\b[^>]*>", re.I)
    for match in tag_re.finditer(full_html, pos):
        if match.group(1) == "/":
            depth -= 1
            if depth == 0:
                return full_html[start:match.start()]
        else:
            depth += 1
    return None


class _MarkdownConverter(HTMLParser):
    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url.rstrip("/")
        self.chunks: list[str] = []
        self.skip_depth = 0
        self.in_table = False
        self.table_rows: list[list[str]] = []
        self.current_row: list[str] | None = None
        self.current_cell: list[str] | None = None
        self.list_stack: list[tuple[str, int]] = []
        self.link_href: str | None = None
        self.link_text: list[str] = []
        self.in_strong = False

    def _emit(self, text: str) -> None:
        if self.current_cell is not None:
            self.current_cell.append(text)
        elif self.link_href is not None:
            self.link_text.append(text)
        else:
            self.chunks.append(text)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if self.skip_depth:
            if tag not in {"br", "hr", "img", "input"}:
                self.skip_depth += 1
            return
        attrs_dict = dict(attrs)
        classes = set((attrs_dict.get("class") or "").split())
        if tag in {"script", "style", "svg", "button", "input", "select", "textarea"}:
            if tag not in {"input"}:
                self.skip_depth = 1
            return
        # Skip interactive TQQQ preview form wrapper but keep tables/prose
        if "tqqq-tool-controls" in classes or "tqqq-preview-wrap" in classes:
            self.skip_depth = 1
            return

        if tag in {"h2", "h3", "h4"}:
            level = int(tag[1])
            self._emit("\n\n" + "#" * level + " ")
        elif tag == "p":
            self._emit("\n\n")
        elif tag == "br":
            self._emit("  \n")
        elif tag == "blockquote":
            self._emit("\n\n> ")
        elif tag == "ul":
            self.list_stack.append(("ul", 0))
            self._emit("\n")
        elif tag == "ol":
            self.list_stack.append(("ol", 0))
            self._emit("\n")
        elif tag == "li":
            indent = "  " * max(0, len(self.list_stack) - 1)
            if self.list_stack and self.list_stack[-1][0] == "ol":
                kind, idx = self.list_stack[-1]
                idx += 1
                self.list_stack[-1] = (kind, idx)
                bullet = f"{idx}. "
            else:
                bullet = "- "
            self._emit(f"\n{indent}{bullet}")
        elif tag == "strong" or tag == "b":
            if self.current_cell is None:
                self.in_strong = True
                self._emit("**")
        elif tag == "code":
            self._emit("`")
        elif tag == "a":
            href = (attrs_dict.get("href") or "").strip()
            if href.startswith("/"):
                href = f"{self.base_url}{href}"
            self.link_href = href
            self.link_text = []
        elif tag == "table":
            self.in_table = True
            self.table_rows = []
        elif tag == "tr" and self.in_table:
            self.current_row = []
        elif tag in {"th", "td"} and self.current_row is not None:
            self.current_cell = []

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if self.skip_depth:
            if tag not in {"br", "hr", "img", "input"}:
                self.skip_depth -= 1
            return
        if tag in {"h2", "h3", "h4", "p", "blockquote"}:
            self._emit("\n")
        elif tag in {"ul", "ol"}:
            if self.list_stack:
                self.list_stack.pop()
            self._emit("\n")
        elif tag in {"strong", "b"}:
            if self.in_strong:
                self._emit("**")
                self.in_strong = False
        elif tag == "code":
            self._emit("`")
        elif tag == "a" and self.link_href is not None:
            label = re.sub(r"\s+", " ", "".join(self.link_text)).strip()
            href = self.link_href
            self.link_href = None
            self.link_text = []
            if label and href:
                self._emit(f"[{label}]({href})")
            elif label:
                self._emit(label)
        elif tag in {"th", "td"} and self.current_row is not None and self.current_cell is not None:
            cell_text = re.sub(r"\s+", " ", "".join(self.current_cell)).strip().replace("|", "\\|")
            self.current_row.append(cell_text)
            self.current_cell = None
        elif tag == "tr" and self.current_row is not None:
            if any(self.current_row):
                self.table_rows.append(self.current_row)
            self.current_row = None
        elif tag == "table" and self.in_table:
            self.in_table = False
            if self.table_rows:
                col_count = max(len(r) for r in self.table_rows)
                lines = []
                for idx, row in enumerate(self.table_rows):
                    padded = row + [""] * (col_count - len(row))
                    lines.append("| " + " | ".join(padded) + " |")
                    if idx == 0:
                        lines.append("| " + " | ".join(["---"] * col_count) + " |")
                self.chunks.append("\n\n" + "\n".join(lines) + "\n")
            self.table_rows = []

    def handle_data(self, data: str) -> None:
        if self.skip_depth:
            return
        cleaned = re.sub(r"[ \t\r\n]+", " ", data)
        if cleaned == " " and (not self.chunks or self.chunks[-1].endswith(("\n", " "))):
            if self.current_cell is None and self.link_href is None:
                return
        self._emit(cleaned)

    def result(self) -> str:
        raw = "".join(self.chunks)
        raw = re.sub(r"[ \t]+\n", "\n", raw)
        raw = re.sub(r"\n{3,}", "\n\n", raw)
        return raw.strip()


def render_article_markdown(
    full_html: str,
    *,
    panel_id: str,
    title: str,
    description: str,
    canonical_url: str,
    published: str,
    updated: str,
    lang: str,
    base_url: str,
) -> str | None:
    """Extract a knowledge article panel and return clean Markdown with metadata."""
    panel_html = _extract_panel_html(full_html, panel_id)
    if not panel_html:
        return None
    converter = _MarkdownConverter(base_url=base_url)
    converter.feed(panel_html)
    converter.close()
    body = converter.result()
    header = "\n".join([
        f"# {title}",
        "",
        f"> {description}",
        "",
        f"- Canonical URL: {canonical_url}",
        f"- Language: {lang}",
        f"- Published: {published}",
        f"- Updated: {updated}",
        "- Disclaimer: Educational market data analysis only; not individualized investment advice.",
        "",
        "---",
        "",
    ])
    return header + body + "\n"
