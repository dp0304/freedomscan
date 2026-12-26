"""What stands on the pages. The network sees shapes, not meaning: most text is random characters in the right mix,
between the phrases that really stand on exam papers, forms, receipts and contracts."""

from __future__ import annotations

import random


def _plane(codec: str, rows: range, cols: range) -> str:
    out = []
    for a in rows:
        for b in cols:
            try:
                out.append(bytes((a, b)).decode(codec))
            except UnicodeDecodeError:
                pass
    return "".join(c for c in out if len(c) == 1)


# the first levels of the national standards: the characters in daily use
HANS = _plane("gb2312", range(0xB0, 0xD8), range(0xA1, 0xFF))
HANT = _plane("big5", range(0xA4, 0xC7), [*range(0x40, 0x7F), *range(0xA1, 0xFF)])
KANJI = _plane("euc_jp", range(0xB0, 0xD0), range(0xA1, 0xFF))
HANGUL = _plane("euc_kr", range(0xB0, 0xC9), range(0xA1, 0xFF))
HIRA = "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだでどばびぶべぼぱぴぷぺぽっゃゅょ"
KATA = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンガギグゲゴザジズゼゾダデドバビブベボパピプペポッャュョー"
BOPO = "ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦㄧㄨㄩ"
CYR = "абвгдежзийклмнопрстуфхцчшщъыьэюя"
GREEK = "αβγδεζηθικλμνξοπρστυφχψω"
THAI = "กขคฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ"
DEVA = "अआइईउऊएऐओऔकखगघचछजझटठडढणतथदधनपफबभमयरलवशषसह"
ARAB = "ابتثجحخدذرزسشصضطظعغفقكلمنهوي"
HEBR = "אבגדהוזחטיכלמנסעפצקרשת"

# frequent simplified characters: half of all running text
_FREQ = "的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间斯知世什两次使身者被高已亲其进此话常与活正感见明问力理尔点文几定本公特做外孩相西果走将月十实向声车全信重三机工物气每并别真打太新比才便夫再书部水像眼等体却加电主界门利海受听表德少克代员许稜先口由死安写性马光白或住难望教命花结乐色更拉东神记处让母父应直字场平报友关放至张认接告入笑内英军候民岁往何度山觉路带万男边风解叫任金快原吃妈变通师立象数四失满战远格士音轻目条呢"

EN = """the of and to in is that it was for on are as with his they at be this have from or one had by word but not what all were we
when your can said there use an each which she do how their if will up other about out many then them these so some her would make
like him into time has look two more write go see number no way could people my than first water been call who oil its now find long
down day did get come made may part school teacher student question answer paper reading following sentence correct choose circle
because between important language history science triangle equation temperature government different example children mountain river
animal weather yesterday tomorrow morning evening beautiful difficult interesting library computer telephone breakfast vegetable
contract invoice amount total payment customer address signature delivery company service quality agreement party shall pursuant
liability warranty confidential termination notice effective date please complete form section name date number street city country
""".split()
LATIN = """été élève français où déjà garçon être théâtre naïve hôtel leçon après même über schön Straße größer Mädchen fünf Übung natürlich
niño mañana corazón más también años señor está lápiz perché città però università caffè più così não coração irmão ação você português
lição três świat dziękuję źródło żółty książka číslo příklad škola čeština řeka cầu tiếng việt được người""".split()

PRINT_PHRASES_HANS = """一、选择题（每小题3分，共30分）|二、填空题（每小题4分，共20分）|三、解答题（本大题共6小题）|四、判断题|五、计算题|六、看图写话|七、作文（40分）|阅读下面的短文，完成练习。
姓名：|班级：|学号：|考号：|得分：|评卷人|学校|座位号|注意事项：|1．答卷前，考生务必将自己的姓名、准考证号填写在答题卡上。|2．本试卷满分150分，考试时间120分钟。|下列说法正确的是|下列各组词语中没有错别字的一项是|请把正确答案的序号填在括号里
求证：|证明：|解：|已知：|如图，在△ABC中，∠C＝90°|按要求写句子。|照样子写词语。|根据拼音写汉字。|小明买了|元，找回|一共有多少|答：|单位：厘米|密封线内不要答题|第 1 页（共 4 页）|2024—2025学年度第一学期期末考试|七年级数学试卷|小学三年级语文期中测试卷
甲方（出租方）：|乙方（承租方）：|身份证号码：|联系电话：|签订日期：|本合同一式两份，双方各执一份。|金额（大写）：|合计|数量|单价|规格型号|备注|经办人|审核|收款人|开票日期|发票号码|购买方|销售方|税率|价税合计
欢迎光临|谢谢惠顾|交易时间|流水号|应收|实收|找零|会员卡号|请保留小票|如有问题请联系客服""".replace("\n", "|").split("|")
PRINT_PHRASES_HANT = """一、選擇題（每題3分，共30分）|二、填充題（每格2分，共20分）|三、計算題|四、應用題|五、閱讀測驗|六、造句|七、作文|姓名：|班級：|座號：|得分：|家長簽章|評語|學校|注意事項：|下列敘述何者正確？|下列何者錯誤？|請將正確答案的代號填入括號中|答：|單位：公分
國民小學一百一十三學年度第一學期第二次定期評量|國小六年級數學科試題卷|國中八年級自然科段考|第 1 頁，共 4 頁|作答時請勿超出框線|甲方：|乙方：|身分證字號：|聯絡電話：|中華民國　　年　　月　　日|立契約書人|本契約一式兩份|金額（大寫）|合計|數量|單價|備註|統一編號|買受人|品名|營業稅|總計|收執聯|載具號碼|隨機碼|謝謝光臨""".replace("\n", "|").split("|")
PRINT_PHRASES_EN = """Name:|Date:|Class:|Score:|Part I. Listening|Part II. Reading Comprehension|Section A|Choose the best answer.|Fill in the blanks.|Circle the correct word.|True or False|Read the passage and answer the questions.|Write an essay of about 120 words.|Show your work.|Answer:|Total marks|Page 1 of 4|MIDTERM EXAMINATION|Unit 5 Test|Directions:|Signature|Applicant|Phone|Address|Item|Qty|Price|Subtotal|Tax|TOTAL|THANK YOU|Invoice No.|Bill To|Due Date|Terms and Conditions|For office use only|Please print clearly""".split("|")
PRINT_PHRASES_JA = """次の問いに答えなさい。|（１）次の計算をしなさい。|氏名|組|番|得点|年　　月　　日|正しいものを一つ選び、記号で答えなさい。|漢字の読みを書きなさい。|解答らん|小学校三年生|領収書|合計|申込書|住所|電話番号|印|備考""".split("|")
PRINT_PHRASES_KO = """다음 물음에 답하시오.|이름|학년|반|번호|점수|옳은 것을 고르시오.|서술형|합계|영수증|주소|전화번호|확인|년 월 일""".split("|")

HAND_HANS = "答案|正确|错误|对|错|三角形|因为|所以|解：|答：|设|得|由题意得|高兴|美丽|认真|祖国|春天|小明|王芳|李强|张伟|一共|平方米|厘米|千克|同意|已阅|加油|很好|订正|√|×|2024年6月18日|北京市|上海|我们|老师|谢谢|明天|学习|努力|中国|历史".split("|")
HAND_HANT = "答案|正確|錯誤|對|錯|因為|所以|解：|答：|設|得|三角形|高興|美麗|認真|春天|小明|王大明|陳小華|林志明|公分|平方公尺|公斤|同意|已閱|加油|很好|訂正|台北市|我們|老師|謝謝|明天|學習|努力|歷史|家長".split("|")

# printed mathematics: characters Noto Sans / STIX have
MATH = """x² − 3x + 2 = 0|∠ABC = 90°|△ABC ≌ △DEF|a² + b² = c²|y = 2x + 1|√2 + √3|sin 30° = ½|3 × 4 = 12|56 ÷ 7 = 8|AB ∥ CD|AB ⊥ CD|f(x) = x³ − 2x|½ × 6 × 8|π r²|≥ 0|≤ 5|a ≠ b|∵ ∠1 = ∠2|∴ AB = CD|S = ab|v = s / t|H₂O|CO₂|2H₂ + O₂ = 2H₂O|100 °C|25 % + 75 %|lim x→∞|∑ aₙ|∫ x dx|{1, 2, 3}|A ∩ B|A ∪ B|x ∈ R|(−1, 3)|log₂ 8 = 3|1/2 + 1/3|3.14|m/s²|kg·m|∞|± 5|∠1 + ∠2 = 180°|0.25 × 4|7 + 8 =|15 − 9 =|24 ÷ 6 =|□ + 5 = 12|○ > 3|( ) × 8 = 56""".split("|")
HAND_MATH = """x=3|y=2x+1|3x+5=20|x²-4=0|=12|=8|56÷7=8|3×4=12|24+18=42|100-36=64|a=2,b=5|(1,2)|90°|∠A=30°|AB=CD|√2|S=ab|=2×3.14×5|v=60|1/2|3/4|x1=2|x2=-1|∴x=5|∵AB=AC|△ABC|15cm|20kg|2.5|0.75|12|36|48|7|9|5|A|B|C|D|ABCD|T|F|60%|=(a+b)(a-b)|x>3|a≤5|±2""".split("|")

# steps of a solution; {AB} … become names of points, {n} numbers
STEPS_HANS = """证明：延长{AB}到{C}，使{CD}={DE}，连接{AE}、{BE}。|∵{AB}={CD}，∠{ABC}=90°|∴四边形{ABCD}是矩形|∴△{ABC}≌△{DEF}（SAS）|在Rt△{ABC}中，{AB}={n}|解：①+②得 {n}x={n}|把x={n}代入②，得{n}-y={n}|∴原方程组的解为x={n}，y={n}|即{AB}=½{CD}|又∵∠{ABC}=∠{DEF}|设{AB}=x，则{CD}={n}-x|由勾股定理得{AB}={n}|∴{AB}∥{CD}|∵{AB}⊥{CD}|（{n}）y=(x-{n})²-{n}，顶点({n},-{n})|（{n}）-{n}<x<{n}|当x={n}时，y={n}|答：一共有{n}只小鸟。|答：还剩{n}元。|答：每人分{n}个。|{n}×{n}={n}（元）|{n}+{n}={n}（只）|答：长方形的面积是{n}平方厘米。""".split("|")
STEPS_HANT = """證明：延長{AB}到{C}，使{CD}={DE}，連接{AE}、{BE}。|∵{AB}={CD}，∠{ABC}=90°|∴四邊形{ABCD}是矩形|∴△{ABC}≌△{DEF}（SAS）|在直角△{ABC}中，{AB}={n}|解：①+②得 {n}x={n}|把x={n}代入②，得{n}-y={n}|∴方程組的解為x={n}，y={n}|即{AB}=½{CD}|又∵∠{ABC}=∠{DEF}|設{AB}=x，則{CD}={n}-x|由畢氏定理得{AB}={n}|∴{AB}∥{CD}|∵{AB}⊥{CD}|({n})y=(x-{n})²-{n}，頂點({n},-{n})|({n})-{n}<x<{n}|當x={n}時，y={n}|答：一共有{n}隻小鳥。|答：還剩{n}元。|答：每人分{n}個。|{n}×{n}={n}（元）|{n}+{n}={n}（隻）|答：長方形的面積是{n}平方公分。""".split("|")
STEPS_EN = """So x = {n}|y = {n}x + {n}|Area = {n} x {n} = {n} cm|{AB} = {CD}, so {ABC} = 90|Let x = {n}, then y = {n}|x + {n} = {n}|({n}x - {n})(x + {n}) = 0|{n} + {n} = {n}|{n}/{n} = {n}/{n}|She has {n} apples left.|There are {n} birds in the tree.|because {n} is even|2({n} + {n}) = {n}|{n}% of {n} is {n}""".split("|")

SIGNS = "，。、；：？！（）“”《》…—·"


def number(r: random.Random) -> str:
    return str(r.choice([r.randint(0, 9), r.randint(1, 20), r.randint(10, 99), r.randint(10, 999)]))


def step(r: random.Random, lang: str) -> str:
    """One line of a solution."""
    names = r.sample("ABCDEFGHKMNOPQ", 8)
    s = r.choice({"hans": STEPS_HANS, "hant": STEPS_HANT}.get(lang, STEPS_EN))
    out, i = "", 0
    while i < len(s):
        if s[i] == "{":
            j = s.index("}", i)
            k = s[i + 1 : j]
            out += number(r) if k == "n" else "".join(names["ABCDEFGH".index(c)] for c in k)
            i = j + 1
        else:
            out += s[i]
            i += 1
    return out


def scratch(r: random.Random) -> str:
    """A small sum somebody does at the edge of the page."""
    a, b, c = number(r), number(r), number(r)
    return r.choice([f"{a}+{b}={c}", f"{a}-{b}={c}", f"{a}×{b}={c}", f"{a}÷{b}={c}", f"{a}x{b}={c}", f"Δ={a}+{b}={c}", f"{a}-{b}", f"={a}", f"x={a}", f"{a}/{b}", f"{a}·{b}={c}", f"b²-4ac={a}", f"{a},{b},{c}"])


def han(r: random.Random, n: int, trad: bool = False) -> str:
    if trad:
        return "".join(r.choice(HANT[:1800] if r.random() < 0.7 else HANT) for _ in range(n))
    return "".join(r.choice(_FREQ if r.random() < 0.5 else HANS) for _ in range(n))


def running(r: random.Random, lang: str, n: int) -> str:
    """About n characters of running text."""
    out = ""
    if lang in ("hans", "hant"):
        while len(out) < n:
            out += han(r, r.randint(3, 14), lang == "hant") + r.choice("，，，，。。、；：？！")
            if r.random() < 0.12:
                out += r.choice(["“", "「", "《", "（"]) + han(r, r.randint(2, 5), lang == "hant") + r.choice(["”", "」", "》", "）"])
            if r.random() < 0.12:
                out += str(r.randint(1, 2025)) + r.choice(["", "年", "％", "元", "米", "个"])
            if r.random() < 0.05:
                out += " " + r.choice(EN) + " "
        return out
    if lang == "ja":
        while len(out) < n:
            for _ in range(r.randint(2, 6)):
                out += "".join(r.choice(KANJI[:1500]) for _ in range(r.randint(1, 3)))
                out += "".join(r.choice(HIRA) for _ in range(r.randint(1, 4)))
            if r.random() < 0.3:
                out += "".join(r.choice(KATA) for _ in range(r.randint(3, 6)))
            out += r.choice("、。。")
        return out
    if lang == "ko":
        while len(out) < n:
            out += "".join(r.choice(HANGUL) for _ in range(r.randint(1, 5))) + r.choice(["  ", " ", " ", ". ", ", "])
        return out
    if lang in ("cyr", "greek", "thai", "deva", "arab", "hebr"):
        abc = {"cyr": CYR, "greek": GREEK, "thai": THAI, "deva": DEVA, "arab": ARAB, "hebr": HEBR}[lang]
        while len(out) < n:
            out += "".join(r.choice(abc) for _ in range(r.randint(2, 9))) + r.choice([" ", " ", " ", ", ", ". "])
        return out
    words = EN if lang == "en" or r.random() < 0.5 else LATIN + EN[:80]
    start = True
    while len(out) < n:
        w = r.choice(words)
        if start or r.random() < 0.04:
            w = w[0].upper() + w[1:]
        start = False
        out += w
        if r.random() < 0.09:
            out += r.choice([". ", ". ", "? ", "; "])
            start = out[-2] in ".?"
        else:
            out += r.choice([" ", " ", " ", " ", " ", " ", ", "])
        if r.random() < 0.04:
            out += str(r.randint(1, 2025)) + " "
    return out


def phrase(r: random.Random, lang: str) -> str:
    src = {
        "hans": PRINT_PHRASES_HANS, "hant": PRINT_PHRASES_HANT, "ja": PRINT_PHRASES_JA, "ko": PRINT_PHRASES_KO,
    }.get(lang, PRINT_PHRASES_EN)
    return r.choice(src)


def money(r: random.Random) -> str:
    v = r.choice([r.uniform(0, 100), r.uniform(0, 5000), r.uniform(0, 100000)])
    return r.choice(["", "", "¥", "$", "NT$", "€"]) + r.choice([f"{v:.2f}", f"{v:,.2f}", f"{int(v)}"])


def digits(r: random.Random, lo: int = 1, hi: int = 12) -> str:
    n = r.randint(lo, hi)
    s = "".join(r.choice("0123456789") for _ in range(n))
    return s if r.random() < 0.7 else r.choice(["No.", "№", "A", "X", "SN"]) + s


def date(r: random.Random) -> str:
    y, m, d = r.randint(1998, 2027), r.randint(1, 12), r.randint(1, 28)
    return r.choice([f"{y}-{m:02d}-{d:02d}", f"{y}/{m}/{d}", f"{y}年{m}月{d}日", f"{m}/{d}/{y % 100:02d}", f"{y}.{m}.{d}"])


def answer(r: random.Random, lang: str) -> str:
    """What somebody writes on a blank or into a bracket or a cell."""
    k = r.random()
    if k < 0.22:
        return r.choice("ABCD") if r.random() < 0.8 else "".join(r.sample("ABCD", r.randint(2, 3)))
    if k < 0.42:
        return r.choice(HAND_MATH)
    if k < 0.5:
        return r.choice([str(r.randint(0, 9)), str(r.randint(10, 999)), scratch(r), money(r), date(r)])
    if k < 0.54:
        return r.choice("√×✓○")
    if lang in ("hans", "hant"):
        if r.random() < 0.45:
            return r.choice(HAND_HANT if lang == "hant" else HAND_HANS)
        return han(r, r.choice([1, 2, 2, 2, 3, 4, 4, 5, 7]), lang == "hant")
    if lang == "ja":
        return "".join(r.choice(KANJI[:1500] if r.random() < 0.45 else HIRA) for _ in range(r.randint(1, 6)))
    if lang == "ko":
        return "".join(r.choice(HANGUL) for _ in range(r.randint(1, 5)))
    return " ".join(r.choice(EN if r.random() < 0.85 else LATIN) for _ in range(r.randint(1, 3)))


def sentence(r: random.Random, lang: str) -> str:
    """A line somebody writes: a step of a calculation or running text."""
    if r.random() < (0.35 if lang in ("hans", "hant") else 0.2):
        return step(r, lang)
    if r.random() < 0.3:
        return r.choice(["", "解：", "∴", "∵", "=", "答：", "So "]) + "  ".join(r.choice(HAND_MATH) for _ in range(r.randint(1, 3)))
    return running(r, lang, r.randint(6, 26 if lang in ("hans", "hant", "ja") else 48))
