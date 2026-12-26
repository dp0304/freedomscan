/** Greeting cards: names, form slots and sample texts. The drawings are in `../cards/`. */
import type { CardContent, CardId, Lang, LocalText, Slot, TemplateInfo } from "../types.ts";
import { L, pick, S, slot } from "./slots.ts";

const card = (id: CardId, name: LocalText, slots: readonly Slot[], sample: (lang: Lang) => CardContent): TemplateInfo => ({
  id,
  group: "card",
  name,
  aspect: 3 / 4,
  aspects: ["3:4", "1:1", "9:16"],
  slots,
  sample: (lang) => ({ ...sample(lang) }),
});

const usual = [S.title, S.to, S.message, S.from, S.date, S.photo] as const;

export const CARD_TEMPLATES: readonly TemplateInfo[] = [
  card("card-spring-festival", L("春節", "春节", "Lunar New Year"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "新春快樂", to: "親愛的外婆", message: "願新的一年，家人安康，諸事順遂，平安喜樂常伴左右。", from: "小棠 敬上", date: "2027-02-06" },
      { title: "新春快乐", to: "亲爱的外婆", message: "愿新的一年，家人安康，诸事顺遂，平安喜乐常伴左右。", from: "小棠 敬上", date: "2027-02-06" },
      { title: "Happy Lunar New Year", to: "Dear Grandma", message: "Wishing you a year of good health, good company and luck at your door.", from: "With love, Tang", date: "2027-02-06" },
    ),
  ),
  card("card-lantern-festival", L("元宵", "元宵", "Lantern Festival"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "元宵快樂", message: "花燈如晝，湯圓香甜。願你與家人團團圓圓，好事成雙。", from: "一凡 一家", date: "2027-02-20" },
      { title: "元宵快乐", message: "花灯如昼，汤圆香甜。愿你与家人团团圆圆，好事成双。", from: "一凡 一家", date: "2027-02-20" },
      { title: "Happy Lantern Festival", message: "May your lanterns shine bright and your table always be full.", from: "The Lin family", date: "2027-02-20" },
    ),
  ),
  card("card-dragon-boat", L("端午", "端午", "Dragon Boat Festival"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "端午安康", message: "粽葉飄香，艾草長青。願你安康順遂，萬事皆宜。", from: "阿澤", date: "2027-06-09" },
      { title: "端午安康", message: "粽叶飘香，艾草长青。愿你安康顺遂，万事皆宜。", from: "阿泽", date: "2027-06-09" },
      { title: "Dragon Boat Festival", message: "Fresh leaves, sweet rice and a steady rhythm. Wishing you health and calm waters.", from: "From Ze", date: "2027-06-09" },
    ),
  ),
  card("card-mid-autumn", L("中秋", "中秋", "Mid-Autumn"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "中秋快樂", message: "但願人長久，千里共嬋娟。", from: "書妤 敬上", date: "2027-09-15" },
      { title: "中秋快乐", message: "但愿人长久，千里共婵娟。", from: "书妤 敬上", date: "2027-09-15" },
      { title: "Happy Mid-Autumn", message: "Wherever we are tonight, we are looking at the same moon.", from: "Yours, Shuyu", date: "2027-09-15" },
    ),
  ),
  card("card-mothers-day", L("母親節", "母亲节", "Mother's Day"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "母親節快樂", to: "親愛的媽媽", message: "謝謝您把最好的都給了我。往後的日子，換我來照顧您。", from: "永遠愛您的 小安", date: "2027-05-09" },
      { title: "母亲节快乐", to: "亲爱的妈妈", message: "谢谢您把最好的都给了我。往后的日子，换我来照顾您。", from: "永远爱您的 小安", date: "2027-05-09" },
      { title: "Happy Mother's Day", to: "Dear Mum", message: "Thank you for giving me the best of everything. Now it is my turn to look after you.", from: "Love always, Ann", date: "2027-05-09" },
    ),
  ),
  card("card-fathers-day", L("父親節", "父亲节", "Father's Day"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "父親節快樂", to: "親愛的爸爸", message: "您的背影，是我最安心的方向。謝謝您陪我走過的每一段路。", from: "阿遠", date: "2027-08-08" },
      { title: "父亲节快乐", to: "亲爱的爸爸", message: "您的背影，是我最安心的方向。谢谢您陪我走过的每一段路。", from: "阿远", date: "2027-06-20" },
      { title: "Happy Father's Day", to: "Dear Dad", message: "You showed me the way without ever saying so. Thank you for every mile.", from: "Yuan", date: "2027-06-20" },
    ),
  ),
  card("card-teachers-day", L("教師節", "教师节", "Teachers' Day"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "謝謝老師", to: "周老師", message: "您教我們的，不只是課本裡的字，還有看世界的方法。", from: "六年二班全體同學", date: "2027-09-28" },
      { title: "谢谢老师", to: "周老师", message: "您教我们的，不只是课本里的字，还有看世界的方法。", from: "六年级二班全体同学", date: "2027-09-10" },
      { title: "Thank you, Teacher", to: "Dear Ms. Zhou", message: "You taught us more than what is in the books: you taught us how to look at the world.", from: "Class 6B", date: "2027-09-10" },
    ),
  ),
  card("card-birthday", L("生日", "生日", "Birthday"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "生日快樂", to: "給 小滿", message: "願你的每一天，都像今天一樣被好好喜歡著。", from: "你的朋友 阿寧", date: "2027-04-18" },
      { title: "生日快乐", to: "给 小满", message: "愿你的每一天，都像今天一样被好好喜欢着。", from: "你的朋友 阿宁", date: "2027-04-18" },
      { title: "Happy Birthday", to: "For Mila", message: "May every day of the year feel a little like today.", from: "Your friend, Ning", date: "2027-04-18" },
    ),
  ),
  card(
    "card-wedding",
    L("結婚", "结婚", "Wedding"),
    [
      S.title,
      slot("name", "text", L("新人（一）", "新人（一）", "First name"), { max: 8 }),
      slot("name2", "text", L("新人（二）", "新人（二）", "Second name"), { max: 8 }),
      S.message,
      S.date,
      S.time,
      S.place,
      S.photo,
    ],
    (l) =>
      pick<CardContent>(
        l,
        { title: "我們結婚了", name: "林書妤", name2: "陳柏安", message: "執子之手，與子偕老。\n誠摯邀請您，見證我們的幸福。", date: "2027-05-22", time: "18:00", place: "晴川花園・玻璃屋" },
        { title: "我们结婚了", name: "林书妤", name2: "陈柏安", message: "执子之手，与子偕老。\n诚挚邀请您，见证我们的幸福。", date: "2027-05-22", time: "18:00", place: "晴川花园・玻璃屋" },
        { title: "We're getting married", name: "Emma", name2: "Noah", message: "Together with our families, we invite you to celebrate the beginning of our story.", date: "2027-05-22", time: "18:00", place: "The Glass House, Riverside Garden" },
      ),
  ),
  card(
    "card-full-month",
    L("彌月", "满月", "New baby"),
    [S.title, slot("name", "text", L("寶寶名字", "宝宝名字", "Baby's name"), { max: 10 }), S.message, slot("date", "date", L("生日", "生日", "Born on")), S.time, S.place, S.from, S.photo],
    (l) =>
      pick<CardContent>(
        l,
        { title: "彌月之喜", name: "安安", message: "謝謝大家的祝福，我會好好吃飯、慢慢長大。", date: "2027-03-08", from: "爸爸媽媽 敬邀" },
        { title: "满月之喜", name: "安安", message: "谢谢大家的祝福，我会好好吃饭、慢慢长大。", date: "2027-03-08", from: "爸爸妈妈 敬邀" },
        { title: "Hello, little one", name: "Ann", message: "Ten tiny fingers, ten tiny toes, and a house that has never been happier.", date: "2027-03-08", from: "Mum & Dad" },
      ),
  ),
  card("card-housewarming", L("喬遷", "乔迁", "New home"), [S.title, S.to, S.message, S.date, S.time, S.place, S.from, S.photo], (l) =>
    pick<CardContent>(
      l,
      { title: "喬遷之喜", message: "新居有光，有風，還有給你留的一張椅子。歡迎常來坐坐。", date: "2027-03-20", from: "予安、亦晴" },
      { title: "乔迁之喜", message: "新居有光，有风，还有给你留的一张椅子。欢迎常来坐坐。", date: "2027-03-20", from: "予安、亦晴" },
      { title: "Home Sweet Home", message: "New walls, new light, and a chair that is always yours. Come by soon.", date: "2027-03-20", from: "Ian & Clara" },
    ),
  ),
  card(
    "card-opening",
    L("開業", "开业", "Grand opening"),
    [S.title, slot("name", "text", L("店名", "店名", "Shop or company"), { max: 12 }), S.message, S.date, S.time, S.place, S.from, S.photo],
    (l) =>
      pick<CardContent>(
        l,
        { title: "開幕大吉", name: "慢慢咖啡", message: "一杯咖啡的時間，認識一條街的溫度。\n開幕首週，全品項第二杯半價。", date: "2027-04-10", time: "10:00", place: "青石街 18 號" },
        { title: "开业大吉", name: "慢慢咖啡", message: "一杯咖啡的时间，认识一条街的温度。\n开业首周，全场第二杯半价。", date: "2027-04-10", time: "10:00", place: "青石街 18 号" },
        { title: "Grand Opening", name: "Slow Coffee", message: "Good coffee, no hurry. Your second cup is half price all week.", date: "2027-04-10", time: "10:00", place: "18 Bluestone Street" },
      ),
  ),
  card("card-graduation", L("畢業", "毕业", "Graduation"), [S.title, slot("name", "text", L("畢業生", "毕业生", "Graduate"), { max: 12 }), S.message, S.from, S.date, S.photo], (l) =>
    pick<CardContent>(
      l,
      { title: "畢業快樂", name: "許知夏", message: "前路遼闊，願你帶著熱愛出發，走到哪裡都閃閃發光。", from: "爸爸、媽媽", date: "2027-06-18" },
      { title: "毕业快乐", name: "许知夏", message: "前路辽阔，愿你带着热爱出发，走到哪里都闪闪发光。", from: "爸爸、妈妈", date: "2027-06-18" },
      { title: "Congratulations", name: "Summer Xu", message: "The road ahead is wide. Take what you love with you and shine wherever you go.", from: "Mum & Dad", date: "2027-06-18" },
    ),
  ),
  card("card-thank-you", L("感謝", "感谢", "Thank you"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "謝謝你", to: "給 若寧", message: "謝謝你在我最忙亂的時候，安靜地伸出手。這份心意，我一直記得。", from: "子默", date: "2026-11-26" },
      { title: "谢谢你", to: "给 若宁", message: "谢谢你在我最忙乱的时候，安静地伸出手。这份心意，我一直记得。", from: "子默", date: "2026-11-26" },
      { title: "Thank you", to: "Dear Rowan", message: "You reached out quietly when everything was loud. I will always remember that.", from: "Sam", date: "2026-11-26" },
    ),
  ),
  card("card-christmas", L("聖誕", "圣诞", "Christmas"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "聖誕快樂", message: "願這個冬天，有熱可可、有燈光，也有想見的人。", from: "樂樂 一家", date: "2026-12-25" },
      { title: "圣诞快乐", message: "愿这个冬天，有热可可、有灯光，也有想见的人。", from: "乐乐 一家", date: "2026-12-25" },
      { title: "Merry Christmas", message: "Warm lights, hot cocoa and the people you love, all in one room.", from: "From all of us", date: "2026-12-25" },
    ),
  ),
  card("card-new-year", L("新年", "新年", "New Year"), [slot("year", "number", L("年份", "年份", "Year"), { max: 4 }), S.title, S.message, S.from, S.photo], (l) =>
    pick<CardContent>(
      l,
      { year: "2027", title: "新年快樂", message: "把昨天收好，把明天過好。\n願所有的期待，都如期而至。", from: "設計部全體同仁" },
      { year: "2027", title: "新年快乐", message: "把昨天收好，把明天过好。\n愿所有的期待，都如期而至。", from: "设计部全体同事" },
      { year: "2027", title: "Happy New Year", message: "Here's to fresh pages, brave plans and good company.", from: "The design team" },
    ),
  ),
  card("card-valentine", L("情人節", "情人节", "Valentine's Day"), usual, (l) =>
    pick<CardContent>(
      l,
      { title: "情人節快樂", to: "給 你", message: "和你在一起的日子，連平凡的下午都發著光。", from: "我", date: "2027-02-14" },
      { title: "情人节快乐", to: "给 你", message: "和你在一起的日子，连平凡的下午都发着光。", from: "我", date: "2027-02-14" },
      { title: "Be my Valentine", to: "To you", message: "Even an ordinary afternoon glows when you are in it.", from: "Me", date: "2027-02-14" },
    ),
  ),
  card("card-good-morning", L("早安", "早安", "Good morning"), [S.title, S.message, S.from, S.date, S.photo], (l) =>
    pick<CardContent>(
      l,
      { title: "早安", message: "把今天，過成自己喜歡的樣子。", date: "2027-03-01" },
      { title: "早安", message: "把今天，过成自己喜欢的样子。", date: "2027-03-01" },
      { title: "Good morning", message: "Begin again, gently.", date: "2027-03-01" },
    ),
  ),
  card(
    "card-invitation",
    L("邀請函", "邀请函", "Invitation"),
    [
      S.title,
      S.to,
      slot("name", "text", L("活動名稱", "活动名称", "Event"), { max: 24 }),
      S.message,
      S.date,
      S.time,
      S.place,
      slot("from", "text", L("主辦人", "主办方", "Host"), { max: 18 }),
      slot("contact", "text", L("聯絡方式", "联系方式", "RSVP"), { max: 28 }),
      S.photo,
    ],
    (l) =>
      pick<CardContent>(
        l,
        { title: "邀請函", to: "沈清和 女士", name: "山與海之間・攝影展開幕茶會", message: "誠摯邀請您蒞臨，與我們共度一個安靜的午後。", date: "2027-04-24", time: "14:30", place: "河岸藝術中心 二樓展廳", from: "河岸藝術中心", contact: "回覆請致電 02-5550-0148" },
        { title: "邀请函", to: "沈清和 女士", name: "山与海之间・摄影展开幕茶会", message: "诚挚邀请您莅临，与我们共度一个安静的午后。", date: "2027-04-24", time: "14:30", place: "河岸艺术中心 二楼展厅", from: "河岸艺术中心", contact: "回复请致电 010-5550-0148" },
        { title: "You are invited", to: "Ms. Claire Shen", name: "Between Mountain and Sea: opening tea", message: "We would be delighted to share a quiet afternoon of photographs with you.", date: "2027-04-24", time: "14:30", place: "Riverside Arts Centre, second floor", from: "Riverside Arts Centre", contact: "RSVP 555-0148" },
      ),
  ),
  card(
    "card-award",
    L("獎狀", "奖状", "Certificate"),
    [
      S.title,
      slot("to", "text", L("得獎人", "获奖人", "Awarded to"), { max: 12 }),
      slot("award", "text", L("獎項", "奖项", "Award"), { max: 16 }),
      S.message,
      slot("from", "text", L("頒發單位", "颁发单位", "Issued by"), { max: 18 }),
      S.date,
      S.photo,
    ],
    (l) =>
      pick<CardContent>(
        l,
        { title: "獎狀", to: "林小樹 同學", award: "校內繪畫比賽 第一名", message: "參加本校春季繪畫比賽，構思新穎，用色大膽，表現優異，特頒此狀，以資鼓勵。", from: "青禾國民小學", date: "2027-05-28" },
        { title: "奖状", to: "林小树 同学", award: "校内绘画比赛 一等奖", message: "在本校春季绘画比赛中构思新颖、用色大胆，表现优异，特发此状，以资鼓励。", from: "青禾小学", date: "2027-05-28" },
        { title: "Certificate of Achievement", to: "Oliver Lin", award: "First Prize, Spring Art Contest", message: "For an original idea, fearless colour and a drawing that made the whole school smile.", from: "Greenfield Primary School", date: "2027-05-28" },
      ),
  ),
];
