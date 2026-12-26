/**
 * Korean is set with blanks between words, but most of its lines are broken between any two syllables. Is there a
 * blank between the last syllable of a line and the first of the next? How much more often than usual a syllable ends
 * or begins a word (whole powers of e), counted in 16 000 sentences of Tatoeba (tatoeba.org, CC BY 2.0). The two
 * together are right in nine of ten places.
 */

const ENDS: Readonly<Record<string, string>> = {
  "-4": "하있했었보않좋습으없모았입녀싶메같바되겠버먹합르많예누언매렸났렇왔돌감죽갔졌떻찾받였쓰셨봤싫읽엇웠랐쳤곳케베추최찮잡함믿맞끝확됐괜겼귀군줬셔냈초착맛",
  "-3": "니톰사생오소당동프공영조남불타작파처결양머얼레항편빨복목몰답태잠현포놀능창평얘샀완충뭔듣걱잊앉빌숙퓨취잃늦힘밖놓슬쉬폭탐잖떨쉽송끼싸",
  "-2": "어아자우스마세전여람부정문알화요각비학계집배원성위행유식책치친관용십혼달필회열노연재님호절반외키턴빠토눈떠독강애법카천력짓씨따출웃존엄증망커담죄억변숨등탁민축즐향페견앞렵컴럽퍼밀찰깨겁갑황똑브류팔례판녕",
  "-1": "그나리다시것거들주라신대저구미려실물국음중분살트디선드방개까심피래교름발명경워침산단크루돈설후험종역근임업손코점티움악겨별격표형월병걔봐림준석벌박족락돼쟁굴쪽글료택꿈풍철채틀텔삼급",
  "1": "이에가지도수안야과와금테잘운때늘못날줄본데른길갈란된될께릴볼희둘짜막또엔찍칠며긴끔",
  "2": "고서로할걸더건든린몇런던럼록혀널냥",
  "3": "는의게난면히왜슨큰뭘큼곧",
  "4": "은을를좀떤넌",
};

const BEGINS: Readonly<Record<string, string>> = {
  "-4": "는에은을니를리었으람면랑았려래워르렸름렇른님떻란턴셨력엇슨럼께웠랐릴찮떤겼림",
  "-3": "요야로라습까녀겠트히든린져였루험록락렵럽녕퓨죠료냐찰냥큼잖례류",
  "-2": "다서의러각늘디터났십졌런던업곤군냈족혀쟁송",
  "-1": "이어고지기게스세인신구입과와장화간데국금테합심교양색레씨쳤움격희셔짜악며억능탁착석민견페쪽퍼엔철황끼",
  "1": "일거주마생대전우오정걸문적소되건동물두프비학영계차줄선유방진번당개발관피파타친왔경혼갔산달단연길감재빠약절올새된키후밤법느편애설종독곳점볼출근함표권막됐천현확형별변베포병향담칠죄써긴글겁갑슬텐월숙똑",
  "2": "사것수말보내안여모더바중때메공배집위조날언저불결노돼갈받반봤외강될항태온목잡웃추따손놀존둘잠준귀케숨축잔엄벌취놓평초깨떨채창싸널",
  "3": "있없같너먹살못책매남필얼쓰몇떠돈눈참빨맞충커듣즐앞맛또꿈",
  "4": "그않좋싶알톰잘많좀누죽돌열뭐찾싫읽몰왜끝믿최큰얘샀뭘완잊빌잃늦앉",
};

/** Three of ten places between two syllables part words. */
const USUAL = -0.82;

const weights = (t: Readonly<Record<string, string>>): Map<string, number> => new Map(Object.entries(t).flatMap(([w, all]) => Array.from(all, (c) => [c, Number(w)] as const)));
let ends: Map<string, number> | null = null;
let begins: Map<string, number> | null = null;

const HANGUL = /[\uac00-\ud7a3]/;

/** How likely a word ends between two characters of a Korean line, one of them a syllable: the logarithm of the odds. */
export function wordOdds(last: string, first: string): number {
  ends ??= weights(ENDS);
  begins ??= weights(BEGINS);
  if (/[.,!?;:%)\]}”’'"·…~\-/]/.test(first)) return -9;
  // "5월 18일(월) 오후": a comma or a bracket is followed by a blank, a number and its unit are not parted.
  const a = HANGUL.test(last) ? (ends.get(last) ?? 0) : /[,.!?;:)\]”’]/.test(last) ? 4 : 0;
  const b = HANGUL.test(first) ? (begins.get(first) ?? 0) : /[(\[]/.test(first) ? -1 : 1;
  return USUAL + a + b;
}

/** Does a word end between these two syllables? */
export const wordEnds = (last: string, first: string): boolean => wordOdds(last, first) > 0;

/** A blank of a line: its width in em and how likely a word ends there. */
export interface Blank {
  wide: number;
  odds: number;
}

/** Widths from which on a blank may part two words, em: it depends on the face, from narrow headline type to brush script. */
const FROM = Array.from({ length: 40 }, (_, i) => 0.13 + i * 0.01);
/** Blanks inside words are about equally wide, and so are those between words: how far they stray, em … */
const STRAY = 0.06;
/** … and what one that strays further counts for at most: a comma or a tab stands apart from its neighbours for reasons of its own. */
const FAR = 4;
/** What the whole page says counts for so much of what a line says itself: it may be set in another face. */
const PAGE = 0.3;
/** Where the border lies in most faces, for a line that says little. */
const MOST = 0.22;

/** How well each border agrees with the syllables on both sides of the blanks, and with there being two kinds of blanks. */
export function borders(blanks: readonly Blank[]): number[] {
  return FROM.map((from) => {
    const [n, sum] = [[0, 0], [0, 0]];
    for (const { wide } of blanks) {
      const kind = wide > from ? 1 : 0;
      n[kind]!++;
      sum[kind]! += Math.min(wide, 0.6);
    }
    let score = 0;
    for (const { wide, odds } of blanks) {
      const kind = wide > from ? 1 : 0;
      score -= Math.log1p(Math.exp(kind ? -odds : odds)) + Math.min(FAR, ((wide - sum[kind]! / n[kind]!) / STRAY) ** 2 / 2);
    }
    return score;
  });
}

/** The width from which on a blank of this line parts two words, em. `page`: `borders` of all its lines. */
export function wordBorder(line: readonly Blank[], page: readonly number[]): number {
  const own = borders(line);
  const total = own.map((v, i) => v + PAGE * page[i]! - ((FROM[i]! - MOST) / 0.1) ** 2);
  const best = Math.max(...total);
  // Several do as well when nothing lies between them: the middle.
  const same = total.flatMap((v, i) => (v > best - 1e-6 ? [FROM[i]!] : []));
  return (same[0]! + same[same.length - 1]!) / 2;
}
