import type { Messages } from "../../translator.ts";
import core from "./core.ts";
import tools from "./tools.ts";
import settings from "./settings.ts";

const messages: Messages = { ...core, ...tools, ...settings };
export default messages;
