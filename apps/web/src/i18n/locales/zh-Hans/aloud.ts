import type { AloudKey } from "../en/aloud.ts";

/** Simplified Chinese (mainland usage) — every key of en/aloud.ts. */
const aloud: Record<AloudKey, string> = {
  "aloud.title": "朗读",
  "aloud.opening": "正在准备文字…",
  "aloud.play": "继续",
  "aloud.pause": "暂停",
  "aloud.before": "上一句",
  "aloud.after": "下一句",
  "aloud.at": "第 {n} 句，共 {total} 句",
  "aloud.onPage": "在第 {page} 页",
  "aloud.speed": "速度",
  "aloud.voice": "声音",
  "aloud.voices.own": "这台设备上的",
  "aloud.voices.web": "来自网络（文字会传出去）",
  "aloud.close": "结束朗读",
  "aloud.noText": "这里没有可以朗读的文字。",
  "aloud.noVoice": "这台设备没有{language}的声音，可以到系统设置里加一个。",
  "aloud.noVoice.web": "可以选网络上的声音，文字会传过去。",
  "aloud.failed": "声音没有开始，换一个试试。",
};
export default aloud;
