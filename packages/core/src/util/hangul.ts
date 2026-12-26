/**
 * Korean as papers set it: titles and the names of boxes are stretched to one width ("성    명", "재 직 기 간", "진 단 서"),
 * and the reader gives every syllable apart, or as a line of its own.
 */

/** Titles of boxes, and what stands at the foot of a letter. (Those of papers are known to `title.ts`.) */
const WIDE: ReadonlySet<string> = new Set(
  `성명 이름 주소 소속 직위 직급 직책 직업 부서 용도 상호 업태 종목 대표 대표자 대표이사 성별 국적 본적 합계 총계 소계 총액 금액 단가 수량 규격 품목 품명 비고 세액 일자 일시 기간 번호 전화 팩스 휴대폰 연락처 제목 수신 발신 참조 경유 담당 담당자
생년월일 주민등록번호 등록번호 사업자등록번호 등록기준지 재직기간 근무기간 경력기간 교육기간 과정명 입사일 퇴사일 입사일자 퇴사일자 발급일 발급일자 발행일 발행일자 작성일 작성일자 공급가액 부가세 부가가치세 사업장 사업체명 사업주 근로자 회사명 법인명 소재지 면적 구조 공급자 공급받는자
임대인 임차인 매도인 매수인 중개인 보증금 차임 계약금 중도금 잔금 월세 병명 환자 의사 학교 학과 학년 학번 전공 과정 총장 원장 학교장 귀하 귀중 영수증 청구서 견적서 계약서 진단서 처방전 소견서 증명서 위임장 확인서 통지서 신청서 재직증명서 경력증명서 졸업증명서 성적증명서 졸업장 상장 수료증 임명장 위촉장 표창장 감사장 주민등록증 급여명세서 거래명세서 거래명세표 세금계산서 이력서 각서 차용증`.split(/\s+/),
);
const SYLLABLE = /^[가-힣]$/;

/** "재 직 증 명 서", "대 표 자 : 한지우", "김 서 연 대리": three syllables and more with a blank between them are one word. */
export function closeUp(text: string): string {
  // 「상 장」, 「처 방전」, 「성 명 : 오하늘」: such a title alone or in front of a colon, however its syllables were read.
  const title = /^\s*[가-힣]{1,3}(?: {1,4}[가-힣]{1,3}){1,5}\s*(?=$|[:：])/.exec(text)?.[0];
  const bare = title?.replace(/\s+/g, "");
  if (title && bare && WIDE.has(bare)) return bare + (title.length < text.length ? ` ${text.slice(title.length)}` : "");
  if (!/[가-힣] {1,3}[가-힣] {1,3}[가-힣](?![가-힣])/.test(text)) return text;
  return text.replace(/(?<![가-힣])[가-힣](?: {1,3}[가-힣]){2,}(?![가-힣])/g, (m) => m.replace(/ /g, ""));
}

/**
 * Which of the pieces of a row, from left to right, belong together: "성", "명" and "재 직 기", "간". The longest word counts.
 * `pieces`: their texts; the answer holds the first and the last of each group.
 */
export function wideWords(pieces: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  // ("명 :" is the last piece of its title.)
  const bare = pieces.map((p) => p.trim().replace(/\s+/g, "").replace(/[:：]$/, ""));
  /** Only pieces that are single syllables, or such with blanks between them. */
  const loose = pieces.map((p, i) => SYLLABLE.test(bare[i]!) || /^[가-힣](?:\s+[가-힣])+\s*[:：]?$/.test(p.trim()));
  for (let i = 0; i < pieces.length; i++) {
    let end = -1;
    let word = "";
    for (let j = i; j < pieces.length && loose[j]; j++) {
      word += bare[j]!;
      if (word.length > 8) break;
      if (j > i && WIDE.has(word)) end = j;
      if (/[:：]\s*$/.test(pieces[j]!)) break;
    }
    if (end < 0) continue;
    out.push([i, end]);
    i = end;
  }
  return out;
}

/** The family names of nearly everybody in Korea. */
const FAMILY = /^(?:남궁|황보|제갈|사공|선우|서문|독고|[봉빈편갈김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어])[가-힣]{1,3}$/;
/** Words of the same length that begin like a name: 「이하」, 「주소」, 「전화」, 「서명」, 「대표」. */
const NOT_A_NAME =
  /^(?:명의|명단|이하|이상|이메일|이름|이체|이용|이월|주소|주식|주문|주민|주의|주차|전화|전자|전세|전월|전액|전용|서명|서울|서류|서비스|성명|성별|신청|신분|신용|신고|고객|고지|금액|금일|금융|기간|기타|기준|기본|기관|장소|정산|정보|정상|조회|조건|조항|현금|현재|현황|지급|지역|지점|지번|지원|임대|임차|임금|임직원|임시|인수|인감|인적|인천|강남|강원|경기|경남|경북|한국|한도|한정|문의|문서|안내|안전|유효|유의|유형|우편|우리|구분|구매|구입|국적|국민|국세|원금|원본|방법|방문|공급|공제|공인|공사|변경|변동|변호사|소재|소속|소득|소계|도로|도착|석유|선택|선불|마감|마포|위반|위치|위탁|위임|명칭|명세|반품|반환|라인|제목|제출|제품|제조|제한|연락|연체|연말|연월|여권|여부|추가|추천|남자|배송|백만|백화점|심사|노인|노동|하단|하자|차량|차감|차종|민원|진단|진료|진행|채권|채무|천원|양식|양도|양수|손해|손님|허가|홍보|황색|권리|권한|송금|송장|송달|함유|염색|엄수|설명|설치|설정|길이|표시|표준|표지|옥상|육류|모델|모집|탁송|어린이|부산|대표|담당|대리|부장|과장|차장|사원|팀장|직위|회사|상호|예시로|견본로)(?:.{0,2})$/;

/** Given names that many people have: with one of them 「이상민」, 「이하은」, 「한도윤」, 「정상훈」 are people, though they begin like 「이상」, 「이하」, 「한도」, 「정상」. */
const GIVEN = new Set(
  ("상민 상훈 상현 상우 상준 상호 상철 상진 상원 상윤 상혁 상범 상욱 상규 상수 상희 상미 상은 상아 상엽 상협 상균 상기 상연 상돈 상길 상도 상률 상화 상숙 상순 상경 상구 상국 상민 상봉 하은 하윤 하준 하린 하율 하영 하진 하늘 하나 하연 하빈 하경 하림 하정 하선 하람 하온 하랑 하얀 " +
  "용준 용호 용수 용재 용석 용진 용민 용우 용현 용훈 용덕 용식 용철 용태 용환 용주 용화 용희 용규 용성 용건 용찬 용숙 용순 용선 도윤 도현 도영 도훈 도경 도희 도연 도준 도진 도원 도형 도균 도환 도아 도은 도하 도건 도겸 도엽 도혁 도빈 도경 도한 정민 정훈 정희 정우 정현 정은 정아 정숙 정호 정연 정수 정미 정환 정원 정윤 정화 정빈 정석 정식 정욱 정혁 정인 정순 정란 정임 정옥 " +
  "서연 서윤 서현 서진 서준 서영 서희 서아 서우 서율 서은 서정 서하 서빈 서후 서원 서경 서형 효진 효주 효정 효은 효선 효원 효민 효린 효경 효숙 효준 효상 효성 효재 효신 효연 형준 형진 형석 형우 형민 형욱 형철 형주 형규 형식 형태 지훈 지은 지현 지영 지혜 지연 지우 지원 지호 지후 지민 지윤 지유 지아 지안 지수 지환 지성 지숙 지희 지선 지나 지애 지섭 지혁 지태 지완 지율 " +
  "소연 소영 소희 소윤 소율 소현 소민 소정 소은 소라 소미 소진 소원 소이 소담 소은 소리 세영 세진 세희 세연 세은 세현 세훈 세준 세윤 세아 세린 세라 세인 세민 세원 세화 세빈 민경 민서 민준 민재 민지 민규 민성 민수 민정 민호 민우 민아 민석 민혁 민주 민희 민영 민찬 민기 민철 민선 민숙 민자 민규 명수 명호 명철 명진 명훈 명자 명순 명선 명옥 명희 명숙 명재 명준 명주 명환 명국 " +
  "보라 보람 보영 보경 보미 보현 보연 보성 보민 보윤 보나 보름 재민 재현 재호 재훈 재영 재원 재윤 재성 재우 재준 재석 재희 재욱 재혁 재형 재철 재규 재환 재경 재은 재용 재선 재숙 원석 원준 원호 원영 원희 원식 원철 원빈 원진 원규 원재 원태 원우 원정 원경 원혁 남준 남희 남수 남길 남규 남식 남호 남숙 남순 남주 남훈 남일 시우 시윤 시현 시은 시아 시후 시영 시원 시온 시연 시혁 시환 시호 시진 " +
  "대현 대호 대훈 대영 대진 대성 대한 대환 대준 대희 대우 대식 대철 대규 대원 대은 대건 대석 준영 준호 준서 준혁 준우 준희 준수 준석 준형 준성 준규 준기 준모 준상 준원 준하 준환 준태 준식 준표 건우 건호 건희 건영 건욱 건형 수빈 수진 수현 수연 수민 수정 수아 수영 수지 수경 수호 수미 수희 수철 수찬 수안 수인 수혁 수린 수정 수란 수향 수옥 수자 동현 동훈 동욱 동민 동혁 동우 동진 동건 동규 동석 동하 동윤 동희 동주 동준 동호 동환 동수 동원 동식 동철 " +
  "경민 경희 경숙 경수 경호 경훈 경아 경은 경미 경진 경석 경환 경태 경자 경애 경란 경옥 경화 경철 경원 경우 경빈 문수 문희 문정 문영 문호 문석 문식 문기 문숙 문자 국진 국현 국희 국환 화영 화정 화자 화연 화순 화숙 화진 의진 의정 의현 의준 의선 의성").split(" "),
);
/** (「양수인」 is who takes something over.) */
const withGiven = (t: string): boolean => t.length === 3 && GIVEN.has(t.slice(1)) && !/^양수인$/.test(t);

/** 「김서연」, 「남궁민수」: a person's name, as far as its letters tell. */
export function isKoreanName(text: string): boolean {
  const t = text.trim();
  return FAMILY.test(t) && (withGiven(t) || !NOT_A_NAME.test(t)) && !/(?:시|도|구|군|읍|면|동|로|길|점|사|원|청|국|부|과|팀|실|관|서|회|행|처|증|표|금|료|액|일|월|년|호|층|번)$/.test(t.length > 3 ? t : "");
}

/** Where a paper says that a name follows (「성명 : 봉가람」), any word of that length is one, unless it is a word of the form. */
export const mayBeKoreanName = (text: string): boolean => /^[가-힣]{2,4}$/.test(text.trim()) && (withGiven(text.trim()) || !NOT_A_NAME.test(text.trim()));

/** 「한지우 (인)」, 「김서연 고객님」, 「견본출판 귀하」, 「박하준(서명 또는 인)」 → the name alone. */
export function withoutKoreanTail(text: string): string {
  let t = text.replace(/\s+/g, " ").trim();
  for (let was = ""; was !== t; ) {
    was = t;
    t = t.replace(/\s*[(（]\s*[)）]?\s*$/, "").replace(/\s*[(（]\s*(?:인|印|서명|날인|직인|서명\s?(?:또는|및)\s?(?:날?인)|서명\/인|생략)\s*[)）]?\s*$/, "").replace(/\s*(?:고객님|손님|귀하|귀중|귀사|貴下|貴中|앞)\s*[.,]?$/, "").replace(/(?<=[가-힣]{2})\s*님$/, "").replace(/[\s,.:：]+$/, "");
  }
  // 「김서연(金瑞姸)」: the name once more in Chinese characters.
  return t.replace(/^([가-힣]{2,4})\s*[(（][\u4e00-\u9fff]{2,4}[)）]$/, "$1");
}
