#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import {
  parseCaptions,
  lintCaptions,
  fixCaptions,
  formatCaptions,
  formatIssuesText,
  formatIssuesMarkdown,
  detectFormat,
  PRESETS,
  type CaptionFormat,
  type LintOptions,
  type PresetName,
} from "./index.js";

const HELP = `caption-lint — check SRT/WebVTT subtitle quality

Usage:
  caption-lint <file.srt|file.vtt|-> [options]
  caption-lint --fix <file.srt> [-o out.srt] [options]

Options:
  --preset <shorts|youtube|broadcast>  Rule preset (default: youtube)
  --format <text|json|markdown>        Report format (default: text)
  --max-cps <N>                        Max characters per second (non-CJK)
  --max-cps-cjk <N>                    Max CJK characters per second
  --max-line-width <N>                 Max display width per line (CJK = 2)
  --min-duration <ms>                  Minimum cue duration
  --fix                                Apply safe fixes (remove empty cues,
                                       trim overlaps, rewrap long lines).
                                       Fixed subtitles go to stdout or -o;
                                       the list of changes goes to stderr.
  --out-format <srt|vtt>               Output format for --fix (default: input format)
  -o, --output <file>                  Write --fix output to this file
  -h, --help                           Show this help
  -v, --version                        Show version

Exit codes: 0 = no issues (or fix written), 1 = issues found, 2 = usage/IO error.
Use "-" as the file to read from stdin.
`;

interface Args {
  file?: string;
  preset?: PresetName;
  format: "text" | "json" | "markdown";
  fix: boolean;
  output?: string;
  outFormat?: CaptionFormat;
  lint: LintOptions;
}

function fail(message: string): never {
  process.stderr.write(`caption-lint: ${message}\n`);
  process.exit(2);
}

function parseArgs(argv: string[]): Args {
  const args: Args = { format: "text", fix: false, lint: {} };
  const needValue = (flag: string, value: string | undefined): string => {
    if (value === undefined) fail(`${flag} requires a value`);
    return value;
  };
  const num = (flag: string, value: string | undefined): number => {
    const n = Number(needValue(flag, value));
    if (!Number.isFinite(n) || n <= 0) fail(`${flag} must be a positive number`);
    return n;
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "-h":
      case "--help":
        process.stdout.write(HELP);
        process.exit(0);
        break;
      case "-v":
      case "--version":
        process.stdout.write("caption-lint 0.1.0\n");
        process.exit(0);
        break;
      case "--preset": {
        const v = needValue(a, argv[++i]);
        if (!(v in PRESETS)) fail(`unknown preset "${v}" (shorts|youtube|broadcast)`);
        args.preset = v as PresetName;
        break;
      }
      case "--format": {
        const v = needValue(a, argv[++i]);
        if (v !== "text" && v !== "json" && v !== "markdown")
          fail(`unknown format "${v}" (text|json|markdown)`);
        args.format = v;
        break;
      }
      case "--max-cps":
        args.lint.maxCps = num(a, argv[++i]);
        break;
      case "--max-cps-cjk":
        args.lint.maxCpsCjk = num(a, argv[++i]);
        break;
      case "--max-line-width":
        args.lint.maxLineWidth = num(a, argv[++i]);
        break;
      case "--min-duration":
        args.lint.minDurationMs = num(a, argv[++i]);
        break;
      case "--fix":
        args.fix = true;
        break;
      case "--out-format": {
        const v = needValue(a, argv[++i]);
        if (v !== "srt" && v !== "vtt") fail(`unknown out-format "${v}" (srt|vtt)`);
        args.outFormat = v;
        break;
      }
      case "-o":
      case "--output":
        args.output = needValue(a, argv[++i]);
        break;
      default:
        if (a.startsWith("-") && a !== "-") fail(`unknown option "${a}" (see --help)`);
        if (args.file !== undefined) fail("only one input file is supported");
        args.file = a;
    }
  }
  if (args.file === undefined) fail("no input file (see --help)");
  if (args.output && !args.fix) fail("-o is only valid together with --fix");
  args.lint.preset = args.preset;
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const file = args.file!;
  let input: string;
  try {
    input = file === "-" ? readFileSync(0, "utf-8") : readFileSync(file, "utf-8");
  } catch (err) {
    fail(`cannot read ${file === "-" ? "stdin" : file}: ${(err as Error).message}`);
  }

  const format: CaptionFormat = /\.vtt$/i.test(file)
    ? "vtt"
    : /\.srt$/i.test(file)
      ? "srt"
      : detectFormat(input);
  const cues = parseCaptions(input, format);
  if (cues.length === 0) fail(`no cues found in ${file === "-" ? "stdin" : file}`);

  if (args.fix) {
    const { cues: fixed, changes } = fixCaptions(cues, args.lint);
    const out = formatCaptions(fixed, args.outFormat ?? format);
    if (args.output) {
      try {
        writeFileSync(args.output, out);
      } catch (err) {
        fail(`cannot write ${args.output}: ${(err as Error).message}`);
      }
    } else {
      process.stdout.write(out);
    }
    process.stderr.write(
      changes.length
        ? changes.map((c) => `fixed: ${c}`).join("\n") + "\n"
        : "fixed: no changes needed\n",
    );
    const remaining = lintCaptions(fixed, args.lint);
    if (remaining.length) {
      process.stderr.write(
        `note: ${remaining.length} issue(s) remain that --fix cannot safely repair; run caption-lint again for details.\n`,
      );
    }
    process.exit(0);
  }

  const issues = lintCaptions(cues, args.lint);
  const source = file === "-" ? "stdin" : file;
  if (args.format === "json") {
    process.stdout.write(
      JSON.stringify({ file: source, cues: cues.length, issues }, null, 2) + "\n",
    );
  } else if (args.format === "markdown") {
    process.stdout.write(formatIssuesMarkdown(issues, source));
  } else {
    process.stdout.write(formatIssuesText(issues, source));
  }
  process.exit(issues.length ? 1 : 0);
}

main();
