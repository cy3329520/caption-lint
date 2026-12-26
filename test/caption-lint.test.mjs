import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  parseCaptions,
  lintCaptions,
  fixCaptions,
  formatCaptions,
  displayWidth,
  detectFormat,
  stripTags,
  parseTimestamp,
} from "../dist/index.js";

const rules = (issues) => issues.map((i) => i.rule);

test("parses SRT with BOM, CRLF and missing indices", () => {
  const input =
    "\uFEFF00:00:01,000 --> 00:00:02,500\r\nHello world\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nSecond line\r\n";
  const cues = parseCaptions(input);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, 2500);
  assert.equal(cues[0].text, "Hello world");
  assert.equal(cues[1].id, "2");
});

test("parses WebVTT with ids, settings and NOTE blocks", () => {
  const input = readFileSync(new URL("../examples/bad.vtt", import.meta.url), "utf-8");
  assert.equal(detectFormat(input), "vtt");
  const cues = parseCaptions(input);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].id, "intro");
  assert.equal(cues[0].settings, "align:center");
  assert.equal(cues[0].startMs, 500);
});

test("good example passes the youtube preset", () => {
  const input = readFileSync(new URL("../examples/good.srt", import.meta.url), "utf-8");
  assert.deepEqual(lintCaptions(parseCaptions(input)), []);
});

test("bad example triggers the expected rules", () => {
  const input = readFileSync(new URL("../examples/bad.srt", import.meta.url), "utf-8");
  const found = new Set(rules(lintCaptions(parseCaptions(input), { preset: "shorts" })));
  for (const r of [
    "duration-too-short",
    "overlap",
    "cps-too-high",
    "line-too-long",
    "duration-too-long",
    "too-many-lines",
    "empty-cue",
    "non-monotonic",
  ]) {
    assert.ok(found.has(r), `expected rule ${r}, got ${[...found].join(",")}`);
  }
});

test("gap-too-small fires only below the configured gap", () => {
  const cues = parseCaptions(
    "1\n00:00:00,000 --> 00:00:02,000\nFirst cue here.\n\n2\n00:00:02,020 --> 00:00:04,000\nSecond cue here.\n",
  );
  assert.ok(rules(lintCaptions(cues)).includes("gap-too-small"));
  assert.ok(!rules(lintCaptions(cues, { minGapMs: 10 })).includes("gap-too-small"));
});

test("CJK reading speed uses the CJK limit, display width counts CJK as 2", () => {
  assert.equal(displayWidth("你好ab"), 6);
  const cues = parseCaptions(
    "1\n00:00:00,000 --> 00:00:01,000\n这一句有十四个汉字左右哦呀\n",
  );
  const issues = lintCaptions(cues);
  assert.ok(issues.some((i) => i.rule === "cps-too-high" && i.message.includes("CJK")));
  assert.ok(!rules(lintCaptions(cues, { maxCpsCjk: 20 })).includes("cps-too-high"));
});

test("presets differ: broadcast is stricter than youtube", () => {
  const cues = parseCaptions(
    "1\n00:00:00,000 --> 00:00:01,000\nNineteen chars here!\n",
  );
  // 17 non-space chars in 1s: ok for youtube (20), too fast for broadcast (17 is
  // not > 17, so use a slightly longer line to separate them clearly).
  const cues2 = parseCaptions(
    "1\n00:00:00,000 --> 00:00:01,000\nEighteen chars ok!!!\n",
  );
  assert.ok(!rules(lintCaptions(cues, { preset: "youtube" })).includes("cps-too-high"));
  assert.ok(rules(lintCaptions(cues2, { preset: "broadcast" })).includes("cps-too-high"));
  assert.ok(!rules(lintCaptions(cues2, { preset: "youtube" })).includes("cps-too-high"));
});

test("unknown preset and bad options throw", () => {
  assert.throws(() => lintCaptions([], { preset: "nope" }), /Unknown preset/);
  assert.throws(() => lintCaptions([], { maxCps: 0 }), /positive number/);
});

test("fix removes empty cues, trims overlaps, rewraps long lines, keeps text", () => {
  const input = readFileSync(new URL("../examples/bad.srt", import.meta.url), "utf-8");
  const { cues, changes } = fixCaptions(parseCaptions(input), { preset: "youtube" });
  assert.ok(changes.length >= 3, changes.join("; "));
  assert.ok(cues.every((c) => c.text.trim() !== ""));
  for (let i = 1; i < cues.length; i++) {
    // The out-of-order cue cannot be safely reordered, so only check that
    // no cue overlaps its predecessor in start order for the fixed prefix.
    if (cues[i].startMs >= cues[i - 1].startMs) {
      assert.ok(cues[i].startMs >= cues[i - 1].endMs || cues[i].index === cues.length);
    }
  }
  const long = cues.find((c) => c.text.includes("far too long"));
  assert.ok(long.lines.length > 1);
  assert.ok(long.lines.every((l) => displayWidth(l) <= 42));
  // Text content preserved apart from line breaks.
  assert.equal(
    long.text.replace(/\s+/g, " "),
    "This sentence is far too long to read comfortably in the time it stays on screen here",
  );
});

test("formatCaptions round-trips SRT and VTT", () => {
  const cues = parseCaptions(
    "1\n00:00:01,000 --> 00:00:02,000\nHello.\n\n2\n00:00:02,500 --> 00:00:03,500\nWorld.\n",
  );
  const srt = formatCaptions(cues, "srt");
  assert.deepEqual(
    parseCaptions(srt).map((c) => [c.startMs, c.endMs, c.text]),
    cues.map((c) => [c.startMs, c.endMs, c.text]),
  );
  const vtt = formatCaptions(cues, "vtt");
  assert.ok(vtt.startsWith("WEBVTT"));
  assert.equal(parseCaptions(vtt).length, 2);
});

test("CLI: exit codes, json format, stdin, fix", () => {
  const cli = new URL("../dist/cli.js", import.meta.url).pathname;
  const good = new URL("../examples/good.srt", import.meta.url).pathname;
  const bad = new URL("../examples/bad.srt", import.meta.url).pathname;

  const okRun = spawnSync("node", [cli, good], { encoding: "utf-8" });
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.match(okRun.stdout, /no issues/);

  const badRun = spawnSync("node", [cli, bad, "--preset", "shorts", "--format", "json"], {
    encoding: "utf-8",
  });
  assert.equal(badRun.status, 1);
  const report = JSON.parse(badRun.stdout);
  assert.ok(report.issues.length > 0);
  assert.ok(report.issues[0].suggestion);

  const stdinRun = spawnSync("node", [cli, "-", "--format", "markdown"], {
    input: readFileSync(bad, "utf-8"),
    encoding: "utf-8",
  });
  assert.equal(stdinRun.status, 1);
  assert.match(stdinRun.stdout, /\| Cue \|/);

  const fixRun = spawnSync("node", [cli, "--fix", bad], { encoding: "utf-8" });
  assert.equal(fixRun.status, 0, fixRun.stderr);
  assert.match(fixRun.stderr, /fixed:/);
  assert.ok(parseCaptions(fixRun.stdout).length >= 4);

  const usage = spawnSync("node", [cli, "--nope"], { encoding: "utf-8" });
  assert.equal(usage.status, 2);

  const help = execFileSync("node", [cli, "--help"], { encoding: "utf-8" });
  assert.match(help, /caption-lint <file/);
});

test("character references are measured as the visible text they render as", () => {
  // &amp; renders as one character, not five.
  assert.equal(displayWidth("Tom &amp; Jerry"), 11);
  // Single-pass decoding: &amp;lt; is the literal text "&lt;", and
  // decoded angle brackets are text, not tags to strip.
  assert.equal(stripTags("&lt;b&gt; &amp;lt; &#65; &#x42;"), "<b> &lt; A B");
  // Unknown references are left untouched.
  assert.equal(stripTags("&copy; &#xD800;"), "&copy; &#xD800;");

  // A cue that only renders as a non-breaking space is empty.
  const blank = parseCaptions("1\n00:00:00,000 --> 00:00:02,000\n&nbsp;\n");
  assert.ok(rules(lintCaptions(blank)).includes("empty-cue"));

  // Entity-heavy text must not trip the reading-speed limit on the
  // reference syntax alone: visible text is "a & b & c" (5 non-space).
  const entities = parseCaptions(
    "1\n00:00:00,000 --> 00:00:01,000\na &amp; b &amp; c\n",
  );
  assert.ok(!rules(lintCaptions(entities)).includes("cps-too-high"));
});

test("timestamps with out-of-range seconds/minutes are rejected, not normalized", () => {
  assert.throws(() => parseTimestamp("00:00:99,000"), /Invalid timestamp/);
  assert.throws(() => parseTimestamp("01:75:00.000"), /Invalid timestamp/);
  assert.throws(
    () => parseCaptions("1\n00:00:60,000 --> 00:01:02,000\nHi\n"),
    /Invalid timestamp/,
  );
  // Bare MM:SS.mmm may exceed 59 minutes in long-form WebVTT.
  assert.equal(parseTimestamp("75:00.500"), 75 * 60_000 + 500);
});

test("display width ignores combining marks and counts emoji sequences once", () => {
  assert.equal(displayWidth("cafe\u0301"), 4); // e + combining acute = one glyph
  assert.equal(displayWidth("你好ab"), 6); // CJK still double width
  assert.equal(displayWidth("👋🏽 hi"), 5); // emoji + skin tone = one double-width glyph
  assert.equal(displayWidth("👨‍👩‍👧 family"), 9); // ZWJ sequence renders as one glyph
  assert.equal(displayWidth("a\u200Bb"), 2); // zero-width space adds nothing
});
