# Contributing

Thanks for helping make subtitles readable.

## Setup

```bash
npm install
npm test        # builds with tsc, then runs node:test
```

Node.js 18+ required. There are no runtime dependencies; please keep it
that way unless a dependency clearly pays for itself.

## Reporting bugs

Include a minimal `.srt` or `.vtt` sample that reproduces the problem,
the command you ran, and what you expected. Subtitle files are small —
a 3-cue sample beats a paragraph of description.

## Adding a rule

1. Add the rule id to `RuleId` in `src/index.ts`.
2. Implement it in `lintCaptions` with a clear `message` and `suggestion`.
3. Add a test in `test/caption-lint.test.mjs` and a row in the README
   rules table.
4. If a preset should treat it differently, update `PRESETS` and the
   preset table in both READMEs.

Reading-speed or width defaults for a new language need a source
(style guide, platform guideline, or study) in the pull request.
