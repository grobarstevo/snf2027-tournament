#!/usr/bin/env python3
"""Snapshot of snfchicago.com for the weekly check.

Prints a stable plain-text picture of the official site: the visible text of
every page in its menu, plus every image, video and PDF it links (with size and
last-modified date, so a swapped photo or video shows up too).

    python3 watch/snapshot.py > /tmp/now.txt
    diff watch/snfchicago.txt /tmp/now.txt     # empty = nothing new

Nothing here changes the site; it only reads snfchicago.com.
"""
import html, re, sys, urllib.request, urllib.parse

BASE = "https://snfchicago.com/"
UA = {"User-Agent": "Mozilla/5.0 (SNF 2027 guide weekly check)"}


def get(url, method="GET"):
    req = urllib.request.Request(url, headers=UA, method=method)
    with urllib.request.urlopen(req, timeout=40) as r:
        return r.read().decode("utf8", "replace") if method == "GET" else dict(r.headers)


def visible_text(page):
    body = page[page.find("<main"):page.find("</main>")] if "<main" in page else page[page.find("<body"):]
    body = re.sub(r"<(script|style|noscript)[\s\S]*?</\1>", " ", body)
    body = re.sub(r"<(br|/p|/h\d|/li|/div|/section|/tr|/td|/th)[^>]*>", "\n", body)
    text = html.unescape(re.sub(r"<[^>]+>", " ", body))
    lines = [re.sub(r"\s+", " ", l).strip() for l in text.split("\n")]
    return [l for l in lines if l]


def main():
    home = get(BASE)
    # pages: everything the site's own menu links to, in a stable order
    pages = [BASE] + sorted({u for u in re.findall(r'href="(https://snfchicago\.com/[^"#?]*)"', home)
                             if not re.search(r"/wp-|\.(css|js|png|jpe?g|gif|webp|svg|mp4|pdf)$", u)} - {BASE})
    out, assets = [], set()
    for url in pages:
        try:
            page = home if url == BASE else get(url)
        except Exception as e:  # a page that disappears is a change worth seeing
            out += ["== " + url, "(could not load: %s)" % e.__class__.__name__, ""]
            continue
        out += ["== " + url] + visible_text(page) + [""]
        m = re.search(r'"countdownStart":"([^"]+)"', page)
        if m:
            out += ["countdownStart: " + m.group(1), ""]
        for a in re.findall(r'(?:src|href|poster)="(https://snfchicago\.com/wp-content/[^"]+?\.(?:png|jpe?g|gif|webp|svg|mp4|webm|mov|pdf))"', page):
            assets.add(a)
    out.append("== files")
    for a in sorted(assets):
        try:
            h = get(a, "HEAD")
            out.append("%s  %s bytes  %s" % (a, h.get("Content-Length", "?"), h.get("Last-Modified", "?")))
        except Exception as e:
            out.append("%s  (could not load: %s)" % (a, e.__class__.__name__))
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    main()
