# caption-lint

Lint SRT / WebVTT subtitles for the problems viewers actually notice:
reading speed too fast, lines too long, overlapping cues, flash subtitles
that vanish before they can be read, and gaps too small to register a change.

Built for short-video, YouTube and news-feed creators — and for the
developers whose pipelines generate subtitles with AI and only find out
after publishing that nobody could read them.

Zero runtime dependencies. Node.js 18+. Works as a CLI and as a library.

[中文说明](README.zh-CN.md)

## 30-second start

```bash
npx caption-lint subtitles.srt --preset shorts
```

```text
examples/bad.srt cue #2 [00:00:00.300 --> 00:00:02.000] error overlap: Cue overlaps the previous cue by 100ms (previous ends 00:00:00.400). Fix: End the previous cue at or before this cue's start. `caption-lint --fix` can trim it.
examples/bad.srt cue #2 [00:00:00.300 --> 00:00:02.000] error cps-too-high: Reading speed is 40.6 chars/s, above the 17/s limit. Fix: Shorten the text or give the cue more time on screen.
... (excerpt; the full run on examples/bad.srt reports 11 issues)
```

Exit code is `1` when issues are found, so it drops straight into CI.
Try it on the bundled examples:

```bash
npx caption-lint examples/good.srt            # no issues, exit 0
npx caption-lint examples/bad.srt --preset shorts
npx caption-lint examples/bad.vtt --format markdown
cat subtitles.srt | npx caption-lint - --format json
```

## Safe auto-fix

`--fix` applies only repairs that cannot change what the subtitles say:

- remove cues with no visible text
- trim an overlapping cue's end time to the next cue's start
- rewrap over-long lines at spaces or punctuation

```bash
npx caption-lint --fix subtitles.srt -o subtitles.fixed.srt
# changes are listed on stderr; anything --fix cannot safely repair
# (reading speed, out-of-order cues, ...) is reported, not guessed at.
```

## Rules

| Rule | Severity | What it catches |
|---|---|---|
| `overlap` | error | A cue starts before the previous cue ends |
| `non-monotonic` | error | A cue starts before the previous cue's start |
| `empty-cue` | error | A cue with no visible text |
| `duration-too-short` | warning/error | Flash subtitles below the minimum duration (error if end ≤ start) |
| `duration-too-long` | warning | A cue stays on screen too long |
| `cps-too-high` | warning/error | Reading speed above the limit (error above 1.5× the limit) |
| `line-too-long` | warning | Line display width above the limit (CJK/fullwidth count as 2) |
| `too-many-lines` | warning | More lines than the preset allows |
| `gap-too-small` | warning | Gap between cues below the minimum |

Reading speed is measured separately for CJK-dominant text: CJK characters
carry more information per glyph, so they get their own limit
(default 12 CJK chars/s vs 20 chars/s for other text in the `youtube` preset).

## Presets

| Option | `shorts` | `youtube` (default) | `broadcast` |
|---|---|---|---|
| Max chars/s | 17 | 20 | 17 |
| Max CJK chars/s | 10 | 12 | 9 |
| Min duration | 800 ms | 800 ms | 1200 ms |
| Max duration | 5000 ms | 7000 ms | 6000 ms |
| Min gap | 80 ms | 40 ms | 120 ms |
| Max line width | 32 | 42 | 37 |
| Max lines | 2 | 2 | 2 |

`shorts` is tuned for vertical short-form video, where viewers glance
rather than read. Every value can be overridden (`--max-cps`,
`--max-cps-cjk`, `--max-line-width`, `--min-duration`, or the library options).

## Use in CI

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 20
- name: Lint subtitles
  run: npx caption-lint assets/subtitles.srt --preset shorts
```

The job fails (exit 1) when any issue is found. Use `--format markdown`
to paste a report into a pull request, or `--format json` for tooling.

## Library API

```ts
import { parseCaptions, lintCaptions, fixCaptions } from "caption-lint";

const cues = parseCaptions(srtText);           // SRT or WebVTT, auto-detected
const issues = lintCaptions(cues, { preset: "shorts" });
// issues: [{ rule, severity, cueIndex, startMs, endMs, message, suggestion }]

const { cues: fixed, changes } = fixCaptions(cues, { preset: "shorts" });
```

Parsing is tolerant of BOM, CRLF, missing SRT indices, WebVTT cue
identifiers/settings, and `NOTE`/`STYLE`/`REGION` blocks.

## Demo

Open [`demo/index.html`](demo/index.html) in a browser — it works offline,
paste subtitles and see issues immediately. (The demo inlines a simplified
version of the same rules; the CLI/library is the reference implementation.)

## Limitations

Honest scope, so you can decide if this is the right tool:

- It checks timing and readability, not translation quality, spelling,
  or whether the words match the audio.
- Display width is an estimate (CJK = 2, everything else = 1); proportional
  fonts and platform safe-areas can still clip a line that passes here.
- `--fix` never rewrites text and never reorders cues; reading-speed and
  ordering problems are reported for a human (or a generator) to fix.
- ASS/SSA, TTML and embedded subtitle streams are not supported yet.

## Roadmap

- ASS/SSA parsing
- Per-rule severity configuration and ignore comments
- Shot-change-aware gap checks (needs video input, opt-in)
- More language-specific reading-speed defaults, with sources

## Contributing

Bug reports with a small `.srt`/`.vtt` sample that reproduces the problem
are gold. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
