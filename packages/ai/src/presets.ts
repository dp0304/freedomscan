import type { Edition } from "@freedomscan/schema";
import type { AiPreset, AiPresetId, LearnedFacts, LocalText } from "./client-types.ts";

/**
 * The services a user can connect with their own key, and local model servers. Facts come from the
 * providers' own pages (see `checkedAt`); models and prices move fast, so every preset can be
 * overridden with `AiConnection.models` / `baseUrl`, and `listModels` asks the service itself.
 */

const CHECKED = "2026-12-22";
const same = (s: string): LocalText => ({ en: s, "zh-Hant": s, "zh-Hans": s });
const t = (en: string, hant: string, hans: string): LocalText => ({ en, "zh-Hant": hant, "zh-Hans": hans });
const all = t("All of its models read pictures.", "所有模型都看得懂圖片。", "所有模型都能看图。");

/** Sign up, make a key, paste it: the same everywhere, with the odd extra step. */
function steps(site: LocalText, extra?: { en: string; hant: string; hans: string }): AiPreset["keySteps"] {
  return {
    en: [`Open the key page and sign in to ${site.en.trim()}.`, ...(extra ? [extra.en] : []), "Create an API key and copy it.", "Paste it here. It stays on this device."],
    "zh-Hant": [`打開金鑰頁面，登入${site["zh-Hant"].trimEnd()}。`, ...(extra ? [extra.hant] : []), "建立一把 API 金鑰並複製。", "貼到這裡。金鑰只存在這台裝置上。"],
    "zh-Hans": [`打开密钥页面，登录${site["zh-Hans"].trimEnd()}。`, ...(extra ? [extra.hans] : []), "新建一个 API 密钥并复制。", "粘贴到这里。密钥只保存在本设备上。"],
  };
}

const PAY = { en: "Add a payment method or credit: a chat subscription does not include the API.", hant: "先儲值或綁定付款方式：聊天訂閱不包含 API。", hans: "先充值或绑定付款方式：聊天订阅不包含 API。" };
const TOP_UP = { en: "Top up a small amount.", hant: "先儲值一小筆。", hans: "先充值一小笔。" };

export const AI_PRESETS: Record<AiPresetId, AiPreset> = {
  anthropic: {
    id: "anthropic",
    name: same("Claude (Anthropic)"),
    api: "anthropic",
    baseUrl: "https://api.anthropic.com",
    keyUrl: "https://platform.claude.com/settings/keys",
    keySteps: steps(same(" Claude Console "), PAY),
    keyExample: "sk-ant-…",
    // Sonnet rather than Opus: half the price, and no data-retention condition for private papers.
    models: { small: "claude-haiku-5-5", large: "claude-sonnet-5-6", vision: "claude-sonnet-5-6" },
    imageModels: all,
    free: null,
    processedIn: "us",
    privacyUrl: "https://www.anthropic.com/legal/commercial-terms",
    editions: ["intl"],
    checkedAt: CHECKED,
  },
  openai: {
    id: "openai",
    name: same("OpenAI"),
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    keySteps: steps(same(" OpenAI Platform "), PAY),
    keyExample: "sk-…",
    models: { small: "gpt-6-luna", large: "gpt-6.2-sol", vision: "gpt-6.2-sol" },
    imageModels: t("All GPT-6 chat models.", "GPT-6 聊天模型都可以。", "GPT-6 聊天模型都可以。"),
    free: null,
    processedIn: "us",
    privacyUrl: "https://openai.com/enterprise-privacy/",
    editions: ["intl"],
    checkedAt: CHECKED,
  },
  gemini: {
    id: "gemini",
    name: same("Gemini (Google)"),
    api: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyUrl: "https://aistudio.google.com/apikey",
    keySteps: steps(same(" Google AI Studio ")),
    keyExample: "AIza…",
    models: { small: "gemini-3.5-flash-lite", large: "gemini-4-hydrogen", vision: "gemini-4-hydrogen" },
    imageModels: all,
    free: t(
      "Free with daily limits for Flash-Lite, Flash and Gemini 4 Hydrogen. Google may use what free users send to improve its products.",
      "Flash-Lite、Flash 和 Gemini 4 Hydrogen 有每日免費額度。Google 可能會用免費用戶送出的內容改進產品。",
      "Flash-Lite、Flash 和 Gemini 4 Hydrogen 有每日免费额度。Google 可能会用免费用户发送的内容改进产品。",
    ),
    freeTierTrains: true,
    processedIn: "various",
    privacyUrl: "https://ai.google.dev/gemini-api/terms",
    editions: ["intl"],
    checkedAt: CHECKED,
  },
  openrouter: {
    id: "openrouter",
    name: same("OpenRouter"),
    api: "openai_compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/settings/keys",
    keySteps: steps(same(" OpenRouter ")),
    keyExample: "sk-or-…",
    models: { small: "qwen/qwen3.8-flash", large: "anthropic/claude-sonnet-5.6", vision: "anthropic/claude-sonnet-5.6" },
    imageModels: t("One key for hundreds of models; the list shows which read pictures.", "一把金鑰可用數百種模型，清單會標出哪些看得懂圖片。", "一个密钥可用数百种模型，列表会标出哪些能看图。"),
    free: t(
      "Models ending in “:free” and “openrouter/free”: 50 requests a day, 1,000 after buying 10 credits.",
      "名稱結尾是「:free」的模型和「openrouter/free」：每天 50 次，儲值 10 點後每天 1,000 次。",
      "名称以“:free”结尾的模型和“openrouter/free”：每天 50 次，充值 10 点后每天 1,000 次。",
    ),
    processedIn: "various",
    privacyUrl: "https://openrouter.ai/privacy",
    editions: ["intl"],
    checkedAt: CHECKED,
  },
  deepseek: {
    id: "deepseek",
    name: same("DeepSeek"),
    api: "openai_compatible",
    baseUrl: "https://api.deepseek.com",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keySteps: steps(same(" DeepSeek "), TOP_UP),
    keyExample: "sk-…",
    models: { small: "deepseek-flash", large: "deepseek-v4-pro", vision: "deepseek-flash" },
    imageModels: t("deepseek-flash reads pictures, deepseek-v4-pro does not.", "deepseek-flash 看得懂圖片，deepseek-v4-pro 不行。", "deepseek-flash 能看图，deepseek-v4-pro 不能。"),
    free: null,
    processedIn: "cn",
    privacyUrl: "https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  qwen: {
    id: "qwen",
    name: t("Qwen (Alibaba Cloud)", "通義千問（阿里雲）", "通义千问（阿里云）"),
    api: "openai_compatible",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    otherBaseUrls: [
      { baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", label: t("Alibaba Cloud International (Singapore)", "阿里雲國際站（新加坡）", "阿里云国际站（新加坡）") },
    ],
    keyUrl: "https://bailian.console.aliyun.com/",
    keySteps: steps(t(" Alibaba Cloud Model Studio ", "阿里雲百煉", "阿里云百炼"), {
      en: "Outside mainland China use modelstudio.console.alibabacloud.com and the Singapore address here.",
      hant: "中國大陸以外請用 modelstudio.console.alibabacloud.com，並在這裡選新加坡位址。",
      hans: "中国大陆以外请用 modelstudio.console.alibabacloud.com，并在这里选新加坡地址。",
    }),
    keyExample: "sk-…",
    models: { small: "qwen3.8-flash", large: "qwen4-max", vision: "qwen4-max" },
    imageModels: t("qwen4-max, qwen3.8-flash, qwen3.7-plus and all “vl” models.", "qwen4-max、qwen3.8-flash、qwen3.7-plus 和所有「vl」模型。", "qwen4-max、qwen3.8-flash、qwen3.7-plus 和所有“vl”模型。"),
    free: t("1 million tokens per model for 90 days, Beijing region only.", "每個模型 100 萬 token，90 天內有效，只限北京區域。", "每个模型 100 万 token，90 天内有效，仅限北京地域。"),
    processedIn: "cn",
    privacyUrl: "https://help.aliyun.com/zh/model-studio/privacy-notice",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  zhipu: {
    id: "zhipu",
    name: t("GLM (Zhipu)", "智譜 GLM", "智谱 GLM"),
    api: "openai_compatible",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    otherBaseUrls: [{ baseUrl: "https://api.z.ai/api/paas/v4", label: t("Z.ai (international)", "Z.ai（國際站）", "Z.ai（国际站）") }],
    keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
    keySteps: steps(t(" BigModel (or z.ai abroad) ", "智譜開放平台（海外用 z.ai）", "智谱开放平台（海外用 z.ai）")),
    models: { small: "glm-5.3-flash", large: "glm-5.4", vision: "glm-5.4" },
    imageModels: t("glm-5.4, glm-5.3-flash and the “v” models, e.g. the free glm-4.6v-flash.", "glm-5.4、glm-5.3-flash 和帶「v」的模型，例如免費的 glm-4.6v-flash。", "glm-5.4、glm-5.3-flash 和带“v”的模型，例如免费的 glm-4.6v-flash。"),
    free: t("glm-4.6v-flash (reads pictures) and glm-4.7-flash (text) are free.", "glm-4.6v-flash（看得懂圖片）和 glm-4.7-flash（文字）免費。", "glm-4.6v-flash（能看图）和 glm-4.7-flash（文字）免费。"),
    processedIn: "cn",
    privacyUrl: "https://docs.bigmodel.cn/cn/terms/privacy-policy",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  kimi: {
    id: "kimi",
    name: same("Kimi (Moonshot)"),
    api: "openai_compatible",
    baseUrl: "https://api.moonshot.cn/v1",
    otherBaseUrls: [{ baseUrl: "https://api.moonshot.ai/v1", label: t("Kimi international (platform.kimi.ai)", "Kimi 國際站（platform.kimi.ai）", "Kimi 国际站（platform.kimi.ai）") }],
    keyUrl: "https://platform.kimi.com/console/api-keys",
    keySteps: steps(t(" Kimi Platform (platform.kimi.ai abroad) ", " Kimi 開放平台（海外用 platform.kimi.ai）", " Kimi 开放平台（海外用 platform.kimi.ai）"), TOP_UP),
    keyExample: "sk-…",
    models: { small: "kimi-k3", large: "kimi-k3.1-pro", vision: "kimi-k3.1-pro" },
    imageModels: t("kimi-k3 and kimi-k3.1-pro.", "kimi-k3 和 kimi-k3.1-pro。", "kimi-k3 和 kimi-k3.1-pro。"),
    free: null,
    processedIn: "cn",
    privacyUrl: "https://platform.kimi.com/docs/agreement/userprivacy",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  doubao: {
    id: "doubao",
    name: t("Doubao (Volcengine)", "豆包（火山方舟）", "豆包（火山方舟）"),
    api: "openai_compatible",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    keyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    keySteps: steps(t(" Volcengine Ark ", "火山方舟", "火山方舟"), {
      en: "Switch on the Doubao models under “Model activation”; without that the key does not work.",
      hant: "先在「開通管理」開通豆包模型，否則金鑰不能用。",
      hans: "先在“开通管理”中开通豆包模型，否则密钥不能用。",
    }),
    models: { small: "doubao-seed-2-1-lite-260915", large: "doubao-seed-2-1-pro-260915", vision: "doubao-seed-2-1-pro-260915" },
    imageModels: t("All Doubao Seed 2 models.", "豆包 Seed 2 系列都可以。", "豆包 Seed 2 系列都可以。"),
    free: t("A trial allowance per model; the console shows how much is left.", "每個模型有試用額度，剩餘量看控制台。", "每个模型有试用额度，剩余量见控制台。"),
    processedIn: "cn",
    privacyUrl: "https://www.volcengine.com/docs/6256/64902",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  siliconflow: {
    id: "siliconflow",
    name: t("SiliconFlow", "矽基流動 SiliconFlow", "硅基流动 SiliconFlow"),
    api: "openai_compatible",
    baseUrl: "https://api.siliconflow.cn/v1",
    otherBaseUrls: [{ baseUrl: "https://api.siliconflow.com/v1", label: t("SiliconFlow international", "SiliconFlow 國際站", "SiliconFlow 国际站") }],
    keyUrl: "https://cloud.siliconflow.cn/account/ak",
    keySteps: steps(t(" SiliconFlow ", "矽基流動", "硅基流动")),
    keyExample: "sk-…",
    models: { small: "zai-org/GLM-5.3-Flash", large: "Qwen/Qwen3.8-27B", vision: "Qwen/Qwen3.8-27B" },
    imageModels: t("Qwen 3.5 and later, GLM-5.3-Flash, DeepSeek-V4.1-Flash; the picture test tells for sure.", "Qwen 3.5 以後、GLM-5.3-Flash、DeepSeek-V4.1-Flash；用圖片測試確認最準。", "Qwen 3.5 及以后、GLM-5.3-Flash、DeepSeek-V4.1-Flash；用图片测试确认最准。"),
    free: t("Free text models: tencent/Hunyuan-MT-7B (translation) and THUDM/GLM-Z1-9B-0414.", "免費文字模型：tencent/Hunyuan-MT-7B（翻譯）和 THUDM/GLM-Z1-9B-0414。", "免费文字模型：tencent/Hunyuan-MT-7B（翻译）和 THUDM/GLM-Z1-9B-0414。"),
    processedIn: "cn",
    privacyUrl: "https://docs.siliconflow.cn/cn/legals/privacy-policy",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  ollama: {
    id: "ollama",
    name: t("Ollama (your computer)", "Ollama（自己的電腦）", "Ollama（自己的电脑）"),
    api: "openai_compatible",
    baseUrl: "",
    keyUrl: null,
    keySteps: {
      en: [
        "Install Ollama (ollama.com) on a computer in the same Wi-Fi.",
        "Get a model that reads pictures, e.g. “ollama pull qwen3-vl:8b”.",
        "Let other devices in: set OLLAMA_HOST to 0.0.0.0:11434 and restart Ollama.",
        "Enter the computer's address here, e.g. 192.168.1.20. No key is needed.",
      ],
      "zh-Hant": [
        "在同一個 Wi-Fi 的電腦上安裝 Ollama（ollama.com）。",
        "下載看得懂圖片的模型，例如「ollama pull qwen3-vl:8b」。",
        "讓其他裝置連進來：把 OLLAMA_HOST 設成 0.0.0.0:11434，再重新啟動 Ollama。",
        "在這裡輸入電腦的位址，例如 192.168.1.20。不需要金鑰。",
      ],
      "zh-Hans": [
        "在同一个 Wi-Fi 下的电脑上安装 Ollama（ollama.com）。",
        "下载能看图的模型，例如“ollama pull qwen3-vl:8b”。",
        "允许其他设备连接：把 OLLAMA_HOST 设为 0.0.0.0:11434，然后重启 Ollama。",
        "在这里输入电脑的地址，例如 192.168.1.20。不需要密钥。",
      ],
    },
    models: { small: null, large: null, vision: null },
    imageModels: t("Depends on the model; the list shows it.", "看模型而定，清單會標出來。", "取决于模型，列表会标出来。"),
    free: t("Free: it runs on your own computer.", "免費：在自己的電腦上執行。", "免费：在自己的电脑上运行。"),
    processedIn: "own",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  lmstudio: {
    id: "lmstudio",
    name: t("LM Studio (your computer)", "LM Studio（自己的電腦）", "LM Studio（自己的电脑）"),
    api: "openai_compatible",
    baseUrl: "",
    keyUrl: null,
    keySteps: {
      en: [
        "Install LM Studio (lmstudio.ai) on a computer in the same Wi-Fi and load a model that reads pictures.",
        "In the Developer tab start the server and turn on “Serve on Local Network”.",
        "Enter the computer's address here, e.g. 192.168.1.20.",
      ],
      "zh-Hant": [
        "在同一個 Wi-Fi 的電腦上安裝 LM Studio（lmstudio.ai），載入看得懂圖片的模型。",
        "在 Developer 分頁啟動伺服器，並打開「Serve on Local Network」。",
        "在這裡輸入電腦的位址，例如 192.168.1.20。",
      ],
      "zh-Hans": [
        "在同一个 Wi-Fi 下的电脑上安装 LM Studio（lmstudio.ai），加载能看图的模型。",
        "在 Developer 标签页启动服务器，并打开“Serve on Local Network”。",
        "在这里输入电脑的地址，例如 192.168.1.20。",
      ],
    },
    models: { small: null, large: null, vision: null },
    imageModels: t("Depends on the model; the list shows it.", "看模型而定，清單會標出來。", "取决于模型，列表会标出来。"),
    free: t("Free: it runs on your own computer.", "免費：在自己的電腦上執行。", "免费：在自己的电脑上运行。"),
    processedIn: "own",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
  custom: {
    id: "custom",
    name: t("Other service", "其他服務", "其他服务"),
    api: "openai_compatible",
    baseUrl: "",
    keyUrl: null,
    keySteps: {
      en: ["Enter the address of any OpenAI-compatible service; it usually ends in /v1.", "Paste its key, if it needs one.", "Pick a model from the list or type its name."],
      "zh-Hant": ["輸入任何相容 OpenAI 的服務位址，通常以 /v1 結尾。", "需要金鑰的話貼上金鑰。", "從清單選模型，或直接輸入名稱。"],
      "zh-Hans": ["输入任何兼容 OpenAI 的服务地址，通常以 /v1 结尾。", "需要密钥的话粘贴密钥。", "从列表选择模型，或直接输入名称。"],
    },
    models: { small: null, large: null, vision: null },
    imageModels: t("Depends on the model; the picture test tells.", "看模型而定，用圖片測試確認。", "取决于模型，用图片测试确认。"),
    free: null,
    processedIn: "unknown",
    editions: ["intl", "cn"],
    checkedAt: CHECKED,
  },
};

/** Presets for an edition, in the order to show them. Own computer and "other" come last. */
export function presetsFor(edition: Edition): AiPreset[] {
  return Object.values(AI_PRESETS).filter((p) => p.editions.includes(edition));
}

/** Where to add credit, when that is not the key page. */
export const BILLING_URLS: Partial<Record<AiPresetId, string>> = {
  anthropic: "https://platform.claude.com/settings/billing",
  openai: "https://platform.openai.com/settings/organization/billing",
  deepseek: "https://platform.deepseek.com/top_up",
  openrouter: "https://openrouter.ai/settings/credits",
};

const SEES =
  /claude-|gpt-[4-9]|\bo[34]\b|gemini|gemma-?[34]|qwen-?4|qwen3\.[5-9]|qwen[\w.-]*-?(vl|omni)|deepseek-(flash|v4\.1-flash|v4-flash-vision)|glm-(5\.4|5\.3-flash|5v|4\.\dv)|kimi-(k3|k2\.[5-7])|seed-(2|evolving)|\bvl\b|-vl|vision|llava|minicpm-v|internvl|pixtral|llama-?4|moondream|openrouter\/(auto|free)/i;
const BLIND =
  /deepseek-(v4-pro|v3|r1|chat|reasoner|v4-flash(?!-vision))|glm-(5\.[0-3]|5|4\.[5-7])(-(flash|air|x|prime|turbo))?$|glm-z1|qwen(2|2\.5|3)(:|-\d|-coder|$)|llama-?3(\.[13])?(:|-\d)|hunyuan-mt|embed|whisper|tts|gpt-6\.2-cyber|gpt-oss/i;

/** Can this model read pictures? undefined = only a test can tell. */
export function readsPictures(model: string, learned?: LearnedFacts): boolean | undefined {
  const known = learned?.images?.[model];
  if (known !== undefined) return known;
  if (/glm-5\.3-flash/i.test(model)) return true;
  if (BLIND.test(model)) return false;
  return SEES.test(model) ? true : undefined;
}
