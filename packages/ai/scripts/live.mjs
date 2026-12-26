/**
 * Optional check against a real service. Never run by the tests; a full run costs a few cents at most
 * and sends made-up text only. Keys come from the environment and are not printed.
 *
 *   DEEPSEEK_API_KEY=… node --experimental-transform-types scripts/live.mjs deepseek
 *   node --experimental-transform-types scripts/live.mjs ollama qwen3-vl:8b 192.168.1.20
 */
import { createAiClient, explainError, testConnection } from "../src/index.ts";

const KEYS = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  qwen: "DASHSCOPE_API_KEY",
  zhipu: "ZHIPU_API_KEY",
  kimi: "MOONSHOT_API_KEY",
  doubao: "ARK_API_KEY",
  siliconflow: "SILICONFLOW_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

const [preset, model, baseUrl] = process.argv.slice(2);
if (!preset || (!(preset in KEYS) && !baseUrl)) {
  console.error(`usage: live.mjs <${Object.keys(KEYS).join("|")}> [model] [address]\n       live.mjs <ollama|lmstudio|custom> <model> <address>`);
  process.exit(2);
}
const connection = { preset, apiKey: process.env[KEYS[preset] ?? "CUSTOM_API_KEY"], ...(baseUrl ? { baseUrl } : {}), ...(model ? { models: { large: model } } : {}) };

const test = await testConnection(connection);
console.log("connection", JSON.stringify(test));
if (!test.ok) process.exit(1);

const ai = createAiClient({ connection: { ...connection, learned: test.learned }, locale: "zh-Hant" });
const notice = "停水通知\n因管線維修，本社區訂於2026年3月14日上午9時至下午5時停水，請住戶以經提前儲水。\n如有問題請洽管理室，分機 204。";
const lease = "Lease\nTenant: Ann Example. Rent: 900 a month, due on the 5th.\nThe tenant gives three months' notice.\nDeposit: 1,800, returned within 30 days.";

const checks = {
  translate: [() => ai.translate({ blocks: notice.split("\n").map((text, i) => ({ id: `b${i}`, text })), to: "en" }), (r) => r.blocks.every((b) => b.status === "done") && /204/.test(r.blocks[2].text)],
  proofread: [() => ai.proofread({ pages: [{ page: 1, text: notice }] }), (r) => r.edits.some((e) => e.before.includes("以") && e.start > 30)],
  coedit: [() => ai.coedit({ pages: [{ page: 1, text: lease }], instruction: "Replace the tenant's name by 'the tenant' and double the deposit" }), (r) => r.edits.some((e) => e.after?.includes("3,600"))],
  polish: [() => ai.polish({ text: notice, tone: "formal" }), (r) => r.facts.missing.length === 0 && r.text.length > 30],
  beautify: [() => ai.beautify({ text: notice, template: "auto" }), (r) => r.document.template === "notice" && r.document.title.length > 0],
  summarize: [() => ai.summarize({ pages: [{ page: 1, text: lease }] }), (r) => r.points.length > 0 && r.points.every((p) => p.page === 1)],
  ask: [() => ai.ask({ question: "What is the notice period?", documents: [{ id: "doc", title: "Lease", type: "contract", sensitive: false, pages: [{ page: 1, text: lease }] }] }), (r) => /three|3|三/.test(r.text) && r.citations.length > 0],
  solve: [() => ai.solve({ text: "小明有 3 盒鉛筆，每盒 12 枝，送給同學 15 枝，還剩幾枝？" }), (r) => /21/.test(r.answer)],
  suggestName: [() => ai.suggestName({ text: notice }), (r) => r.names.length > 0 && r.names.every((n) => n.length <= 60)],
};

let failed = 0;
for (const [name, [run, ok]] of Object.entries(checks)) {
  const start = Date.now();
  try {
    const r = await run();
    const good = ok(r);
    if (!good) failed++;
    const { meta, ...result } = r;
    console.log(`${good ? "ok  " : "BAD "} ${name}  ${Date.now() - start} ms  ${meta.usage.inputTokens ?? "?"}/${meta.usage.outputTokens ?? "?"} tokens  ${meta.warnings.join(",")}`);
    if (!good) console.log(JSON.stringify(result, null, 1).slice(0, 1500));
  } catch (e) {
    failed++;
    const p = explainError(e, "en");
    console.log(`FAIL ${name}  ${p.title}: ${p.detail ?? p.message}`);
  }
}
process.exit(failed ? 1 : 0);
