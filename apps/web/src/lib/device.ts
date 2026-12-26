/** What this browser is called among the devices of an account: "Chrome · Mac", "Safari · iPhone". */
export function browserName(ua: string = navigator.userAgent): string {
  const browser = (
    [
      [/MicroMessenger/i, "WeChat"],
      [/\bEdgA?i?OS?\/|\bEdg\//, "Edge"],
      [/SamsungBrowser/, "Samsung Internet"],
      [/\bOPR\/|\bOpera\b/, "Opera"],
      [/Firefox\/|FxiOS\//, "Firefox"],
      [/CriOS\/|Chrome\/|Chromium\//, "Chrome"],
      [/Safari\//, "Safari"],
    ] as const
  ).find(([is]) => is.test(ua))?.[1];
  const system = (
    [
      [/iPhone|iPod/, "iPhone"],
      [/iPad/, "iPad"],
      [/HarmonyOS|OpenHarmony/, "HarmonyOS"],
      [/Android/, "Android"],
      [/CrOS/, "ChromeOS"],
      [/Mac OS X|Macintosh/, "Mac"],
      [/Windows/, "Windows"],
      [/Linux|X11/, "Linux"],
    ] as const
  ).find(([is]) => is.test(ua))?.[1];
  return [browser ?? "Web", system].filter(Boolean).join(" · ");
}
