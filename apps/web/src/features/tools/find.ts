/** Finding a tool by what people call it: its name, other words for it, what it does. */
import { searchFold } from "@freedomscan/core";
import { TOOLS, type ToolInfo } from "../../app/paths.ts";
import type { MessageKey } from "../../i18n/index.tsx";

/** Where `word` starts in `text`: Chinese anywhere, letters only at the start of a word ("id" is not in "grid"). */
function startOf(text: string, word: string): number {
  const letter = /^[a-z0-9]/.test(word);
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) if (!letter || i === 0 || !/[a-z0-9]/.test(text[i - 1]!)) return i;
  return -1;
}

/** The tools that every word of the query fits, the ones found by their name first. 证件 finds 證件. */
export function findTools(query: string, t: (key: MessageKey) => string): ToolInfo[] {
  const terms = searchFold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return (TOOLS as readonly ToolInfo[])
    .flatMap((tool) => {
      const [title, words, desc] = (["title", "words", "desc"] as const).map((part) => searchFold(t(`tools.${tool.id}.${part}` as MessageKey)));
      // The id is the English name, which people type in every language ("id", "watermark").
      const texts = [title!, words!, tool.id.replaceAll("-", " "), desc!];
      const places = terms.map((q) => {
        const n = texts.findIndex((text) => startOf(text, q) >= 0);
        return n < 0 ? -1 : n * 1000 + startOf(texts[n]!, q);
      });
      return places.includes(-1) ? [] : [{ tool, at: Math.min(...places) }];
    })
    .sort((a, b) => a.at - b.at)
    .map((x) => x.tool);
}
