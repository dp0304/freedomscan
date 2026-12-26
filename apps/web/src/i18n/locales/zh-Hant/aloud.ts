import type { AloudKey } from "../en/aloud.ts";

/** Traditional Chinese (Taiwan usage) — every key of en/aloud.ts. */
const aloud: Record<AloudKey, string> = {
  "aloud.title": "朗讀",
  "aloud.opening": "正在準備文字…",
  "aloud.play": "繼續",
  "aloud.pause": "暫停",
  "aloud.before": "上一句",
  "aloud.after": "下一句",
  "aloud.at": "第 {n} 句，共 {total} 句",
  "aloud.onPage": "在第 {page} 頁",
  "aloud.speed": "速度",
  "aloud.voice": "聲音",
  "aloud.voices.own": "這台裝置上的",
  "aloud.voices.web": "來自網路（文字會傳出去）",
  "aloud.close": "結束朗讀",
  "aloud.noText": "這裡沒有可以朗讀的文字。",
  "aloud.noVoice": "這台裝置沒有{language}的聲音，可以到系統設定裡加一個。",
  "aloud.noVoice.web": "可以選網路上的聲音，文字會傳過去。",
  "aloud.failed": "聲音沒有開始，換一個試試。",
};
export default aloud;
