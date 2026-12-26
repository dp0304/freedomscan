import type { Locale } from "@freedomscan/schema";
import type { AiPresetId, AiProblem, AiProblemKind, LocalText } from "./client-types.ts";
import { AiInputError, AiProviderError, AllProvidersFailedError, FeatureDisabledError, QuotaExceededError, SensitiveConsentRequiredError, SensitiveDeviceOnlyError, type AiInputFault } from "./errors.ts";
import { AI_PRESETS, BILLING_URLS } from "./presets.ts";
import { fill, say } from "./texts.ts";

/** Errors in words: what happened and what to do about it. */

const t = (en: string, hant: string, hans: string): LocalText => ({ en, "zh-Hant": hant, "zh-Hans": hans });

const PROBLEMS: Record<AiProblemKind, { action: AiProblem["action"]; title: LocalText; message: LocalText }> = {
  bad_key: {
    action: "check_key",
    title: t("The key doesn't work", "金鑰無法使用", "密钥无法使用"),
    message: t("{p} did not accept this key. Copy it again from the key page: it may be cut off, deleted or expired.", "{p} 不接受這把金鑰。請到金鑰頁面重新複製：可能沒複製完整，或已刪除、過期。", "{p} 不接受这个密钥。请到密钥页面重新复制：可能没复制完整，或已删除、过期。"),
  },
  no_credit: {
    action: "add_credit",
    title: t("No credit left", "額度用完了", "额度用完了"),
    message: t("The {p} account has no credit or free allowance left. Top it up there, or choose another service.", "{p} 帳號已經沒有餘額或免費額度。請到該服務儲值，或改用其他服務。", "{p} 账号已经没有余额或免费额度。请到该服务充值，或改用其他服务。"),
  },
  region_blocked: {
    action: "change_region",
    title: t("Not available where you are", "你所在的地區無法使用", "你所在的地区无法使用"),
    message: t("{p} does not serve this country or region. Choose another service, or a model on your own computer.", "{p} 不提供服務給你目前所在的國家或地區。請改用其他服務，或自己電腦上的模型。", "{p} 不向你目前所在的国家或地区提供服务。请改用其他服务，或自己电脑上的模型。"),
  },
  no_images: {
    action: "change_model",
    title: t("This model can't see pictures", "這個模型看不懂圖片", "这个模型看不了图片"),
    message: t("Choose a model that reads pictures. {images}", "請換一個看得懂圖片的模型。{images}", "请换一个能看图的模型。{images}"),
  },
  rate_limit: {
    action: "wait",
    title: t("Too many requests", "請求太頻繁", "请求太频繁"),
    message: t("{p} asks you to wait {wait}. Free plans allow only a few requests per minute and day.", "{p} 請你等{wait}再試。免費方案每分鐘和每天的次數有限。", "{p} 请你等{wait}再试。免费方案每分钟和每天的次数有限。"),
  },
  model_missing: {
    action: "change_model",
    title: t("Model not found", "找不到這個模型", "找不到这个模型"),
    message: t("{p} does not have this model, or it is not switched on for your account. Choose another one from the list.", "{p} 沒有這個模型，或你的帳號還沒開通。請從清單換一個。", "{p} 没有这个模型，或你的账号还没开通。请从列表换一个。"),
  },
  too_long: {
    action: "shorten",
    title: t("Too long for this model", "內容太長", "内容太长"),
    message: t("Choose fewer pages, or a model with a larger context.", "請少選幾頁，或換一個能讀更長內容的模型。", "请少选几页，或换一个能读更长内容的模型。"),
  },
  refused: {
    action: "none",
    title: t("The service declined", "服務拒絕處理", "服务拒绝处理"),
    message: t("{p} did not want to process this content. Another service may do it.", "{p} 不願處理這份內容，可以換其他服務試試。", "{p} 不愿处理这份内容，可以换其他服务试试。"),
  },
  busy: {
    action: "retry",
    title: t("The service is busy", "服務忙碌中", "服务繁忙"),
    message: t("{p} has trouble answering right now. Try again in a few minutes.", "{p} 現在回應有困難，請過幾分鐘再試。", "{p} 现在响应有困难，请过几分钟再试。"),
  },
  timeout: {
    action: "retry",
    title: t("No answer in time", "等太久沒有回應", "等太久没有响应"),
    message: t("{p} did not answer in time. {hint}", "{p} 太久沒有回應。{hint}", "{p} 太久没有响应。{hint}"),
  },
  offline: {
    action: "retry",
    title: t("Can't connect", "連不上", "连接不上"),
    message: t("{p} can't be reached. {hint}", "無法連到 {p}。{hint}", "无法连接到 {p}。{hint}"),
  },
  bad_address: {
    action: "change_address",
    title: t("This address doesn't work", "位址不對", "地址不对"),
    message: t("There is no AI service at this address. It usually ends in /v1; plain http only works inside your own network.", "這個位址沒有 AI 服務。位址通常以 /v1 結尾；http 只能用在自己的區域網路。", "这个地址没有 AI 服务。地址通常以 /v1 结尾；http 只能用在自己的局域网。"),
  },
  bad_answer: {
    action: "retry",
    title: t("The answer can't be used", "答案無法使用", "答案无法使用"),
    message: t("The model's answer could not be read. Try again, or choose a stronger model.", "讀不懂模型給的答案。請再試一次，或換一個更強的模型。", "读不懂模型给的答案。请再试一次，或换一个更强的模型。"),
  },
  cancelled: { action: "none", title: t("Cancelled", "已取消", "已取消"), message: t("Nothing was changed.", "沒有任何變更。", "没有任何更改。") },
  consent_needed: {
    action: "none",
    title: t("This looks private", "這份內容很私密", "这份内容很私密"),
    message: t("The document has personal data (ID, medical, tax or bank). It is only sent after you agree.", "文件含有個人資料（證件、醫療、稅務或銀行）。你同意後才會送出。", "文件含有个人信息（证件、医疗、税务或银行）。你同意后才会发送。"),
  },
  device_only: {
    action: "none",
    title: t("Stays on this device", "只留在這台裝置", "只留在本设备"),
    message: t("You chose never to send sensitive documents to an AI service. You can change that in the settings.", "你設定了敏感文件不送往任何 AI 服務，可在設定中更改。", "你设置了敏感文件不发送给任何 AI 服务，可在设置中更改。"),
  },
  feature_off: { action: "none", title: t("Not available", "無法使用", "无法使用"), message: t("This feature is switched off in this version of the app.", "這個版本的 App 沒有開放這項功能。", "这个版本的 App 没有开放这项功能。") },
  bad_input: { action: "none", title: t("Nothing to work on", "沒有可處理的內容", "没有可处理的内容"), message: t("{input}", "{input}", "{input}") },
  unknown: { action: "retry", title: t("Something went wrong", "發生錯誤", "出错了"), message: t("Try again.", "請再試一次。", "请再试一次。") },
};

const INPUT: Record<AiInputFault, LocalText> = {
  no_text: t("No text was recognised in this document.", "這份文件沒有辨識到文字。", "这份文件没有识别到文字。"),
  no_picture: t("A picture of the page is needed.", "需要頁面的圖片。", "需要页面的图片。"),
  no_question: t("Type a question or take a picture of it.", "請輸入問題，或拍下題目。", "请输入问题，或拍下题目。"),
  no_instruction: t("Say what should be changed into what.", "請說明要把什麼改成什麼。", "请说明要把什么改成什么。"),
  no_findings: t("There are no findings to explain.", "沒有可以說明的檢查結果。", "没有可以说明的检查结果。"),
};

const LOCAL: ReadonlySet<string> = new Set(["ollama", "lmstudio"]);
const HINTS = {
  online: t("Check the internet connection and try again.", "請檢查網路連線後再試。", "请检查网络连接后再试。"),
  local: t("Is the computer on, in the same Wi-Fi, and open to other devices?", "請確認電腦已開機、在同一個 Wi-Fi，並允許其他裝置連線。", "请确认电脑已开机、在同一个 Wi-Fi，并允许其他设备连接。"),
  loading: t("A large model may still be loading; try again or choose a smaller one.", "大型模型可能還在載入，請再試一次或換小一點的。", "大型模型可能还在加载，请再试一次或换小一点的。"),
};

function kindOf(e: AiProviderError): AiProblemKind {
  switch (e.kind) {
    case "auth":
      return "bad_key";
    case "billing":
      return "no_credit";
    case "region":
      return "region_blocked";
    case "no_images":
    case "rate_limit":
    case "too_long":
    case "timeout":
      return e.kind;
    case "refusal":
      return "refused";
    case "overloaded":
    case "server":
      return "busy";
    case "network":
      return "offline";
    case "aborted":
      return "cancelled";
    case "bad_address":
      return "bad_address";
    case "invalid_response":
      return e.code === "html" ? "bad_address" : "bad_answer";
    case "not_found":
      // Own addresses: a 404 that doesn't talk about a model means the path is wrong.
      return (LOCAL.has(e.provider) || e.provider === "custom") && !/model/i.test(e.detail ?? "") ? "bad_address" : "model_missing";
    case "bad_request":
      return "unknown";
  }
}

function waitInWords(seconds: number | undefined, locale: Locale): string {
  if (!seconds) return say(locale, t("a minute", "一分鐘", "一分钟"));
  const [unit, n] = seconds < 100 ? [t("{n} seconds", " {n} 秒", " {n} 秒"), seconds] : seconds < 6000 ? [t("{n} minutes", " {n} 分鐘", " {n} 分钟"), Math.ceil(seconds / 60)] : [t("{n} hours", " {n} 小時", " {n} 小时"), Math.ceil(seconds / 3600)];
  return fill(say(locale, unit), { n });
}

/** Turn anything a task or `testConnection` threw into words for the screen. */
export function explainError(error: unknown, locale: Locale = "en"): AiProblem {
  const make = (kind: AiProblemKind, values: Record<string, string> = {}, more: Partial<AiProblem> = {}): AiProblem => {
    const p = PROBLEMS[kind];
    return { kind, title: say(locale, p.title), message: fill(say(locale, p.message), values).trim(), action: p.action, ...more };
  };
  if (error instanceof SensitiveConsentRequiredError) return make("consent_needed");
  if (error instanceof SensitiveDeviceOnlyError) return make("device_only");
  if (error instanceof FeatureDisabledError) return make("feature_off");
  if (error instanceof AiInputError) return make("bad_input", { input: say(locale, INPUT[error.fault]) }, { detail: error.message });
  if (error instanceof QuotaExceededError) return make("no_credit", { p: "Freedomscan" });
  if (error instanceof AllProvidersFailedError) return make("busy", { p: "Freedomscan" });
  if (!(error instanceof AiProviderError)) {
    if (error instanceof Error && error.name === "AbortError") return make("cancelled");
    return make("unknown", {}, { detail: error instanceof Error ? error.message : String(error) });
  }

  const kind = kindOf(error);
  const preset = AI_PRESETS[error.provider as AiPresetId] as (typeof AI_PRESETS)[AiPresetId] | undefined;
  const local = LOCAL.has(error.provider);
  const seconds = error.retryAfterMs ? Math.ceil(error.retryAfterMs / 1000) : undefined;
  const problem = make(
    kind,
    {
      p: preset ? say(locale, preset.name) : error.provider,
      images: preset ? say(locale, preset.imageModels) : "",
      wait: waitInWords(seconds, locale),
      hint: say(locale, local ? (kind === "timeout" ? HINTS.loading : HINTS.local) : HINTS.online),
    },
    { detail: error.detail ?? error.message },
  );
  if (error.code === "no_key" && preset) {
    problem.title = say(locale, t("No key yet", "還沒有金鑰", "还没有密钥"));
    problem.message = fill(say(locale, t("Create a key in your {p} account and paste it here.", "請在 {p} 帳號建立金鑰，再貼到這裡。", "请在 {p} 账号创建密钥，再粘贴到这里。")), { p: say(locale, preset.name) });
    delete problem.detail;
  } else if (kind === "bad_key" && preset?.otherBaseUrls) {
    problem.message += fill(
      say(locale, t(" Keys only work with the site they were made on: if yours is from {other}, choose that address.", "金鑰只能用在建立它的站點：若是在{other}建立的，請改選那個位址。", "密钥只能用在创建它的站点：如果是在{other}创建的，请改选那个地址。")),
      { other: preset.otherBaseUrls.map((o) => say(locale, o.label)).join(" / ") },
    );
  }
  if (kind === "bad_key" && preset?.keyUrl) problem.url = preset.keyUrl;
  if (kind === "no_credit" && preset) problem.url = BILLING_URLS[preset.id] ?? preset.keyUrl ?? undefined;
  if (kind === "rate_limit") problem.retryAfterMs = error.retryAfterMs ?? 60_000;
  return problem;
}
