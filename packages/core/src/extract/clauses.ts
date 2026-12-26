/**
 * Contracts and leases in Cyrillic, Greek, Arabic, Devanagari and Thai. They are prose, not boxes with titles, so they are
 * read clause by clause: "3. Орендна плата становить 14 000 гривень на місяць." says what the amount is by the words next
 * to it, before or behind ("₹17,000 सुरक्षा जमा राशि"). `agreement.ts` asks here first and fills up with what it finds itself.
 */
import { beside, best, cleanName, dateParser, datesIn, firstDate, headingOver, isPlausibleAmount, labeled, labelRe, moneyIn, moneyParser, settleDate, textParser, type Ctx, type Found, type Span } from "./shared.ts";
import { isPersonName } from "./names.ts";
import { addDays, addMonths } from "../util/dates.ts";
import { fold1to1, hasLetters, squash } from "../util/text.ts";
import { linesBelow, type DocLine } from "../util/ocr.ts";
import { bareRe, bareText, placeIn, type BareText } from "../scripts/letters.ts";
import { beginsWith, Book, either, words as wordsIn, type Place, type Words } from "../scripts/find.ts";
import * as W from "../scripts/words.ts";

export type Unit = "day" | "week" | "month" | "year";

/** These words are looked for in contracts only. */
const BOOK = new Book<Words>();
const words = (list: string): Words => wordsIn(list, BOOK);

const RESIDES = words(`
  живеещ* | с постоянен адрес | със седалище | са пребивалиштем | настањен* | са седиштем | со живеалиште | со седиште | пражыва* | тұратын | राहणार | बस्ने
  зарегистрирован* | проживающ* | проживает | прописан* | место жительства | зареєстрован* | мешка* | проживає | проживаюч* | κατοίκου | κάτοικος | κάτοικο | κατοικεί | που κατοικεί | εδρεύ* | με έδρα | που εδρεύει
  يقيم | تقيم | المقيم | المقيمة | الساكن | الساكنة | مقرها | مقره | مركزها | ساکن | مقیم | निवासी | निवास | อยู่บ้านเลขที่ | ซึ่งอยู่ | ทำที่ | ภูมิลำเนา`);
/** "… именуемое в дальнейшем «Заказчик»": the name stands in front of these words, its part in the contract behind them. */
const HEREINAFTER = words(`
  που στο εξής θα καλείται | στο εξής θα καλείται | η οποία στο εξής θα καλείται | ο οποίος στο εξής θα καλείται | εφεξής θα καλείται | θα καλείται στο εξής | θα καλείται | θα αποκαλείται | στο εξής θα αποκαλείται | που στο εξής θα αποκαλείται | που στο εξής θα ονομάζεται | θα ονομάζεται
  наричан* по-долу | по-долу | даље у тексту | во понатамошниот текст | понатаму | у далейшым | далей | бұдан әрі | мындан ары | цаашид | यापुढे | यानंतर | यस पछि
  именуем* | далее именуем* | в дальнейшем именуем* | в дальнейшем | далее по тексту | далее | надалі | надалі за текстом | далі за текстом | далі | іменован* | що іменується | в подальшому | наричан* | у даљем тексту
  στο εξής | που στο εξής | εφεξής | καλούμεν* | αποκαλούμεν* | που θα καλείται | που αποκαλείται | ويشار إليه | ويشار إليها | يشار إليه | يشار إليها | ويسمى | وتسمى | المسمى | المسماة | فيما بعد | ويعرف | که از این پس | که در این قرارداد | از این پس | که منبعد
  जिसे आगे | जिन्हें आगे | जिन्हें इसके बाद | जिसे इसके बाद | इसके बाद | आगे चलकर | ซึ่งต่อไปในสัญญานี้ | ซึ่งต่อไปนี้ | ซึ่งต่อไป | ต่อไปในสัญญานี้ | ต่อไปนี้เรียกว่า | ต่อไปนี้จะเรียกว่า | เรียกว่า | จะเรียกว่า`);
const NOTICE = words(`
  отказни рок | отказним роком | отказног рока | обавест* | обавештењ* | отказен рок | известув* | папярэдз* | паведам* | ескерт* | хабарла* | эскерт* | мэдэгд* | नोटीस | पूर्वसूचना | जानकारी
  уведом* | предупре* | предупрежд* | извест* | извеща* | повідом* | попередж* | попереди* | предизвести* | προειδοποίηση* | προειδοποιεί | ειδοποίηση* | καταγγείλει | καταγγελία* | προθεσμία* | إخطار | إخطارا | إشعار | إشعارا | إنذار | إبلاغ | يخطر | تنبيه | إعلام
  اطلاع | اخطار | اعلام | सूचना | नोटिस | แจ้ง* | บอกกล่าว* | ล่วงหน้า`);
const RENEWS = words(`
  продължава се автоматично | автоматично се продължава | се продължава автоматично | аутоматски се продужава | продужава се аутоматски | автоматски се продолжува | аўтаматычна працягваецца | автоматты түрде ұзартыл* | आपोआप नूतनीकरण
  продлевается | продлевается автоматически | автоматически продлевается | считается продленным | пролонгируется | автоматически пролонгируется | продовжується | вважається продовженим | вважається пролонгованим | пролонгується | автоматично продовжується | подновява се
  ανανεώνεται αυτόματα | ανανεώνεται | παρατείνεται αυτόματα | παρατείνεται | يتجدد تلقائيا | يجدد تلقائيا | تتجدد تلقائيا | يتجدد العقد | يجدد العقد | به صورت خودکار تمدید | خودبخود تمدید | تمدید می شود | स्वतः नवीनीकृत | स्वतः नवीकृत | अपने आप बढ़
  ต่ออายุโดยอัตโนมัติ | ต่อสัญญาโดยอัตโนมัติ | ต่ออายุสัญญาออกไปโดยอัตโนมัติ`);
const ENDS_FOR_GOOD = words(`
  не продлевается | не подлежит продлению | не пролонгируется | не продовжується | не підлягає продовженню | δεν ανανεώνεται | δεν παρατείνεται | لا يتجدد | لا يجدد | غير قابل للتجديد | تمدید نمی شود | قابل تمدید نیست | नवीनीकरण नहीं | ไม่ต่ออายุ`);
const PETS = words(`
  домашн* любим* | животињ* | љубим* | миленик* | миленич* | жывёл* | жануар* | पाळीव | प्राणी
  животн* | питомц* | тварин* | улюбленц* | κατοικίδι* | κατοικιδίων | ζώων | ζώα | حيوانات | الحيوانات | حیوانات | حیوان | حیوان خانگی | पालतू | जानवर | เลี้ยงสัตว์ | สัตว์เลี้ยง`);
/** What is let: only a clause that names it holds the address looked for, and not that of somebody. */
const HOME = words(`
  жилищ* | апартман* | имот* | стан на адреси | стан у | стан број | стан бр. | стан који | станот | кућ* | гарсоњер* | пословн* простор* | кватэр* | памяшканн* | пәтер* | тұрғын | батир* | орон сууц* | घर | सदनिका | खोली | गाळा | कोठा | फ्लॅट | फ्ल्याट
  квартир* | помещени* | жил* | нежил* | комнат* | дом | дома | офис* | гараж* | приміщен* | будинок | будинку | кімнат* | житл* | апартамент* | διαμέρισμα | διαμερίσματος | κατοικία | κατοικίας | ακίνητο | ακινήτου | κατάστημα | μίσθιο | γραφείο
  الشقة | شقة | الوحدة | العقار | المحل | الدار | المنزل | الفيلا | العين | المكتب | آپارتمان | واحد | ملک | منزل | مغازه | خانه | مکان | मकान | फ्लैट | कमरा | कमरे | दुकान | संपत्ति | परिसर | भवन | บ้าน | ห้อง | อาคาร | ที่ดิน | ห้องชุด | คอนโด | ทาวน์เฮ้าส์ | สถานที่เช่า | ทรัพย์สินที่เช่า`);
const LOCATED = words(`
  мекенжайда орналасқан | мекенжайда | мекен-жайы бойынша | мекенжай бойынша | дарегинде жайгашкан | хаягт байрлах | манзилда жойлашган
  находящ се в | находяща се в | находящо се в | находящ се на | находящ се | на адреси | који се налази на адреси | који се налази у | који се налази | кој се наоѓа на | кој се наоѓа во | што се наоѓа на | па адрасе | мекенжайы бойынша | мекенжайында орналасқан | дареги боюнча | येथील | घराचा पत्ता | मिळकतीचा पत्ता | ठेगानामा रहेको
  по адресу | по следующему адресу | за адресою | за наступною адресою | на адрес | που βρίσκεται στην | που βρίσκεται στον | που βρίσκεται στο | που βρίσκεται επί της | που βρίσκεται | που κείται στην | κείμενο στην | ευρισκόμενο στην | επί της οδού | الكائنة في | الكائن في | الكائنة ب | الكائن ب | الكائنة | الكائن | الواقعة في | الواقع في | الواقعة ب | الواقع ب | الموجودة في | الموجود في
  به نشانی | به آدرس | واقع در | किराए का मकान | किराये का मकान | मकान का पता | संपत्ति का पता | परिसर का पता | ตั้งอยู่ที่ | ตั้งอยู่เลขที่ | ตั้งอยู่ ณ | ตั้งอยู่`);
/** "… Мысал көшесі, 12-үй мекенжайында орналасқан пәтер", "14, गाँधी नगर में स्थित मकान": here the word stands behind the address. */
const LOCATED_BEHIND = words(`
  мекенжайында орналасқан | мекен-жайында орналасқан | мекенжайы бойынша орналасқан | мекен-жайы бойынша орналасқан | дарегинде жайгашкан | дареги боюнча жайгашкан | даректе жайгашкан | хаягт байрлах | хаягт байршилтай | хаягт орших | манзилда жойлашган | манзилида жойлашган
  में स्थित | पर स्थित | स्थित | येथील | येथे असलेल* | मा रहेको | मा अवस्थित | स्थित रहेको`);
/** "बाट आफ्नो घर", "өзіне тиесілі": whose the home is, in front of its address. */
const OWN = words("өзіне тиесілі | өзіне меншік құқығында тиесілі | меншігіндегі | менчигиндеги | өзүнө таандык | өмчлөлийн | өөрийн | अपना | अपनी | अपने | त्यांची | त्यांचे | त्यांचा | आपली | आपले | आफ्नो | जो | जे");
/** The address begins with the word itself: "الشقة رقم 4 بالعقار رقم 7", "บ้านเลขที่ 99/9". */
const NUMBERED_HOME = words(`
  मकान नंबर | मकान नं. | मकान संख्या | फ्लैट नंबर | फ्लैट नं. | फ्लैट संख्या | दुकान नंबर | दुकान नं. | कमरा नंबर | कमरा नं.
  सदनिका क्र. | सदनिका क्रमांक | फ्लॅट क्र. | फ्लॅट नं. | खोली क्र. | गाळा क्र. | घर क्र. | घर क्रमांक
  الشقة رقم | شقة رقم | الوحدة رقم | المحل رقم | الفيلا رقم | المنزل رقم | العقار رقم | บ้านเลขที่ | ห้องเลขที่ | ห้องชุดเลขที่ | อาคารเลขที่ | ห้องพักเลขที่`);
/** Behind the address the clause goes on. */
const BEHIND_ADDRESS = words(`
  ही भाडेकरू | हे भाडेकरू | हा भाडेकरू | ही मिळकत | या मिळकतीचे
  с площ | с обща площ | със застроена площ | состоящ се | површине | укупне површине | са површином | со површина | агульнай плошчай | плошчай | ауданы | аянты | ज्याचे | क्षेत्रफळ
  общей площадью | площадью | для проживания | именуем* | далее | состоящ* | загальною площею | площею | для проживання | надалі | εμβαδού | επιφανείας | για χρήση | που αποτελείται | για κατοικία | بقصد | لغرض | بغرض | لاستخدام* | لاستعمال* | وذلك | والمكونة | والمكون | بمساحة | مساحتها | به متراژ | به مساحت | به منظور | جهت | دارای
  जिसका | जिसमें | के लिए | को किराए | किराये पर | เพื่อ* | มีกำหนด | ในอัตรา | มีพื้นที่ | เนื้อที่ | ให้แก่ | โดย`);
/** In a sentence the titles of `words.ts` stand in any case: "в качестве залога", "орендну плату". */
const RENT = either(W.RENT, words(`
  наемн* цен* | месечн* наемн* цен* | месеч* наем* | закупнин* | месечн* закупнин* | кириј* | месечн* кириј* | арэндн* плат* | жалдау ақы* | жалға алу ақы* | ижара акы* | түрээсийн төлбөр | भाडे | मासिक भाडे | घरभाडे | बहाल रकम | मासिक बहाल
  арендн* плат* | плат* за наем | плат* за наём | плат* за пользование | наемн* плат* | ежемесячн* плат* | орендн* плат* | плат* за найм | плат* за користування | мисячн* плат* | місячн* плат* | μισθώματος | μισθωμάτων | μίσθωμα | ενοικίου | ενοίκιο
  الأجرة الشهرية | الأجرة | بأجرة | إيجار شهري | بإيجار شهري | قيمة إيجارية | اجاره بها | مال الاجاره | मासिक किराया | किराये की राशि | मासिक किराये | ค่าเช่า`));
const DEPOSIT = either(W.DEPOSIT, words(`
  гаранц* | капар* | кауциј* | заклад* | кепілақы* | кепілпұл* | күрөө | барьцаа | अनामत | डिपॉझिट | धरौटी
  залог* | депозит* | обеспечительн* платеж* | обеспечительн* взнос* | гарантийн* взнос* | гарантійн* платеж* | гарантійн* внес* | застав* | завдат* | εγγύηση* | εγγυήσεως | تأمين | كتأمين | ضمان | قرض الحسنه | رهن | ودیعه | जमानत | सिक्योरिटी | เงินประกัน | เงินมัดจำ`));
const AMOUNT = either(W.CONTRACT_AMOUNT, words(`
  възнаграждени* | стойност* | цен* на договора | накнад* | уговорен* цен* | вредност уговора | надоместок* | кошт* дагавора | шарт құны | қызмет құны | मोबदला
  стоимост* | цен* договора | цен* работ | цен* услуг | вознагражден* | сумм* договора | варт* | вартост* | цін* договору | винагород* | сум* договору | αμοιβή* | τιμήματος | τίμημα | أتعاب | مقابل مالي | أجر | حق الزحمه | पारिश्रमिक | शुल्क | ค่าจ้าง | ค่าบริการ | ค่าตอบแทน`));
const FINE = words(`
  казн* | затезн* камат* | камат* | лихв* | айыппұл* | өсімпұл* | айып* | торгууль | алданги | विलंब शुल्क
  штраф* | пеня | пени | пеню | неустойк* | ποινική ρήτρα | πρόστιμο | غرامة | الشرط الجزائي | جریمه | خسارت | وجه التزام | जुर्माना | दंड | ค่าปรับ | เบี้ยปรับ`);
const CONTRACT = words(`
  договорът | уговора | договорот | дагавор* | шарт | шарты | келісімшарт* | келишим* | гэрээ | шартнома | करारनामा | सम्झौता
  договор* | соглашени* | контракт* | договір | договору | угод* | уговор | σύμβαση | συμφωνητικό | μισθωτήριο | μισθωτηριο | عقد | عقد إيجار | اتفاقية | اتفاق | قرارداد | اجاره نامه | توافق نامه | مبایعه نامه | مبایعه | قولنامه | صلح نامه | تفاهم نامه | مشارکت نامه | अनुबंध | समझौता | करार | इकरारनामा | किरायानामा | สัญญา | หนังสือสัญญา | บันทึกข้อตกลง`);

const UNITS: Record<Unit, Words> = {
  day: words(`дана | дан | дена | дневн* | дзён | дзень | күн | күндік | күнү | өдөр | хоног | кун | दिवसांची | दिवसांच्या | दिवसांचे | दिवसाची | день | дня | дней | дни | суток | днів | дні | днем | ημέρα | ημέρες | ημερών | ημέρας | μέρες | ημέρ* | ημερ* | يوم | يوما | أيام | روز | دن | दिन | दिनों | दिवस | วัน`),
  week: words(`седмиц* | недељ* | тыдзень | тыдн* | апта | жума | долоо хоног | хафта | आठवडा | आठवडे | आठवड्यांची | हप्ता | недел* | тиждень | тижн* | εβδομάδ* | εβδομαδ* | أسبوع | أسابيع | أسبوعا | هفته | सप्ताह | हफ्ते | हफ्ता | สัปดาห์`),
  month: words(`месеца | месеци | ай | айға | айлық | айы | айдың | сар | сарын | ой | महिना | महिने | महिन्यांची | महिन्याची | महिन्याच्या | महिन्यांच्या | महिन्यांचे | महिन्यांसाठी | महिनाको | месяц* | місяц* | місяць | месец* | μήνα | μήνας | μήνες | μηνών | μηνός | شهر | شهرا | أشهر | شهور | ماه | महीने | महीना | महीनों | माह | मास | เดือน`),
  year: words(`години | година | године | гады | гадоў | жыл | жылға | жылдық | жил | жилийн | йил | वर्षे | वर्षांचा | वर्षांसाठी | वर्षांचे | बर्ष | год | года | годов | лет | рік | року | роки | років | годин* | έτος | έτη | ετών | έτους | χρόνια | χρόνο | سنة | سنوات | سنين | عام | أعوام | عاما | سال | वर्ष | वर्षों | साल | ปี`),
};
/** "شهرين", "شهر واحد": Arabic says two of a thing with its ending, and one of it with the bare word. */
const PAIRS: [Unit, Words][] = [["day", words("يومين | يومان")], ["week", words("أسبوعين | أسبوعان")], ["month", words("شهرين | شهران")], ["year", words("سنتين | سنتان | عامين | عامان")]];
const YEARS_IN_ONE: [number, Words][] = [[1, words("едногодиш* | једногодишњ* | бір жылдық | μονοετ* | ετήσια | годичный | річний")], [2, words("διετ* | двухлетний | дворічний")], [3, words("τριετ* | трехлетний | трирічний")], [4, words("τετραετ*")], [5, words("πενταετ* | пятилетний")], [6, words("εξαετ*")], [9, words("εννεαετ*")], [10, words("δεκαετ*")]];
/** "с едномесечно предизвестие", "месячный срок": one word for the length and its number. */
const MONTHS_IN_ONE: [number, Words][] = [[1, words("едномесечн* | једномесечн* | аднамесячн* | месячный срок | месячный")], [2, words("двумесечн* | двомесечн* | двухмесячн* | двомісячн*")], [3, words("тримесечн* | тромесечн* | трехмесячн* | тримісячн*")], [6, words("шестмесечн* | шестомесечн* | шестимесячн* | шестимісячн*")]];
const COUNTS: [number, Words][] = [
  [1, words("една | едно | еден | едан | једна | једног | једну | једне | адзін | адна | аднаго | бір | бир | нэг | एका | один | одного | одна | одну | однієї | ένας | ένα | ενός | μία | μια | μιας | واحد | واحدة | یک | एक | หนึ่ง")],
  [2, words("двама | дзве | двух | двају | екі | эки | хоёр | दोन | दुई | два | две | двух | дві | двох | δύο | δυο | دو | दो | สอง")],
  [3, words("трију | тры | трох | үш | үч | гурван | तीन | три | трех | трьох | τρεις | τρία | τριών | ثلاث | ثلاثة | سه | तीन | สาม")],
  [4, words("четири | чатыры | төрт | дөрвөн | четыре | четырех | чотири | чотирьох | τέσσερις | τέσσερα | τεσσάρων | أربع | أربعة | چهار | चार | สี่")],
  [5, words("пет | пяць | бес | беш | таван | पाच | пять | пяти | п'ять | п'яти | πέντε | خمس | خمسة | پنج | पाँच | पांच | ห้า")],
  [6, words("шест | шэсць | алты | зургаан | सहा | шесть | шести | шість | έξι | ست | ستة | شش | छह | छः | หก")],
  [7, words("семь | семи | сім | επτά | εφτά | سبع | سبعة | هفت | सात | เจ็ด")],
  [10, words("десет | дзесяць | दहा | десять | десяти | δέκα | عشرة | عشر | ده | दस | สิบ")],
  [11, words("единадесет | једанаест | अकरा | एघार | одиннадцать | одиннадцати | одинадцять | έντεκα | أحد عشر | یازده | ग्यारह | สิบเอ็ด")],
  [12, words("дванадесет | дванаест | дванаццаць | он екі | он эки | арван хоёр | बारा | बाह्र | двенадцать | двенадцати | дванадцять | дванадцяти | δώδεκα | اثنا عشر | اثني عشر | اثنى عشر | دوازده | बारह | สิบสอง")],
  [14, words("четырнадцать | четырнадцати | чотирнадцять | أربعة عشر | चौदह")],
  [15, words("петнадесет | петнаест | пятнаццаць | он бес | пятнадцать | пятнадцати | п'ятнадцять | δεκαπέντε | خمسة عشر | پانزده | पंद्रह | สิบห้า")],
  [30, words("тридесет | триесет | трыццаць | отыз | тридцать | тридцати | тридцять | τριάντα | ثلاثين | ثلاثون | سی | तीस | สามสิบ")],
  [60, words("шестдесет | шездесет | алпыс | шестьдесят | шестидесяти | шістдесят | εξήντα | ستين | ستون | شصت | साठ | หกสิบ")],
  [90, words("деветдесет | деведесет | тоқсан | девяносто | дев'яносто | ενενήντα | تسعين | تسعون | نود | नब्बे | เก้าสิบ")],
];

// ---------------------------------------------------------------------------
// Clauses
// ---------------------------------------------------------------------------

interface Clause {
  lines: DocLine[];
  starts: number[];
  text: string;
  /** As long as `text`. */
  folded: string;
  bare: BareText;
}

const NUMBERED = bareRe("^\\s*(?:\\(?\\d{1,2}(?:\\.\\d{1,2})*(?:[.)]|\\s*[-–])\\s*(?=\\D)|[•–-]\\s|(?:статья|стаття|пункт|п\\.|άρθρο|البند|بند|المادة|مادة|ماده|धारा|ข้อ)\\s*[\\p{L}\\p{M}\\d]{1,12}\\s*[:.\\-–)]?\\s*|\\p{L}\\)\\s*)", "u");
/** "Наймодатель: …", "موجر: …": a line that begins with a title of its own. */
const TITLED = /^\s*[^\s:][^:]{1,32}:\s*\S/;

/** The paper as its clauses: a line that begins with a number or a title begins one, and so does whatever stands behind a line that ends early. */
function clausesOf(ctx: Ctx): Clause[] {
  const right = Math.max(...ctx.body.map((l) => l.box?.[2] ?? 0));
  const left = Math.min(...ctx.body.map((l) => l.box?.[0] ?? 1));
  // "«12» декабря 2026 г." stands at the right margin and is no line of a paragraph.
  const isFull = (l: DocLine): boolean => (!l.box ? !/[.:!?।]\s*$/.test(l.text) : l.box[2] - l.box[0] > 0.4 * (right - left) && (ctx.script === "arab" ? l.box[0] < left + 0.12 : l.box[2] > right - 0.12));
  const groups: DocLine[][] = [];
  let last: DocLine | undefined;
  for (const line of ctx.body) {
    const goesOn = last && last.page === line.page && isFull(last) && !NUMBERED.test(bareText(line.folded)?.text ?? line.folded) && !TITLED.test(line.text) && (!last.box || !line.box || (line.box[1] > last.box[1] + 0.002 && line.box[1] - last.box[3] < 1.2 * (last.box[3] - last.box[1])));
    if (goesOn) groups.at(-1)!.push(line);
    else groups.push([line]);
    last = line;
  }
  const out: Clause[] = [];
  for (const lines of groups) {
    const starts: number[] = [];
    let [text, folded] = ["", ""];
    lines.forEach((l, i) => {
      // Thai breaks its lines within words, and "фізична особа-|підприємець" is parted at its own stroke.
      const glue = !i || ctx.script === "thai" || /\p{L}[-‐]$/u.test(text) ? "" : " ";
      [text, folded] = [text + glue, folded + glue];
      starts.push(text.length);
      text += l.text;
      folded += l.folded;
    });
    const bare = bareText(folded);
    if (bare) out.push({ lines, starts, text, folded, bare });
  }
  return out;
}

function spansIn(c: Clause, start: number, end: number): Span[] {
  return c.lines.flatMap((line, i): Span[] => {
    const at = c.starts[i]!;
    const [s, e] = [Math.max(start, at), Math.min(end, at + line.text.length)];
    return s < e ? [{ line, start: s - at, end: e - at }] : [];
  });
}

/** All places of a word in the clause, as offsets of its text. */
const placesOf = (c: Clause, w: Words): Place[] => w.in(c.bare).map((p) => placeIn(c.bare, p.start, p.end));
const gap = (a: Place, b: Place): number => (a.end <= b.start ? b.start - a.end : b.end <= a.start ? a.start - b.end : 0);

// ---------------------------------------------------------------------------
// Lengths of time
// ---------------------------------------------------------------------------

export interface Length extends Place {
  n: number;
  unit: Unit;
  trust: number;
}

/** "30 (тридцать) календарных дней", "τριών μηνών", "سنة واحدة", "एक महीने". */
function lengthsIn(c: Clause): Length[] {
  const out: Length[] = [];
  const counts = COUNTS.flatMap(([n, w]) => placesOf(c, w).map((p) => ({ ...p, n })));
  for (const unit of Object.keys(UNITS) as Unit[]) {
    for (const u of placesOf(c, UNITS[unit])) {
      const front = c.text.slice(Math.max(0, u.start - 60), u.start);
      const digits = /(?<![\d.,/])(\d{1,3})(?:\s?-\s?(?:\p{L}{1,3})?)?\s*(?:\([^()]{2,40}\)\s*)?(?:\p{L}[\p{L}\p{M}]{4,}\s+)?$/u.exec(front);
      if (digits) {
        out.push({ n: +digits[1]!, unit, start: u.start - front.length + digits.index, end: u.end, trust: 1 });
        continue;
      }
      const said = counts.find((k) => (k.end <= u.start && /^\)?\s*(?:\([^()]*\)\s*)?(?:\p{L}[\p{L}\p{M}]{4,}\s+)?$/u.test(c.text.slice(k.end, u.start))) || (c.bare.script === "arab" && k.n === 1 && k.start >= u.end && /^\s*$/.test(c.text.slice(u.end, k.start))));
      if (said) out.push({ n: said.n, unit, start: Math.min(said.start, u.start), end: Math.max(said.end, u.end), trust: 1 });
      // "قبل شهر", "за месяц": one of it.
      else if (/(?:(?:^|\s)(?:за|لمدة)|قبل|قبل مدة)\s*$/.test(front)) out.push({ n: 1, unit, start: u.start, end: u.end, trust: 0.95 });
    }
  }
  for (const [unit, w] of PAIRS) for (const p of placesOf(c, w)) out.push({ ...p, n: 2, unit, trust: 1 });
  for (const [n, w] of YEARS_IN_ONE) for (const p of placesOf(c, w)) out.push({ ...p, n, unit: "year", trust: 1 });
  for (const [n, w] of MONTHS_IN_ONE) for (const p of placesOf(c, w)) out.push({ ...p, n, unit: "month", trust: 1 });
  return out.sort((a, b) => a.start - b.start);
}

/** Lengths of time in a single line, for papers that are no contracts: "Гарантийный срок: 24 месяца". */
export const lengthsOf = (line: DocLine): Length[] => (line.other ? lengthsIn({ lines: [line], starts: [0], text: line.text, folded: line.folded, bare: line.other }) : []);

// ---------------------------------------------------------------------------
// Parties
// ---------------------------------------------------------------------------

export interface OtherParty {
  name: string;
  role: "landlord" | "tenant" | "party";
  spans: Span[];
  conf: number;
}

/** Those who sell and buy, lend and borrow, employ and are employed. */
const SIDES = words(`
  възложител | изпълнител | продавач | купувач | заемодател | заемател | работодател | служител | купац | послодавац | запослени | наручилац | извршилац | добављач | зајмодавац | зајмопримац | нарачател | извршител | работодавач | прадавец | пакупнік | заказчык | выканаўца | сатушы | сатып алушы | тапсырыс беруші | орындаушы | жұмыс беруші | жұмыскер | खरेदीदार | लिहून देणार | लिहून घेणार
  الطرف الأول صاحب العمل | الطرف الثاني العامل | الطرف الثاني الموظف | الطرف الأول البائع | الطرف الثاني المشتري | продавец | покупатель | поставщик | займодавец | заимодавец | заемщик | кредитор | работодатель | работник | клиент | агент | даритель | одаряемый | сторона-1 | продавець | покупець | постачальник | позикодавець | позичальник | кредитор | роботодавець | працівник | клієнт | дарувальник | обдаровуваний
  πωλητής | πωλήτρια | αγοραστής | αγοράστρια | προμηθευτής | δανειστής | δανειολήπτης | εργοδότης | εργαζόμενος | εργαζόμενη | πελάτης | δωρητής | δωρεοδόχος | البائع | البائعة | المشتري | المشترية | بائعا | بائعة | مشتريا | مشترية | المورد | المقرض | المقترض | صاحب العمل | العامل | العاملة | الموظف | الموظفة | العميل | الواهب | الموهوب له
  فروشنده | خریدار | وام دهنده | وام گیرنده | کارگر | کارمند | مشتری | واهب | متهب | विक्रेता | क्रेता | खरीदार | ऋणदाता | ऋणी | नियोक्ता | कर्मचारी | ग्राहक | दाता | ผู้ขาย | ผู้ซื้อ | ผู้จะขาย | ผู้จะซื้อ | ผู้ให้กู้ | ผู้กู้ | นายจ้าง | ลูกจ้าง | ผู้จำหน่าย`);
/** "بيانات البائع" over a table with "الاسم". */
const SIDE_BOX = either(W.PARTY, SIDES, words(`
  данни за продавача | данни за купувача | данни за изпълнителя | данни за възложителя | подаци о продавцу | подаци о купцу
  данные продавца | данные покупателя | данные заказчика | данные исполнителя | дані продавця | дані покупця | дані замовника | дані виконавця | στοιχεία πωλητή | στοιχεία αγοραστή | στοιχεία πελάτη
  بيانات البائع | بيانات المشتري | بيانات الطرف الأول | بيانات الطرف الثاني | بيانات العميل | مشخصات فروشنده | مشخصات خریدار | विक्रेता का विवरण | क्रेता का विवरण | ข้อมูลผู้ขาย | ข้อมูลผู้ซื้อ`));
const ROLES: [OtherParty["role"], Words][] = [["landlord", W.LANDLORD], ["tenant", W.TENANT], ["party", either(W.PARTY, SIDES)]];
/** "… بصفته مكريا": the name stands at the beginning, and what somebody is behind this word. */
const AS = words("во својство на | во својство | в качеството на | в качеството си на | у својству | у якасці | ретінде | катары | بصفته | بصفتها | بصفتهم | بصفتهما | به عنوان | بعنوان | в качестве | ως");
/** "бұдан әрі «Жалға беруші» деп аталатын Сәрсенов Арман": Kazakh and its neighbours have the name behind its part. */
const CALLED_SO = words("деп аталатын | деп аталушы | деп аталған | деп аталуучу | деп аталган | деб аталувчи | деб юритилувчи");
/** Words between the two parties, and in front of the first: the next name begins behind the last of them. */
const PARTED = bareRe("(?:(?:с|з|із|од|от) (?:одной|другой|однієї|одного|іншої|другої|једне|друге|една|друга|аднаго|другога) (?:стороны|сторони|боку|стране|страна),?\\s*(?:и|та|і|й|а также)?|(?<!\\p{L})(?:между|між|између|помеѓу|паміж)(?: (?:нами|собой))?:?|(?<!\\p{L})μεταξύ(?: των)?[^:]{0,30}:|(?<!\\p{L})(?:αφενός|αφετέρου)(?: μεν| δε)?:?|بين كل من:?|(?:أولا|ثانيا)(?:\\s*:|(?=\\s+(?:السيد|السيدة|السادة|شركة|الأستاذ)))|ฝ่ายหนึ่ง\\s*(?:กับ|และ)|ระหว่าง|ข้าพเจ้า|के बीच)", "gu");
const FRONT = bareRe("^[\\s,.:;–-]*(?:(?:и|та|і|й|а|και|و|กับ|และ|और|तथा|एवं)\\s+|و(?=السيد|السادة|الأستاذ|الآنسة))?(?:\\(?[\\p{L}\\d]{1,2}\\)\\s*|\\d{1,2}(?:\\s*[.)-]\\s*|\\s+))?(?:(?:ο|η|του|της|τον|την|στον|στην)\\s+)?(?:(?:κ\\.|κα|κος|κας|κου)\\s*)?(?:(?:индивидуальный предприниматель|фізична особа[- ]підприємець|самозанят\\p{L}+|гражданин|гражданка|громадянин|громадянка)\\s+(?:(?:рф|российской федерации|україни)\\s+)?)?(?:(?:السيد|السيدة|السادة|الأستاذ|الأستاذة)\\s*[/:|1١]\\s*|السيدة(?=\\p{L}{3})|(?:(?:سرکار|جناب)\\s+)?(?:آقای|خانم)\\s+|(?:श्रीमती|श्रीमान|श्री|सुश्री|कुमारी)\\s+)?", "u");

/** "شركة المثال ش.م.م ومقرها 14 شارع النموذج", "رضا احمدی فرزند حسین به شماره ملی …": seat, father and number are no part of a name. */
const BEHIND_NAME = words(`
  од
  егн | л.к. | лк | лк № | с адрес | с постоянен адрес | живущ* | роден* | еик | представляван* | със седалище | със съдебен адрес | јмбг | број личне карте | бр. л.к. | са пребивалиштем | са адресом | са седиштем | из | кога заступа | коју заступа | које заступа | пиб | мб | ембг | лична карта | со живеалиште | со седиште | унп | з адрасам | які дзейнічае | у асобе | жсн | иин | бсн | бин | мекенжайы | атынан | негізінде | тұратын | वय | राहणार | रा. | बस्ने
  расположенн* | находящ* | паспорт | инн | огрн | огрнип | в лице | действующ* | зарегистрирован* | проживающ* | местонахождение | місцезнаходження | єдрпоу | рнокпп | іпн | в особі | зареєстрован* | проживає | εδρεύ* | που εδρεύει | με έδρα | κάτοικος | κατοίκου | με α.φ.μ. | α.φ.μ. | με α.δ.τ. | α.δ.τ. | που εκπροσωπείται | νομίμως εκπροσωπούμεν* | κάτοχος | και διακριτικό τίτλο | και τον διακριτικό τίτλο
  مقرها | مقره | مركزها | مركزه | الكائن | الكائنة | ويمثلها | يمثلها | الحامل | الحاملة | يحمل | تحمل | المقيم | المقيمة | الساكن | الساكنة | بطاقة رقم | بطاقة شخصية رقم | رقم قومي | هوية رقم | جنسيته | جنسيتها | الجنسية | المولود | المولودة | بصفته | بصفتها
  فرزند | به شماره ملی | با کد ملی | به کد ملی | کد ملی | به شماره شناسنامه | دارای | ساکن | مقیم | متولد | به نشانی | به آدرس | به نمایندگی | पुत्र | पुत्री | पत्नी | सुपुत्र | सुपुत्री | निवासी | आयु | उम्र | स्थित | ตั้งอยู่ | สำนักงานตั้งอยู่ | อายุ | อยู่บ้านเลขที่ | เลขประจำตัว* | ถือบัตร* | ผู้ถือบัตร* | บัตรประจำตัว* | สัญชาติ`);

const HONORED = bareRe("(?<!\\p{L})(?:श्रीमती|श्रीमान|श्री|सुश्री|कुमारी)\\s", "u");
const SENTENCE = bareRe("\\d{4}|^\\s*(?:यह|आज|हा|हे|यो)\\s", "u");
/** "της εταιρείας με την επωνυμία «ΥΠΟΔΕΙΓΜΑ Α.Ε.»": the name begins behind these words. */
const CALLED = words("με την επωνυμία | υπό την επωνυμία | με επωνυμία | με την εταιρική επωνυμία");
/** The name in a piece of a clause, and where it stands. */
function nameIn(c: Clause, from: number, to: number): { name: string; start: number; end: number } | undefined {
  const part = bareText(c.folded.slice(from, to));
  if (!part) return undefined;
  let cut = 0;
  for (const m of part.text.matchAll(PARTED)) cut = m.index + m[0].length;
  // "यह किरायानामा आज दिनांक 25/11/2026 को श्री महेश गुप्ता (मकान मालिक)": the sentence begins before the name.
  const honored = c.bare.script === "deva" ? HONORED.exec(part.text.slice(cut)) : null;
  if (honored && SENTENCE.test(part.text.slice(cut, cut + honored.index))) cut += honored.index;
  cut += FRONT.exec(part.text.slice(cut))?.[0].length ?? 0;
  const first = from + (part.at ? part.at[cut] ?? 0 : cut);
  const called = CALLED.at(bareText(c.folded.slice(first, Math.min(to, first + 80))));
  const start = called ? first + called.end + /^[\s:]*/.exec(c.text.slice(first + called.end))![0].length : first;
  const text = c.text.slice(start, to);
  // The name ends at the first comma that is not inside quotes: "ООО «Ромашка, Лтд», в лице …".
  let [end, quoted] = [text.length, 0];
  for (let i = 0; i < text.length; i++) {
    if (/[«“„]/.test(text[i]!)) quoted++;
    else if (/[»”]/.test(text[i]!)) quoted = Math.max(0, quoted - 1);
    else if (!quoted && i > 3 && /[,،;(]/.test(text[i]!)) {
      end = i;
      break;
    }
  }
  const more = BEHIND_NAME.at(bareText(c.folded.slice(start, start + end)));
  if (more && more.start > 3) end = more.start;
  // "บริษัท … จำกัด โดย นายธนา …": who acts for the firm. Without the blank the word may be a part of the name ("รถโดยสาร").
  const by = c.bare.script === "thai" ? /\sโดย(?!สาร)/.exec(text.slice(0, end)) : null;
  if (by && by.index > 3) end = by.index;
  // "Μαρίας Αλεξίου του Γεωργίου": whose child somebody is.
  const child = c.bare.script === "grek" ? /^(\p{Lu}[\p{L}'’-]+(?:\s+(?!ΤΟΥ\s)\p{Lu}[\p{L}'’-]+)+)\s+(?:του|ΤΟΥ)\s+\p{Lu}/u.exec(text.slice(0, end)) : null;
  if (child && isPersonName(child[1]!)) end = child[1]!.length;
  // What is left of "ซึ่ง" when its first letter was not read, and of "ومقرها".
  const name = cleanName(text.slice(0, end).replace(/\s*[ก-ฮ]?ึ่?ง\s*$|\s+و$/, ""));
  if (name.length < 4 || name.length > 90 || !hasLetters(name) || /\d{4}/.test(name)) return undefined;
  return isPart(name) ? undefined : { name, start, end: start + end };
}

/** "Η μισθώτρια", "प्रथम पक्ष": a part in the contract is nobody's name. */
function isPart(name: string): boolean {
  const bare = bareText(fold1to1(name));
  return ROLES.some(([, w]) => {
    const at = w.at(bare);
    return !!at && at.start <= 3 && at.end >= name.length - 1;
  });
}

const WITH_HONORS = bareRe("^\\s*(?:\\([^()]{0,30}\\)\\s*)?(?:السيد|السيدة|السادة|الأستاذ|الأستاذة|آقای|خانم|श्री|श्रीमती|श्रीमान|सुश्री|कुमारी|นาย|นาง|นางสาว)[\\s/]", "u");
/** "الطرف الأول (صاحب العمل) شركة المثال، ومقرها …", "Закуподавац Јелена Петровић": the colon was not read, but what follows can only be a name. */
function namedRightBehind(c: Clause, at: number, to: number): { name: string; start: number; end: number } | undefined {
  const from = at + (/^\s*\([^()]{0,30}\)/.exec(c.text.slice(at, to))?.[0].length ?? 0);
  const found = /^\s/.test(c.text.slice(from, to)) ? nameIn(c, from, to) : undefined;
  if (!found) return undefined;
  if (WITH_HONORS.test(bareText(c.folded.slice(at, to))?.text ?? "")) return found;
  const firm = W.COMPANY.at(bareText(fold1to1(found.name)));
  if (c.bare.script !== "cyrl" && c.bare.script !== "grek") return firm?.start === 0 ? found : undefined;
  // In a line of capitals a capital says nothing: "ЗАМОВНИК ПРИЙНЯТИ Й ОПЛАТИТИ РОБОТУ".
  return /^[«"„“]?\p{Lu}/u.test(found.name) && (firm || (isPersonName(found.name) && /\p{Ll}/u.test(c.text))) ? found : undefined;
}

/** "الطرف الأول (صاحب العمل): …". On a photo a bracket is easily lost, and then the words in it are a second title. */
function isTitle(behind: string): boolean {
  const between = /^\s*(\(?)([^():]{0,30})\)?\s*:/.exec(behind);
  if (!between) return false;
  const second = bareText(fold1to1(between[2]!.trim()));
  return between[1] !== "" || !between[2]!.trim() || ROLES.some(([, w]) => w.at(second)?.start === 0 && w.at(second)!.end >= between[2]!.trim().length - 1);
}

/** Those who sign: "X, именуемый в дальнейшем «Y»", "(طرف أول مؤجر)", "मकान मालिक: X", else the names below "Орендодавець" at the foot. */
function partiesOf(ctx: Ctx, clauses: Clause[]): OtherParty[] {
  const out: OtherParty[] = [];
  const add = (p: OtherParty): void => {
    if (!out.some((o) => squash(o.name).toLowerCase() === squash(p.name).toLowerCase() || (o.role !== "party" && o.role === p.role))) out.push(p);
  };
  for (const c of clauses) {
    const roles = ROLES.flatMap(([role, w]) => placesOf(c, w).map((p) => ({ ...p, role }))).sort((a, b) => a.start - b.start || b.end - a.end);
    let from = 0;
    for (const [i, r] of roles.entries()) {
      if (r.start < from) continue;
      const [front, behind] = [c.text.slice(from, r.start), c.text.slice(r.end)];
      const so = CALLED_SO.at(bareText(fold1to1(behind.slice(0, 40))));
      if (so && so.start < 4) {
        const at = r.end + so.end;
        const to = Math.min(c.text.length, ...roles.slice(i + 1).map((x) => x.start).filter((x) => x > at), ...placesOf(c, HEREINAFTER).map((p) => p.start).filter((x) => x > at + 3));
        // "… Сәрсенов Арман және бұдан әрі «Жалға алушы» деп аталатын Омарова Әлия".
        const found = nameIn(c, at, to - (/[\s,]+(?:және|мен|пен|бен|жана|менен|ва|билан)?[\s,«“„"']*$/iu.exec(c.text.slice(at, to))?.[0].length ?? 0));
        if (found) add({ name: found.name, role: roleOf(c, r), spans: spansIn(c, found.start, found.end), conf: 0.86 });
        from = found?.end ?? r.end + so.end;
        continue;
      }
      const bracket = /\([^()]{0,24}$/.exec(front);
      const said = placesOf(c, HEREINAFTER).filter((p) => p.start > from + 3 && p.end <= r.start + 1);
      const as = placesOf(c, AS).find((p) => p.start > from + 3 && p.end <= r.start && r.start - p.end < 3);
      if (as) {
        const found = nameIn(c, from, as.start);
        if (found) add({ name: found.name, role: roleOf(c, r), spans: spansIn(c, found.start, found.end), conf: 0.86 });
        from = r.end;
        continue;
      }
      // One of the quotes may be lost in a photo.
      if (bracket || (/[«“"„'‘]\s*$/.test(front) && /^\s*[»”"'’]/.test(behind)) || (said.length > 0 && (/[«“"„'‘]\s*$/.test(front) || /^\s*[»”"'’]/.test(behind) || said.some((p) => r.start - p.end <= (c.bare.script === "grek" ? 4 : 2))))) {
        const to = said[0]?.start ?? (bracket ? from + bracket.index : undefined);
        const found = to === undefined ? undefined : nameIn(c, from, to);
        if (found) add({ name: found.name, role: roleOf(c, r), spans: spansIn(c, found.start, found.end), conf: 0.86 });
        from = r.end + (/^[^\s,.;]*/.exec(behind)?.[0].length ?? 0);
      } else if (isTitle(behind) && c.starts.some((at) => at <= r.start && !hasLetters(c.text.slice(at, r.start), 3))) {
        const at = r.end + behind.indexOf(":") + 1;
        const line = c.starts.findLastIndex((s) => s <= r.start);
        const found = nameIn(c, at, line + 1 < c.starts.length ? c.starts[line + 1]! : c.text.length);
        if (found) add({ name: found.name, role: roleOf(c, r), spans: spansIn(c, found.start, found.end), conf: 0.88 });
        from = found?.end ?? at;
      } else if (c.starts.some((at) => at <= r.start && !hasLetters(c.text.slice(at, r.start), 3))) {
        const line = c.starts.findLastIndex((s) => s <= r.start);
        const found = namedRightBehind(c, r.end, line + 1 < c.starts.length ? c.starts[line + 1]! : c.text.length);
        if (found) {
          add({ name: found.name, role: roleOf(c, r), spans: spansIn(c, found.start, found.end), conf: 0.82 });
          from = found.end;
        }
      }
    }
  }
  if (out.length < 2) for (const p of partiesOnForm(ctx)) add(p);
  if (out.length < 2) {
    for (const line of ctx.body.slice(-14)) {
      const role = ROLES.find(([, w]) => w.test(line.other) && !/\d/.test(line.text) && squash(line.text).length <= 40);
      if (!role) continue;
      const below = linesBelow(ctx.body, line, 2).find((l) => isPersonName(signedName(l.text)) || W.COMPANY.test(l.other));
      if (below) add({ name: signedName(below.text), role: role[0], spans: [{ line: below, start: 0, end: below.text.length }], conf: 0.72 });
    }
  }
  return out;
}

/** What stands beside "الاسم" is a name and not the title of the next column. Without capitals only the titles tell. */
function isName(value: string): boolean {
  const bare = bareText(fold1to1(value));
  if (isPersonName(value) || W.COMPANY.test(bare)) return true;
  const n = value.split(" ").length;
  return !!bare && /^(?:arab|deva|thai)$/.test(bare.script) && n >= 2 && n <= 7 && !/\d/.test(value) && !W.LABELS.test(bare);
}

const NAMES = labelRe([], either(W.NAME, W.FIRM_NAME));
const nameParser = textParser({ max: 80, parted: true });
/** A lease on a form: "اسم المؤجر Landlord’s Name | شركة المثال", or the name in the table under "ΣΤΟΙΧΕΙΑ ΕΚΜΙΣΘΩΤΗ". */
function partiesOnForm(ctx: Ctx): OtherParty[] {
  const out: OtherParty[] = [];
  const add = (role: OtherParty["role"], f: Found<string>, conf: number): void => {
    const name = cleanName(f.value);
    // "Жалға беруші Жалға алушыға … береді" is a sentence, and at the foot "Закупец" stands beside "Закуподавач".
    const bare = bareText(fold1to1(name));
    const nobody = ctx.script === "cyrl" && !(isPersonName(name) || W.COMPANY.test(bare) || W.FIRM.test(bare) || W.ORG.test(bare));
    if (name.length >= 4 && !nobody && !isPart(name) && !/\d{4}/.test(name) && !W.SIGN_HERE.test(bare)) out.push({ name, role, conf: Math.min(conf, f.conf), spans: [f.spans[1]!] });
  };
  for (const [role, re] of FORM_ROLES) for (const f of labeled(ctx, re, (text, line, from) => (W.SIGN_HERE.test(line.other) ? null : nameParser(text, line, from)), { lead: true, below: 0 })) add(role, f, 0.86);
  const besides = labeled(ctx, NAMES, nameParser, { below: 0 }).filter((x) => isName(cleanName(x.value)));
  const below = labeled(ctx, NAMES, nameParser, { right: false, below: 1 }).filter((x) => !besides.some((b) => b.spans[0]!.line === x.spans[0]!.line));
  for (const f of [...besides, ...below]) {
    const owner = headingOver(ctx, f.spans[0]!.line, [W.LANDLORD_BOX, W.TENANT_BOX, SIDE_BOX, W.PREMISES_BOX], true);
    if (owner !== undefined && owner < 3) add((["landlord", "tenant", "party"] as const)[owner]!, f, 0.86);
  }
  return out;
}
/** With the English titles that stand beside them in the Gulf, in India and in Thailand. */
const FORM_ROLES: [OtherParty["role"], RegExp][] = [["landlord", labelRe(["landlord's name", "landlord name", "owner's name", "lessor's name"], W.LANDLORD)], ["tenant", labelRe(["tenant's name", "tenant name", "lessee's name"], W.TENANT)]];

const signedName = (text: string): string => cleanName(text.replace(/[_()]+/g, " ").replace(/\.{4,}/g, " "));
/** "(طرف أول مؤجر)": both words stand there, and only the second says who lets. */
function roleOf(c: Clause, at: Place): OtherParty["role"] {
  const near = bareText(c.folded.slice(Math.max(0, at.start - 12), at.end + 20));
  if (ONLY_TENANT.test(near)) return "tenant";
  return ONLY_LANDLORD.test(near) ? "landlord" : ROLES.find(([, w]) => placesOf(c, w).some((p) => p.start === at.start && p.end === at.end))![0];
}
const ONLY_LANDLORD = words("مؤجر | المؤجر | المؤجرة | المكري");
const ONLY_TENANT = words("مستأجر | المستأجر | المستأجرة | المكتري");

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

const STARTS = either(W.START, W.TERM);
/** "набирає чинності з дня підписання": from the day on that the paper has at its head. */
const FROM_SIGNING = words(`
  со дня подписания | с момента подписания | с даты подписания | с момента его подписания | со дня его подписания | с даты его подписания | с момента заключения | со дня заключения | з дня підписання | з моменту підписання | з дати підписання | з моменту його підписання | з дня його підписання | з дати його підписання | з моменту укладення | з дня укладення
  από την υπογραφή | από την ημερομηνία υπογραφής | από της υπογραφής | με την υπογραφή | من تاريخ التوقيع | من تاريخ توقيعه | من تاريخ توقيع | من تاريخ التوقيع عليه | من تاريخ إبرامه | از تاریخ امضا | از تاریخ امضاء | از تاریخ امضای | از تاریخ انعقاد | از زمان امضا | हस्ताक्षर की तिथि से | हस्ताक्षर के दिन से | हस्ताक्षर होने की तिथि से
  นับแต่วันที่ลงนาม* | นับแต่วันลงนาม* | นับตั้งแต่วันลงนาม* | นับแต่วันทำสัญญา* | ตั้งแต่วันที่ลงนาม* | ตั้งแต่วันทำสัญญา* | ตั้งแต่วันลงนาม*`);

/** "Дата начала аренды | 01.12.2026", "Дата окончания аренды: 30.11.2027": on a form each day has a line or a box of its own. */
const FORM_START = labelRe(["start date", "commencement date", "lease start date"], W.START);
const FORM_END = labelRe(["end date", "expiry date", "lease end date"], W.END);

const lastDay = (start: string, l: Length): string => addDays(addMonths(start, l.unit === "year" ? l.n * 12 : l.n), -1);
/** Whether one of the lengths in years or months that a clause names leads from the first day to the last. */
function fits(start: string, end: string, lengths: Length[]): boolean {
  const long = lengths.filter((l) => l.unit === "year" || l.unit === "month");
  return !long.length || long.some((l) => Math.abs(Date.parse(end) - Date.parse(lastDay(start, l))) <= 5 * 86_400_000);
}

function termOf(ctx: Ctx, clauses: Clause[]): { start?: Found<string>; end?: Found<string> } {
  let alone: { start?: Found<string>; end?: Found<string>; clause?: Clause } | undefined;
  /** How long it runs: "Срок аренды: 11 месяцев", or "11 месяцев" in the box beside the title. */
  const terms = (): Clause[] => {
    const boxes = ctx.body.filter((l) => beginsWith(l, W.TERM)).flatMap((l) => beside(ctx, l).slice(0, 1));
    return clauses.filter((c) => W.TERM.test(c.bare) || c.lines.some((l) => boxes.includes(l)));
  };
  const lengths = (): Length[] => terms().flatMap(lengthsIn);
  for (const c of clauses) {
    const days = datesIn(ctx, c.text).filter((d) => d.precision === "day");
    if (!days.length) continue;
    const [starts, ends] = [placesOf(c, STARTS), placesOf(c, W.END)];
    /** "набирає чинності з дня підписання і діє до 31 березня": what begins it does not have this day. */
    const goesTo = (from: number, d: Place): boolean => W.UNTIL.test(bareText(c.folded.slice(from, d.start)));
    const found = (d: (typeof days)[number], conf: number): Found<string> => {
      const { iso, trust } = settleDate(ctx, d);
      return { value: iso, conf: conf * trust, spans: spansIn(c, d.start, d.end) };
    };
    for (let i = 0; i + 1 < days.length; i++) {
      const [a, b] = [days[i]!, days[i + 1]!];
      if (a.iso >= b.iso || b.start - a.end > 70) continue;
      const until = W.UNTIL.at(bareText(c.folded.slice(a.end, b.start)));
      if (until || starts.some((p) => p.start < b.start && gap(p, a) < 70) || ends.some((p) => p.start >= a.end && gap(p, b) < 30)) {
        // "سنة واحدة تبدأ من ١ فبراير ٢٠٢٧ وتنتهي في ٣٠ يناير ٢٠٢٩": a year was read wrong, and the length of the lease gives it away.
        const conf = fits(a.iso, b.iso, lengthsIn(c)) ? 0.88 : 0.7;
        return { start: found(a, conf), end: found(b, conf) };
      }
    }
    if (alone) continue;
    const start = days.find((d) => starts.some((p) => p.end <= d.start && d.start - p.end < 40 && !goesTo(p.end, d)));
    const end = days.find((d) => d !== start && ends.some((p) => p.end <= d.start && d.start - p.end < 40));
    if (start || end) alone = { clause: c, ...(start ? { start: found(start, 0.86) } : {}), ...(end ? { end: found(end, 0.86) } : {}) };
  }
  if (!alone) {
    // "Διάρκεια Μίσθωσης: | 01/12/2026 ωζ 30/11/2029": two days in the box of the term are its ends, whatever was read between them.
    for (const title of ctx.body.filter((l) => beginsWith(l, W.TERM))) {
      for (const line of [title, ...beside(ctx, title)]) {
        const days = datesIn(ctx, line.text).filter((d) => d.precision === "day");
        const [start, end] = days.map((d): Found<string> => ({ value: settleDate(ctx, d).iso, conf: 0.86 * settleDate(ctx, d).trust, spans: [{ line, start: d.start, end: d.end }] }));
        if (days.length === 2 && start!.value < end!.value) return { start: start!, end: end! };
      }
    }
  }
  if (!alone?.start || !alone.end) {
    const boxes = (known: Found<string> | undefined, re: RegExp): Found<string>[] => (known ? [known] : labeled(ctx, re, dateParser(ctx), { lead: true, conf: 0.9 }));
    const [starts, ends] = [boxes(alone?.start, FORM_START), boxes(alone?.end, FORM_END)];
    const row = (f: Found<string>): number => ctx.body.indexOf(f.spans.at(-1)!.line);
    // The last day stands below the first, or beside it. Further up the same word speaks of the tenant's card: "تاريخ الانتهاء".
    const isAbove = (a: DocLine, b: DocLine): boolean => (a.box && b.box && a.page === b.page ? (a.box[1] + a.box[3]) / 2 < b.box[1] : ctx.body.indexOf(a) < ctx.body.indexOf(b));
    const pairs = starts.flatMap((start) => ends.filter((end) => start.value < end.value && !isAbove(end.spans.at(-1)!.line, start.spans.at(-1)!.line)).map((end) => ({ start, end, far: Math.abs(row(end) - row(start)) })));
    const pair = pairs.sort((a, b) => a.far - b.far)[0];
    if (pair) {
      const sure = pair.far <= 6 && fits(pair.start.value, pair.end.value, lengths());
      const conf = (f: Found<string>): Found<string> => ({ ...f, conf: Math.min(f.conf, sure ? 0.86 : 0.7) });
      return { start: conf(pair.start), end: conf(pair.end) };
    }
    if (!alone && (starts[0] ?? ends[0])) alone = starts[0] ? { start: starts[0] } : { end: ends[0]! };
  }
  if (!alone) return {};
  const { clause, ...found } = alone;
  if (!found.start && clause && FROM_SIGNING.test(clause.bare)) {
    const day = firstDate(ctx);
    const head = day && ctx.body.indexOf(day.spans[0]!.line) < Math.max(4, ctx.body.length / 4) && !clause.lines.includes(day.spans[0]!.line);
    if (day && (!found.end || day.value < found.end.value)) return { ...found, start: { ...day, conf: head ? 0.86 : 0.7 } };
  }
  if (found.start && !found.end) {
    // "Срок аренды — 11 месяцев с 1 февраля 2027 г."
    const c = [...(clause ? [clause] : []), ...terms().filter((x) => x !== clause)].find((x) => lengthsIn(x).some((l) => l.unit === "year" || l.unit === "month"));
    const length = c && lengthsIn(c).find((l) => l.unit === "year" || l.unit === "month");
    if (c && length) return { ...found, end: { value: lastDay(found.start.value, length), conf: 0.72, spans: spansIn(c, length.start, length.end) } };
  }
  return found;
}

function noticeOf(clauses: Clause[]): { days: number; amount: number; unit: Unit; found: Found<number> } | undefined {
  for (const c of clauses) {
    const said = placesOf(c, NOTICE);
    if (!said.length) continue;
    const near = lengthsIn(c).map((l) => ({ l, far: Math.min(...said.map((p) => gap(p, l))) })).filter((x) => x.far < 90 && x.l.n > 0 && x.l.n * (x.l.unit === "day" ? 1 : 28) <= 400).sort((a, b) => a.far - b.far)[0]?.l;
    if (!near) continue;
    const days = near.unit === "month" ? near.n * 30 : near.unit === "week" ? near.n * 7 : near.unit === "year" ? near.n * 365 : near.n;
    return { days, amount: near.n, unit: near.unit, found: { value: days, conf: 0.86 * near.trust, spans: spansIn(c, near.start, near.end) } };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------

const YEARLY = words("годишн* | годишњ* | на година | на годину | гадав* | у год | жылдық | жылына | жылдык | жилийн | жилд | वर्षाला | वर्षको | годов* | в год | річн* | на рік | за рік | ετήσιο* | ετησίως | ετησιως | το έτος | السنوي | السنوية | سنوي | سنوية | سنويا | في السنة | سالانه | سالیانه | वार्षिक | प्रति वर्ष | ต่อปี | ปีละ | รายปี");
const MONTHLY = words("месечн* | месечен | на месец | месечно | штомесячн* | у месяц | айлық | айына | айлык | сарын | сард | दरमहा | महिन्याला | महिनाको | ежемесячн* | в месяц | месячн* | щомісячн* | на місяць | за місяць | місячн* | μηνιαί* | μηνιαίως | το μήνα | الشهري | الشهرية | شهري | شهرية | شهريا | ماهانه | ماهیانه | मासिक | प्रति माह | प्रतिमाह | ต่อเดือน | เดือนละ | รายเดือน");

type Paid = "rent" | "deposit" | "amount" | "fine";
const PAID: [Paid, Words][] = [["rent", RENT], ["deposit", DEPOSIT], ["amount", AMOUNT], ["fine", FINE]];

/** "القيمة الإيجارية السنوية: 60,000": in the Gulf the rent is agreed by the year. The twelfth part is counted, so it is one to confirm. */
const isYearly = (bare: BareText | null | undefined): boolean => YEARLY.test(bare) && !MONTHLY.test(bare);
export const aMonth = (f: Found<number>): Found<number> => ({ ...f, value: Math.round((f.value / 12) * 100) / 100, conf: Math.min(f.conf, 0.76) });

/** Every amount belongs to the word next to it, and rather to one in front of it. */
function amountsOf(ctx: Ctx, clauses: Clause[]): Partial<Record<Paid, Found<number>>> {
  const out: Partial<Record<Paid, Found<number>>> = {};
  const parse = moneyParser(ctx);
  for (const c of clauses) {
    const said = PAID.flatMap(([what, w]) => placesOf(c, w).map((p) => ({ ...p, what })));
    if (!said.length) continue;
    c.lines.forEach((line, i) => {
      for (let from = 0; ; ) {
        const m = parse(line.text, line, from);
        if (!m) break;
        from = m.end;
        const at = { start: c.starts[i]! + m.start, end: c.starts[i]! + m.end };
        const nearest = said.map((p) => ({ p, far: gap(p, at) + (p.start >= at.end ? 12 : 0) })).sort((a, b) => a.far - b.far)[0]!;
        if (nearest.far > 90 || out[nearest.p.what]) continue;
        const found = { value: m.value, ...(m.currency ? { currency: m.currency } : {}), conf: (nearest.far > 60 ? 0.8 : 0.87) * (m.trust ?? 1), spans: [...spansIn(c, nearest.p.start, nearest.p.end), ...spansIn(c, at.start, at.end)] };
        // "Годовая арендная плата", "القيمة السنوية للإيجار": the word may stand in front, too.
        const first = Math.min(nearest.p.start, at.start);
        const front = /(?:[^\s.,;:]+\s+){0,2}$/u.exec(c.folded.slice(c.starts.findLast((s) => s <= first)!, first))![0].length;
        const around = bareText(c.folded.slice(first - front, Math.max(nearest.p.end, at.end) + 25));
        out[nearest.p.what] = nearest.p.what === "rent" && isYearly(around) ? aMonth(found) : found;
      }
    });
  }
  // Set as a table, title and amount are lines of their own.
  for (const [what, re] of FORM_AMOUNTS) {
    const found = out[what] ? undefined : best(labeled(ctx, re, parse, { lead: true, below: 0, conf: 0.9 }));
    if (found) out[what] = what === "rent" && isYearly(found.spans[0]!.line.other) ? aMonth(found) : found;
  }
  if (!out.rent && !out.amount) {
    // "بسداد مبلغ 60,000 جنيه مصري مقابل الخدمات": no word says what the money is for, and there is no other on the paper.
    const rest = clauses.flatMap((c) => c.lines.flatMap((line) => moneyIn(ctx, line).filter((m) => m.explicit && m.amount > 0 && isPlausibleAmount(ctx, line, m)).map((m) => ({ line, m }))));
    const only = rest[0];
    if (only && !out.deposit && !out.fine && rest.every((x) => x.m.amount === only.m.amount)) out.amount = { value: only.m.amount, ...(only.m.currency ? { currency: only.m.currency } : {}), conf: 0.74, spans: [{ line: only.line, start: only.m.start, end: only.m.end }] };
  }
  return out;
}

const FORM_AMOUNTS: ["rent" | "deposit" | "amount", RegExp][] = [["rent", labelRe(["annual rent", "monthly rent"], W.RENT)], ["deposit", labelRe(["security deposit", "security deposit amount"], W.DEPOSIT)], ["amount", labelRe(["contract price", "sale price", "purchase price"], W.CONTRACT_AMOUNT)]];

// ---------------------------------------------------------------------------
// The home
// ---------------------------------------------------------------------------

const NEXT_BOX = either(W.TERM, W.RENT, W.DEPOSIT, W.START, W.END, W.LANDLORD, W.TENANT, W.SIGNED);

const FORM_ADDRESS = labelRe(["location", "property location", "property address"], W.PREMISES);

/** The address in front of its word: from the part of the one who lets, from "his own", or from the beginning of the sentence. */
function addressInFront(ctx: Ctx, c: Clause): Found<string> | undefined {
  for (const p of placesOf(c, LOCATED_BEHIND)) {
    const past = (at: number): number => at + /^[\p{L}\p{M}]*/u.exec(c.text.slice(at))![0].length;
    const begins = [...ROLES.flatMap(([, w]) => placesOf(c, w)), ...placesOf(c, OWN)].map((r) => past(r.end)).filter((at) => at < p.start);
    const sentence = [...c.text.slice(0, p.start).matchAll(/[\p{L}\p{M}]{5,}[.;]\s|।/gu)].map((m) => m.index + m[0].length);
    const start = Math.max(0, ...begins, ...sentence);
    // "मकान मालिक: महेश गुप्ता, 3, नेहरू मार्ग में स्थित …": where somebody lives is not what is let.
    const said = bareText(c.folded.slice(start, p.start));
    if (!said || /^\s*:/.test(said.text) || RESIDES.test(said) || (said.script === "deva" && W.HONORIFIC.test(said))) continue;
    const front = /^(?:\s*\d{1,2}(?:\.\d{1,2})*[.)]\s)?[\s:,.–-]*(?:(?:यांनी|यांच्या|ने|ले|нь)\s+)?/u.exec(c.text.slice(start, p.start))![0].length;
    // "घरधनीले नमुना नगरपालिका …": Nepali grows its "by" onto the one who lets.
    const by = ctx.tongue === "ne" ? /^[\p{L}\p{M}]+ले\s+/u.exec(c.text.slice(start + front, p.start))?.[0].length ?? 0 : 0;
    // An address begins with a capital or a number: "мына Үлгі қаласы".
    const from = start + front + by + (c.bare.script === "cyrl" ? /^(?:\p{Ll}[\p{L}-]*\s+)*/u.exec(c.text.slice(start + front, p.start))![0].length : 0);
    const value = squash(c.text.slice(from, p.start)).replace(/[\s,;:(–-]+$/, "");
    if (/\d/.test(value) && hasLetters(value, 3) && value.length >= 8 && value.length <= 120) return { value, conf: begins.length > 0 ? 0.86 : 0.8, spans: spansIn(c, from, p.start) };
  }
  return undefined;
}

function addressOf(ctx: Ctx, clauses: Clause[]): Found<string> | undefined {
  for (const c of clauses) {
    if (!HOME.test(c.bare) && !W.PREMISES.test(c.bare)) continue;
    const before = addressInFront(ctx, c);
    if (before) return before;
    const [away, homes] = [placesOf(c, RESIDES), placesOf(c, NUMBERED_HOME)];
    const starts = [...placesOf(c, LOCATED).map((p) => p.end), ...homes.map((p) => p.start)].sort((a, b) => a - b);
    const begin = starts.find((at) => !away.some((p) => p.start <= at && at - p.start < 60));
    if (begin === undefined) continue;
    // "located at the following address … : Үлгі қаласы, Мысал көшесі"
    const ahead = /^[^\d:.;]{0,70}:(?=\s)/.exec(c.text.slice(begin))?.[0].length ?? 0;
    const start = begin + ahead + /^[\s:,.–-]*/.exec(c.text.slice(begin + ahead))![0].length;
    let end = c.text.length;
    for (const m of c.text.slice(start).matchAll(/[.;؛।](?=\s|$)/g)) {
      const token = /[\p{L}\p{M}]+$/u.exec(c.text.slice(start, start + m.index))?.[0];
      // "м.", "вул.", "κ.": the address goes on; behind "Πάτρα. Η διάρκεια …" it does not.
      const over = token && /^\p{Lu}\p{L}{3}/u.test(token) && /^\s+\p{Lu}/u.test(c.text.slice(start + m.index + 1));
      if (m[0] === "." && token && token.length <= 5 && !over && start + m.index + 1 < c.text.length) continue;
      end = start + m.index;
      break;
    }
    // Lines without numbers run into each other: "… กรุงเทพมหานคร | ระยะเวลาเช่า 1 ปี …".
    c.lines.forEach((line, i) => {
      if (c.starts[i]! > start + 8 && c.starts[i]! < end && beginsWith(line, NEXT_BOX)) end = c.starts[i]!;
    });
    for (const p of placesOf(c, BEHIND_ADDRESS)) if (p.start > start + 8 && p.start < end) end = p.start;
    const value = squash(c.text.slice(start, end)).replace(/[\s,،;:(–-]+$/, "").slice(0, 160);
    if (value.length >= 8 && hasLetters(value, 3)) return { value, conf: /\d/.test(value) ? 0.86 : 0.78, spans: spansIn(c, start, end) };
  }
  // "Διεύθυνση Ακινήτου: | ΥΠΟΔΕΙΓΜΑΤΟΣ 7, 00000 ΠΑΤΡΑ"
  const box = labeled(ctx, FORM_ADDRESS, textParser({ max: 160 }), { lead: true, below: 0, conf: 0.9 }).find((f) => f.value.length >= 8 && (/\d/.test(f.value) || W.STREET.test(bareText(fold1to1(f.value)))));
  return box && { ...box, value: squash(box.value) };
}

// ---------------------------------------------------------------------------

/** "ДОГОВОР № 14-У" and "возмездного оказания услуг" in the middle below it are one title. */
function titleOf(ctx: Ctx): Found<string> | undefined {
  // "ماده ۱ - طرفین قرارداد" begins the first clause.
  const head = ctx.body.slice(0, 6).filter((l) => !NUMBERED.test(l.other?.text ?? l.folded));
  const line = head.find((l) => beginsWith(l, CONTRACT) && squash(l.text).length <= 90) ?? head.find((l) => CONTRACT.test(l.other) && squash(l.text).length <= 60 && !/[.:;]\s*$/.test(l.text));
  if (!line) return undefined;
  const spans: Span[] = [{ line, start: 0, end: line.text.length }];
  let value = squash(line.text);
  const next = linesBelow(ctx.body, line, 1)[0];
  const isShort = value.replace(/[№#\d/-].*$/, "").trim().split(" ").length === 1;
  if (isShort && next && next.box && line.box && Math.abs(next.box[0] + next.box[2] - line.box[0] - line.box[2]) < 0.06 && !/\d|[:.;]\s*$/.test(next.text)) {
    value += ` ${squash(next.text)}`;
    spans.push({ line: next, start: 0, end: next.text.length });
  }
  // "ДОГОВОР возмездного оказания услуг", "ДОГОВІР ОРЕНДИ КВАРТИРИ": a name, not a shout.
  const shouts = [...value.matchAll(/\p{Lu}{3,}/gu)].length > 0;
  return { value: cleanName(shouts ? value.replace(/(?<=\p{Lu})\p{Lu}+(?!\p{Lu}*(?:\d|-(?!\p{Lu}{3})))/gu, (s, at: number) => (/№\s*\S*$/.test(value.slice(0, at)) ? s : s.toLowerCase())).replace(/(?<=[\s-])\p{Lu}(?=\p{Ll}{2})/gu, (s) => (/^\P{Ll}*$/u.test(line.text) ? s.toLowerCase() : s)) : value), conf: 0.88, spans };
}

export interface Clauses {
  parties: OtherParty[];
  title?: Found<string>;
  start?: Found<string>;
  end?: Found<string>;
  notice?: { days: number; amount: number; unit: Unit; found: Found<number> };
  renewal?: Found<string>;
  rent?: Found<number>;
  deposit?: Found<number>;
  amount?: Found<number>;
  address?: Found<string>;
  pets?: Found<string>;
}

/** What a contract in one of these scripts says; `undefined` for papers in the others. */
export function readClauses(ctx: Ctx): Clauses | undefined {
  if (!ctx.script) return undefined;
  const clauses = clausesOf(ctx);
  const [title, notice, address] = [titleOf(ctx), noticeOf(clauses), addressOf(ctx, clauses)];
  const { rent, deposit, amount } = amountsOf(ctx, clauses);
  const sentence = (w: Words): Clause | undefined => clauses.find((c) => w.test(c.bare));
  const [ends, renews, pets] = [sentence(ENDS_FOR_GOOD), sentence(RENEWS), sentence(PETS)];
  const again = ends ?? renews;
  const petsAt = pets ? NUMBERED.exec(pets.bare.text)?.[0].length ?? 0 : 0;
  const petsFrom = pets?.bare.at ? pets.bare.at[petsAt]! : petsAt;
  return {
    parties: partiesOf(ctx, clauses),
    ...termOf(ctx, clauses),
    ...(title ? { title } : {}),
    ...(notice ? { notice } : {}),
    ...(address ? { address } : {}),
    ...(rent ? { rent } : {}),
    ...(deposit ? { deposit } : {}),
    ...(amount ? { amount } : {}),
    ...(again ? { renewal: { value: ends ? "none" : "auto", conf: 0.82, spans: spansIn(again, 0, again.text.length) } } : {}),
    ...(pets ? { pets: { value: squash(pets.text.slice(petsFrom)).slice(0, 160), conf: 0.8, spans: spansIn(pets, petsFrom, pets.text.length) } } : {}),
  };
}
