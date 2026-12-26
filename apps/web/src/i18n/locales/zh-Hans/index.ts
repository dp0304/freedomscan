import type { Messages } from "../../messages.ts";
import core from "./core.ts";
import tools from "./tools.ts";
import papers from "./papers.ts";
import pictures from "./pictures.ts";
import settings from "./settings.ts";
import forms from "./forms.ts";
import compare from "./compare.ts";
import aloud from "./aloud.ts";
import rules from "./rules.ts";

const messages: Messages = { ...core, ...tools, ...papers, ...pictures, ...settings, ...forms, ...compare, ...aloud, ...rules };
export default messages;
