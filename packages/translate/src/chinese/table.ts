/** One step of a conversion: the longest phrase that fits, else character by character. */
export interface Step {
  chars: ReadonlyMap<string, string>;
  phrases: ReadonlyMap<string, string>;
  /** Longest phrase by its first two characters. */
  longest: ReadonlyMap<string, number>;
}

/** `chars`: pairs of characters. `rows`: see scripts/opencc.ts. */
export function table(chars: string, rows: string): Step {
  const map = new Map<string, string>();
  const all = [...chars];
  for (let i = 0; i + 1 < all.length; i += 2) if (!map.has(all[i]!)) map.set(all[i]!, all[i + 1]!);
  const phrases = new Map<string, string>();
  const longest = new Map<string, number>();
  if (rows) for (const row of rows.split("\n")) {
    const [whole, other] = row.split("=") as [string, string?];
    const from = other === undefined ? whole.replace(/[0-9a-z].*$/su, "") : whole;
    let to = other;
    if (to === undefined) {
      const c = [...from].map((x) => map.get(x) ?? x);
      const exceptions = [...whole.slice(from.length)];
      for (let i = 0; i + 1 < exceptions.length; i += 2) c[parseInt(exceptions[i]!, 36)] = exceptions[i + 1]!;
      to = c.join("");
    }
    phrases.set(from, to);
    const key = from.slice(0, 2);
    longest.set(key, Math.max(longest.get(key) ?? 0, from.length));
  }
  return { chars: map, phrases, longest };
}

export function convertWith(text: string, step: Step): string {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const most = Math.min(step.longest.get(text.slice(i, i + 2)) ?? 0, text.length - i);
    let n = most;
    for (; n > 1; n--) {
      const to = step.phrases.get(text.slice(i, i + n));
      if (to === undefined) continue;
      out += to;
      break;
    }
    if (n > 1) i += n;
    else {
      const c = String.fromCodePoint(text.codePointAt(i)!);
      out += step.chars.get(c) ?? c;
      i += c.length;
    }
  }
  return out;
}
