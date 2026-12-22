# Changelog

## Unreleased

- Timestamps with out-of-range components (`00:00:99,000`, `01:75:00.000`)
  now throw `Invalid timestamp` instead of silently normalizing to a
  different time; bare `MM:SS.mmm` over 59 minutes stays valid.

- Reading-speed, line-width and empty-cue checks now measure the visible
  text: HTML/WebVTT character references (`&amp;`, `&lt;`, `&nbsp;`,
  numeric references, ...) are decoded before measuring, so
  "Tom &amp; Jerry" counts as 11 characters instead of 15 and a cue
  containing only `&nbsp;` is reported as empty.
- Fixed `npm test` on Node 18/20 (quoted test glob required Node 21+;
  CI was red on 18/20, green on 22) and set CI `fail-fast: false` so one
  Node version failing no longer cancels the others.

## 0.1.0

- Initial release.
- Tolerant SRT/WebVTT parser (BOM, CRLF, missing indices, VTT settings,
  NOTE/STYLE/REGION blocks).
- Rules: overlap, non-monotonic, empty-cue, duration-too-short/long,
  cps-too-high (separate CJK limit), line-too-long (display width,
  CJK = 2), too-many-lines, gap-too-small.
- Presets: `shorts`, `youtube`, `broadcast`.
- CLI with text/JSON/Markdown reports, stdin support, exit codes 0/1/2.
- `--fix` safe repairs: remove empty cues, trim overlaps, rewrap long lines.
- Offline single-file demo in `demo/index.html`.
