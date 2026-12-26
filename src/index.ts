/**
 * caption-lint — quality checks for SRT / WebVTT subtitles.
 *
 * Zero runtime dependencies. Parsing is tolerant (BOM, CRLF, missing SRT
 * indices, VTT cue settings and NOTE/STYLE/REGION blocks).
 */

export interface Cue {
  /** 1-based position in the file, in file order. */
  index: number;
  /** Cue identifier (WebVTT) or SRT sequence number, if present. */
  id?: string;
  startMs: number;
  endMs: number;
  /** Raw cue text, lines joined with "\n". Inline tags are preserved. */
  text: string;
  lines: string[];
  /** WebVTT cue settings string (e.g. "align:center"), if present. */
  settings?: string;
}

export type CaptionFormat = "srt" | "vtt";
export type PresetName = "shorts" | "youtube" | "broadcast";
export type Severity = "error" | "warning";

export type RuleId =
  | "overlap"
  | "gap-too-small"
  | "duration-too-short"
  | "duration-too-long"
  | "cps-too-high"
  | "line-too-long"
  | "too-many-lines"
  | "empty-cue"
  | "non-monotonic";

export interface Issue {
  rule: RuleId;
  severity: Severity;
  cueIndex: number;
  startMs: number;
  endMs: number;
  message: string;
  suggestion: string;
}

export interface LintOptions {
  preset?: PresetName;
  /** Max characters per second for non-CJK text. */
  maxCps?: number;
  /** Max CJK characters per second for CJK-dominant text. */
  maxCpsCjk?: number;
  minDurationMs?: number;
  maxDurationMs?: number;
  minGapMs?: number;
  /** Max display width per line (CJK / fullwidth characters count as 2). */
  maxLineWidth?: number;
  maxLines?: number;
}

export interface ResolvedOptions {
  preset: PresetName;
  maxCps: number;
  maxCpsCjk: number;
  minDurationMs: number;
  maxDurationMs: number;
  minGapMs: number;
  maxLineWidth: number;
  maxLines: number;
}

export const PRESETS: Record<PresetName, Omit<ResolvedOptions, "preset">> = {
  // Vertical short-form video: viewers glance, text must be short and slow.
  shorts: {
    maxCps: 17,
    maxCpsCjk: 10,
    minDurationMs: 800,
    maxDurationMs: 5000,
    minGapMs: 80,
    maxLineWidth: 32,
    maxLines: 2,
  },
  // General online video defaults.
  youtube: {
    maxCps: 20,
    maxCpsCjk: 12,
    minDurationMs: 800,
    maxDurationMs: 7000,
    minGapMs: 40,
    maxLineWidth: 42,
    maxLines: 2,
  },
  // Broadcast-style, stricter reading speed and gaps.
  broadcast: {
    maxCps: 17,
    maxCpsCjk: 9,
    minDurationMs: 1200,
    maxDurationMs: 6000,
    minGapMs: 120,
    maxLineWidth: 37,
    maxLines: 2,
  },
};

export function resolveOptions(options: LintOptions = {}): ResolvedOptions {
  const preset = options.preset ?? "youtube";
  if (!(preset in PRESETS)) {
    throw new Error(
      `Unknown preset "${preset}". Expected one of: ${Object.keys(PRESETS).join(", ")}`,
    );
  }
  const base = PRESETS[preset];
  const resolved: ResolvedOptions = {
    preset,
    maxCps: options.maxCps ?? base.maxCps,
    maxCpsCjk: options.maxCpsCjk ?? base.maxCpsCjk,
    minDurationMs: options.minDurationMs ?? base.minDurationMs,
    maxDurationMs: options.maxDurationMs ?? base.maxDurationMs,
    minGapMs: options.minGapMs ?? base.minGapMs,
    maxLineWidth: options.maxLineWidth ?? base.maxLineWidth,
    maxLines: options.maxLines ?? base.maxLines,
  };
  for (const [key, value] of Object.entries(resolved)) {
    if (key !== "preset" && (!Number.isFinite(value as number) || (value as number) <= 0)) {
      throw new Error(`Option ${key} must be a positive number, got ${value}`);
    }
  }
  return resolved;
}

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

const TIMING_RE =
  /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})(.*)$/;

export function parseTimestamp(value: string): number {
  const m = value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!m) throw new Error(`Invalid timestamp: ${value}`);
  const hours = m[1] ? Number(m[1]) : 0;
  const minutes = Number(m[2]);
  const seconds = Number(m[3]);
  // Seconds are always 00-59, and minutes are 00-59 when hours are
  // present (a bare MM:SS.mmm may legitimately exceed 59 minutes).
  // Without this, "00:00:99,000" silently normalized to 1:39 instead
  // of surfacing as the authoring error it is.
  if (seconds > 59 || (m[1] && minutes > 59)) {
    throw new Error(`Invalid timestamp: ${value}`);
  }
  const millis = Number(m[4].padEnd(3, "0"));
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
}

export function formatTimestamp(ms: number, format: CaptionFormat = "srt"): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  const sep = format === "vtt" ? "." : ",";
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${sep}${pad(millis, 3)}`;
}

export function detectFormat(input: string): CaptionFormat {
  const head = input.replace(/^\uFEFF/, "").trimStart();
  return /^WEBVTT\b/.test(head) ? "vtt" : "srt";
}

/**
 * Parse SRT or WebVTT text into cues, in file order.
 * Tolerant of BOM, CRLF/CR line endings, missing SRT indices, VTT cue
 * identifiers/settings, and NOTE/STYLE/REGION blocks. Blocks without a
 * timing line are skipped.
 */
export function parseCaptions(input: string, format?: CaptionFormat): Cue[] {
  if (typeof input !== "string") throw new TypeError("parseCaptions expects a string");
  const fmt = format ?? detectFormat(input);
  const normalized = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n[ \t]*\n+/);
  const cues: Cue[] = [];

  for (const rawBlock of blocks) {
    const lines = rawBlock.split("\n");
    // Drop leading/trailing blank lines inside the block.
    while (lines.length && lines[0].trim() === "") lines.shift();
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    if (!lines.length) continue;

    if (fmt === "vtt") {
      const first = lines[0].trim();
      if (/^WEBVTT\b/.test(first)) {
        lines.shift();
        if (!lines.length) continue;
      } else if (/^(NOTE|STYLE|REGION)\b/.test(first)) {
        continue;
      }
    }

    const timingAt = lines.findIndex((l) => TIMING_RE.test(l.trim()));
    if (timingAt === -1) continue;
    const timing = lines[timingAt].trim().match(TIMING_RE)!;
    const startMs = parseTimestamp(timing[1]);
    const endMs = parseTimestamp(timing[2]);
    const settings = timing[3]?.trim() || undefined;

    let id: string | undefined;
    if (timingAt > 0) {
      // SRT sequence number or VTT cue identifier: the line(s) before timing.
      id = lines.slice(0, timingAt).join("\n").trim() || undefined;
    }
    const textLines = lines.slice(timingAt + 1);
    cues.push({
      index: cues.length + 1,
      ...(id !== undefined ? { id } : {}),
      startMs,
      endMs,
      text: textLines.join("\n"),
      lines: textLines,
      ...(settings ? { settings } : {}),
    });
  }
  return cues;
}

/* ------------------------------------------------------------------ */
/* Text metrics                                                        */
/* ------------------------------------------------------------------ */

const CJK_RE =
  /[\u1100-\u11FF\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\u{20000}-\u{2FA1F}]/u;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
};

/**
 * Visible text of a cue: inline tags removed and HTML/WebVTT character
 * references decoded, so reading-speed and line-width metrics measure
 * what viewers actually see ("Tom &amp; Jerry" is 11 characters, not 15;
 * a cue containing only "&nbsp;" is empty). Decoding is a single pass,
 * so "&amp;lt;" stays the literal text "&lt;". Unknown references are
 * left as-is.
 */
export function stripTags(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/\{\\[^}]*\}/g, "")
    .replace(
      /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g,
      (whole, body: string) => {
        if (!body.startsWith("#")) return NAMED_ENTITIES[body] ?? whole;
        const codePoint =
          body[1] === "x"
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10);
        const valid =
          codePoint > 0 &&
          codePoint <= 0x10ffff &&
          !(codePoint >= 0xd800 && codePoint <= 0xdfff);
        return valid ? String.fromCodePoint(codePoint) : whole;
      },
    );
}

const ZERO_WIDTH_RE = /[\p{Mn}\p{Me}\p{Emoji_Modifier}\u200B-\u200F\uFE00-\uFE0F\uFEFF]/u;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

/**
 * Display width estimate: CJK / fullwidth characters and emoji count
 * as 2; combining marks, variation selectors and zero-width joiners
 * count as 0, and a ZWJ emoji sequence (e.g. a family glyph) renders
 * as one glyph, so only its first component is counted. Without
 * this, "cafe\u0301" measured 5 and a family emoji measured 8+,
 * tripping line-too-long on lines that fit fine on screen.
 */
export function displayWidth(text: string): number {
  let width = 0;
  let afterZwj = false;
  for (const ch of stripTags(text)) {
    if (ch === "\u200D") {
      afterZwj = true;
      continue;
    }
    if (ZERO_WIDTH_RE.test(ch)) continue;
    if (afterZwj) {
      // Joined into the previous glyph; skin-tone modifiers and any
      // further components add no width of their own.
      afterZwj = false;
      continue;
    }
    width += CJK_RE.test(ch) || EMOJI_RE.test(ch) ? 2 : 1;
  }
  return width;
}

function countCjk(text: string): number {
  let n = 0;
  for (const ch of text) if (CJK_RE.test(ch)) n++;
  return n;
}

/* ------------------------------------------------------------------ */
/* Linting                                                             */
/* ------------------------------------------------------------------ */

function fmtTime(ms: number): string {
  return formatTimestamp(ms, "vtt");
}

export function lintCaptions(cues: Cue[], options: LintOptions = {}): Issue[] {
  const o = resolveOptions(options);
  const issues: Issue[] = [];
  const push = (
    rule: RuleId,
    severity: Severity,
    cue: Cue,
    message: string,
    suggestion: string,
  ) =>
    issues.push({
      rule,
      severity,
      cueIndex: cue.index,
      startMs: cue.startMs,
      endMs: cue.endMs,
      message,
      suggestion,
    });

  let prev: Cue | undefined;
  for (const cue of cues) {
    const durationMs = cue.endMs - cue.startMs;
    const plain = stripTags(cue.text).trim();

    if (prev) {
      if (cue.startMs < prev.startMs) {
        push(
          "non-monotonic",
          "error",
          cue,
          `Cue starts at ${fmtTime(cue.startMs)}, before the previous cue's start ${fmtTime(prev.startMs)}.`,
          "Sort cues by start time or fix the timestamps.",
        );
      } else if (cue.startMs < prev.endMs) {
        push(
          "overlap",
          "error",
          cue,
          `Cue overlaps the previous cue by ${prev.endMs - cue.startMs}ms (previous ends ${fmtTime(prev.endMs)}).`,
          "End the previous cue at or before this cue's start. `caption-lint --fix` can trim it.",
        );
      } else if (cue.startMs - prev.endMs < o.minGapMs) {
        push(
          "gap-too-small",
          "warning",
          cue,
          `Only ${cue.startMs - prev.endMs}ms gap after the previous cue (minimum ${o.minGapMs}ms).`,
          "Leave a small gap so viewers register the change of subtitle.",
        );
      }
    }

    if (plain === "") {
      push("empty-cue", "error", cue, "Cue has no visible text.", "Remove the cue or add text.");
    }

    if (durationMs <= 0) {
      push(
        "duration-too-short",
        "error",
        cue,
        `Cue duration is ${durationMs}ms (end is not after start).`,
        "Set the end time after the start time.",
      );
    } else if (durationMs < o.minDurationMs) {
      push(
        "duration-too-short",
        "warning",
        cue,
        `Cue is shown for ${durationMs}ms, below the ${o.minDurationMs}ms minimum (flash subtitle).`,
        "Extend the end time or merge with a neighbouring cue.",
      );
    } else if (durationMs > o.maxDurationMs) {
      push(
        "duration-too-long",
        "warning",
        cue,
        `Cue is shown for ${durationMs}ms, above the ${o.maxDurationMs}ms maximum.`,
        "Split the cue or shorten its display time.",
      );
    }

    if (plain !== "" && durationMs > 0) {
      const seconds = durationMs / 1000;
      const cjk = countCjk(plain);
      const nonSpace = [...plain].filter((c) => !/\s/.test(c)).length;
      const cjkDominant = nonSpace > 0 && cjk / nonSpace > 0.3;
      const rate = cjkDominant ? cjk / seconds : nonSpace / seconds;
      const limit = cjkDominant ? o.maxCpsCjk : o.maxCps;
      if (rate > limit) {
        push(
          "cps-too-high",
          rate > limit * 1.5 ? "error" : "warning",
          cue,
          `Reading speed is ${rate.toFixed(1)} ${cjkDominant ? "CJK chars" : "chars"}/s, above the ${limit}/s limit.`,
          "Shorten the text or give the cue more time on screen.",
        );
      }
    }

    const visibleLines = cue.lines.filter((l) => stripTags(l).trim() !== "");
    if (visibleLines.length > o.maxLines) {
      push(
        "too-many-lines",
        "warning",
        cue,
        `Cue has ${visibleLines.length} lines, above the maximum of ${o.maxLines}.`,
        "Split into two cues or shorten the text.",
      );
    }
    for (const line of cue.lines) {
      const width = displayWidth(line);
      if (width > o.maxLineWidth) {
        push(
          "line-too-long",
          "warning",
          cue,
          `Line display width is ${width}, above the maximum of ${o.maxLineWidth}: "${stripTags(line).trim().slice(0, 60)}"`,
          "Wrap the line at a space or punctuation mark. `caption-lint --fix` can rewrap it.",
        );
      }
    }

    prev = cue;
  }
  return issues;
}

/* ------------------------------------------------------------------ */
/* Safe fixes                                                          */
/* ------------------------------------------------------------------ */

export interface FixResult {
  cues: Cue[];
  changes: string[];
}

function wrapLine(line: string, maxWidth: number): string[] {
  if (displayWidth(line) <= maxWidth) return [line];
  // Break opportunities: after spaces and after punctuation. CJK text may
  // break between any two characters.
  const tokens: string[] = [];
  let current = "";
  for (const ch of line) {
    current += ch;
    if (ch === " " || /[，。！？；：、,.!?;:]/.test(ch) || CJK_RE.test(ch)) {
      tokens.push(current);
      current = "";
    }
  }
  if (current) tokens.push(current);

  const out: string[] = [];
  let buf = "";
  for (const token of tokens) {
    const candidate = buf + token;
    if (buf.trim() !== "" && displayWidth(candidate.trimEnd()) > maxWidth) {
      out.push(buf.trimEnd());
      buf = token.trimStart() === token ? token : token.trimStart();
    } else {
      buf = candidate;
    }
  }
  if (buf.trim() !== "") out.push(buf.trimEnd());
  return out.length ? out : [line];
}

/**
 * Apply only safe fixes; cue text content itself is never rewritten:
 *  - remove cues with no visible text
 *  - trim an overlapping cue's end time to the next cue's start
 *    (a cue fully swallowed by the next cue's start is removed)
 *  - rewrap over-long lines at spaces / punctuation
 */
export function fixCaptions(cues: Cue[], options: LintOptions = {}): FixResult {
  const o = resolveOptions(options);
  const changes: string[] = [];

  let working: Cue[] = cues.map((c) => ({ ...c, lines: [...c.lines] }));

  working = working.filter((cue) => {
    if (stripTags(cue.text).trim() === "") {
      changes.push(`Removed empty cue #${cue.index} (${fmtTime(cue.startMs)}).`);
      return false;
    }
    return true;
  });

  // Fix overlaps in file order.
  const kept: Cue[] = [];
  for (const cue of working) {
    const prev = kept[kept.length - 1];
    if (prev && cue.startMs < prev.endMs) {
      if (cue.startMs > prev.startMs) {
        changes.push(
          `Trimmed cue #${prev.index} end ${fmtTime(prev.endMs)} -> ${fmtTime(cue.startMs)} to remove overlap with cue #${cue.index}.`,
        );
        prev.endMs = cue.startMs;
      } else {
        changes.push(
          `Removed cue #${prev.index} (${fmtTime(prev.startMs)}): fully overlapped by cue #${cue.index} starting at ${fmtTime(cue.startMs)}.`,
        );
        kept.pop();
      }
    }
    kept.push(cue);
  }
  working = kept;

  for (const cue of working) {
    const wrapped: string[] = [];
    let changed = false;
    for (const line of cue.lines) {
      const parts = wrapLine(line, o.maxLineWidth);
      if (parts.length > 1) changed = true;
      wrapped.push(...parts);
    }
    if (changed) {
      changes.push(
        `Rewrapped cue #${cue.index} from ${cue.lines.length} to ${wrapped.length} line(s) (max width ${o.maxLineWidth}).`,
      );
      cue.lines = wrapped;
      cue.text = wrapped.join("\n");
    }
  }

  working.forEach((cue, i) => (cue.index = i + 1));
  return { cues: working, changes };
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

export function formatCaptions(cues: Cue[], format: CaptionFormat = "srt"): string {
  const blocks = cues.map((cue, i) => {
    const timing = `${formatTimestamp(cue.startMs, format)} --> ${formatTimestamp(cue.endMs, format)}${
      format === "vtt" && cue.settings ? ` ${cue.settings}` : ""
    }`;
    const head = format === "srt" ? `${i + 1}\n` : cue.id && !/^\d+$/.test(cue.id) ? `${cue.id}\n` : "";
    return `${head}${timing}\n${cue.lines.join("\n")}`;
  });
  return (format === "vtt" ? "WEBVTT\n\n" : "") + blocks.join("\n\n") + "\n";
}

export function formatIssuesText(issues: Issue[], source = ""): string {
  if (!issues.length) return `${source ? source + ": " : ""}no issues found\n`;
  const lines = issues.map(
    (i) =>
      `${source ? source + " " : ""}cue #${i.cueIndex} [${fmtTime(i.startMs)} --> ${fmtTime(i.endMs)}] ${i.severity} ${i.rule}: ${i.message} Fix: ${i.suggestion}`,
  );
  const errors = issues.filter((i) => i.severity === "error").length;
  lines.push(`${issues.length} issue(s): ${errors} error(s), ${issues.length - errors} warning(s)`);
  return lines.join("\n") + "\n";
}

export function formatIssuesMarkdown(issues: Issue[], source = ""): string {
  const title = source ? `# caption-lint: ${source}\n\n` : "# caption-lint\n\n";
  if (!issues.length) return title + "No issues found.\n";
  const rows = issues.map(
    (i) =>
      `| #${i.cueIndex} | ${fmtTime(i.startMs)} | ${i.severity} | \`${i.rule}\` | ${i.message.replace(/\|/g, "\\|")} |`,
  );
  return (
    title +
    "| Cue | Start | Severity | Rule | Message |\n|---|---|---|---|---|\n" +
    rows.join("\n") +
    "\n"
  );
}
