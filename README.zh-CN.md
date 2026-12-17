# caption-lint（中文说明）

检查 SRT / WebVTT 字幕质量的 CLI + 库，零运行时依赖，Node.js 18+。
专治 AI 生成字幕的常见毛病：阅读速度过快、单行过长、时间重叠、
闪现字幕（还没看清就消失）、字幕间隔太小。面向短视频、YouTube、
头条等创作者，以及自动生成字幕的开发流水线。

## 快速上手

```bash
npx caption-lint subtitles.srt --preset shorts   # 竖屏短视频预设
npx caption-lint examples/bad.srt --preset shorts
npx caption-lint --fix subtitles.srt -o subtitles.fixed.srt
cat subtitles.srt | npx caption-lint - --format json
```

有问题时退出码为 `1`，可直接放进 CI 卡发布。

## 预设

| 选项 | `shorts` | `youtube`（默认） | `broadcast` |
|---|---|---|---|
| 最大字符/秒 | 17 | 20 | 17 |
| 最大中文字符/秒 | 10 | 12 | 9 |
| 最短显示 | 800 ms | 800 ms | 1200 ms |
| 最长显示 | 5000 ms | 7000 ms | 6000 ms |
| 最小间隔 | 80 ms | 40 ms | 120 ms |
| 单行最大宽度（中文计 2） | 32 | 42 | 37 |

中文按字数单独计阅读速度（默认 12 字/秒），不和英文混算。

## --fix 安全修复

只做不改变字幕内容的修复：删空字幕、把重叠的结束时间截到下一条开始、
长行按标点/空格折行。改了什么会列在 stderr；阅读速度、顺序错乱这类
需要改文案的问题只报告、不瞎改。

## 库用法

```ts
import { parseCaptions, lintCaptions, fixCaptions } from "caption-lint";

const cues = parseCaptions(srtText);
const issues = lintCaptions(cues, { preset: "shorts" });
```

离线 demo：浏览器打开 `demo/index.html`，粘贴字幕即时出问题列表。
完整规则表与限制说明见英文 [README.md](README.md)。MIT 协议。
