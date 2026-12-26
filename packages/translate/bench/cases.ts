/**
 * What people hold in front of the camera, written for this comparison: every line in English, Traditional
 * Chinese (Taiwan), Simplified Chinese (mainland) and Japanese. Names, numbers and firms are made up.
 */
export interface Case {
  kind: "contract" | "leaflet" | "menu" | "sign" | "bank" | "label" | "letter" | "form" | "travel";
  en: string;
  hant: string;
  hans: string;
  ja: string;
}

const c = (kind: Case["kind"], en: string, hant: string, hans: string, ja: string): Case => ({ kind, en, hant, hans, ja });

export const CASES: readonly Case[] = [
  // Contracts
  c("contract", "The Tenant shall pay the Landlord a monthly rent of NT$28,500, payable in advance on or before the 5th day of each month.", "承租人每月應支付出租人租金新臺幣28,500元，並應於每月5日以前預先給付。", "承租人每月应向出租人支付租金新台币28,500元，并应于每月5日前预付。", "賃借人は賃貸人に対し、月額28,500台湾ドルの賃料を毎月5日までに前払いするものとする。"),
  c("contract", "Either party may terminate this Agreement by giving the other party at least 30 days' written notice.", "任一方得於至少30日前以書面通知他方終止本合約。", "任何一方均可提前至少30天书面通知对方终止本协议。", "いずれの当事者も、30日前までに相手方に書面で通知することにより、本契約を解除することができる。"),
  c("contract", "The deposit of $2,400 will be returned within 14 days after the lease ends, less the cost of any damage.", "押金2,400美元將於租約期滿後14日內返還，並扣除任何損害之費用。", "押金2,400美元将在租约到期后14天内退还，并扣除任何损坏的费用。", "敷金2,400ドルは、賃貸借終了後14日以内に、損害の費用を差し引いて返還される。"),
  c("contract", "If the Buyer fails to pay any amount when due, interest shall accrue at a rate of 1.5% per month.", "買方如未於到期時支付任何款項，應按每月1.5%計算利息。", "买方如未按期支付任何款项，应按每月1.5%的利率计算利息。", "買主が期日までに代金を支払わない場合、月1.5%の利率で利息が発生する。"),
  c("contract", "This Agreement shall be governed by the laws of Taiwan, and the Taipei District Court shall have jurisdiction.", "本合約以臺灣法律為準據法，並以臺北地方法院為管轄法院。", "本协议受台湾法律管辖，由台北地方法院管辖。", "本契約は台湾の法律に準拠し、台北地方法院を管轄裁判所とする。"),
  c("contract", "Neither party shall disclose confidential information to any third party without prior written consent.", "未經事前書面同意，任何一方不得向第三人揭露機密資訊。", "未经事先书面同意，任何一方不得向第三方披露保密信息。", "いずれの当事者も、事前の書面による同意なしに、秘密情報を第三者に開示してはならない。"),
  c("contract", "The warranty period is 24 months from the date of delivery.", "保固期間為自交付日起24個月。", "保修期为自交付之日起24个月。", "保証期間は納品日から24か月とする。"),
  // Medicine
  c("leaflet", "Take one tablet twice a day after meals.", "每日兩次，每次一錠，飯後服用。", "每日两次，每次一片，饭后服用。", "1日2回、1回1錠を食後に服用してください。"),
  c("leaflet", "Do not take more than 4 tablets in 24 hours.", "24小時內請勿服用超過4錠。", "24小时内服用不得超过4片。", "24時間以内に4錠を超えて服用しないでください。"),
  c("leaflet", "Do not use this medicine if you are allergic to aspirin or have a stomach ulcer.", "如果您對阿斯匹靈過敏或患有胃潰瘍，請勿使用本藥。", "如果您对阿司匹林过敏或患有胃溃疡，请勿使用本药。", "アスピリンにアレルギーのある方、胃潰瘍のある方は、この薬を使用しないでください。"),
  c("leaflet", "Children aged 6 to 12 years: 5 ml every 8 hours.", "6至12歲兒童：每8小時5毫升。", "6至12岁儿童：每8小时5毫升。", "6～12歳の小児：8時間ごとに5 ml。"),
  c("leaflet", "If symptoms persist for more than 3 days, consult your doctor.", "若症狀持續超過3天，請諮詢醫師。", "如症状持续超过3天，请咨询医生。", "症状が3日以上続く場合は、医師に相談してください。"),
  c("leaflet", "Side effects may include drowsiness, nausea and headache.", "副作用可能包括嗜睡、噁心和頭痛。", "副作用可能包括嗜睡、恶心和头痛。", "副作用として、眠気、吐き気、頭痛が現れることがあります。"),
  c("leaflet", "Store below 25°C, away from light and moisture. Keep out of the reach of children.", "請存放於25°C以下，避免光線與潮濕。請置於兒童無法取得之處。", "请在25°C以下避光、防潮保存。请放在儿童接触不到的地方。", "25°C以下で、光と湿気を避けて保管してください。子供の手の届かないところに保管してください。"),
  c("leaflet", "Ask your doctor before use if you are pregnant or breast-feeding.", "懷孕或哺乳期間，使用前請先詢問醫師。", "怀孕或哺乳期间，使用前请咨询医生。", "妊娠中または授乳中の方は、使用前に医師に相談してください。"),
  // Menus
  c("menu", "Grilled salmon with lemon butter sauce", "檸檬奶油醬烤鮭魚", "柠檬黄油酱烤三文鱼", "サーモンのグリル レモンバターソース"),
  c("menu", "Braised beef noodle soup", "紅燒牛肉麵", "红烧牛肉面", "牛肉の醤油煮込み麺"),
  c("menu", "Stir-fried seasonal vegetables with garlic", "蒜炒時蔬", "蒜蓉炒时蔬", "季節野菜のにんにく炒め"),
  c("menu", "Steamed pork dumplings (10 pieces)", "小籠包（10個）", "小笼包（10个）", "小籠包（10個）"),
  c("menu", "Iced lemon tea, less sugar", "冰檸檬紅茶（少糖）", "冰柠檬茶（少糖）", "アイスレモンティー（甘さ控えめ）"),
  c("menu", "A 10% service charge will be added to your bill.", "本店加收10%服務費。", "本店加收10%服务费。", "10%のサービス料を別途いただきます。"),
  c("menu", "Please tell our staff about any food allergies before ordering.", "點餐前請告知服務人員您對哪些食物過敏。", "点餐前请告知服务员您对哪些食物过敏。", "食物アレルギーのある方は、ご注文の前にスタッフにお知らせください。"),
  c("menu", "Today's special: seafood risotto", "今日特餐：海鮮燉飯", "今日特餐：海鲜烩饭", "本日のおすすめ：シーフードリゾット"),
  // Signs
  c("sign", "No parking at any time. Vehicles will be towed at owner's expense.", "全天禁止停車，違者拖吊，費用由車主負擔。", "全天禁止停车，违者拖走，费用由车主承担。", "終日駐車禁止。違反車両は所有者の負担でレッカー移動します。"),
  c("sign", "Caution: wet floor", "小心地滑", "小心地滑", "足元注意　床が濡れています"),
  c("sign", "Emergency exit only. Alarm will sound.", "僅供緊急逃生使用，開啟時警報會響。", "仅供紧急出口使用，开启时警报会响。", "非常口専用。開けると警報が鳴ります。"),
  c("sign", "Please take a number and wait to be called.", "請抽號碼牌並等候叫號。", "请取号并等候叫号。", "番号札を取ってお待ちください。"),
  c("sign", "Closed on Mondays and public holidays", "週一及國定假日公休", "周一及法定节假日休息", "月曜日と祝日は休業"),
  c("sign", "Do not enter. Authorized personnel only.", "非工作人員請勿進入。", "非工作人员禁止入内。", "関係者以外立入禁止"),
  c("sign", "Mind the gap between the train and the platform.", "請注意列車與月台間的空隙。", "请注意列车与站台之间的空隙。", "電車とホームの間が空いているところがありますので、ご注意ください。"),
  c("sign", "Push to open", "推", "推", "押す"),
  // Banks
  c("bank", "The interest rate on your savings account ending in 4821 will change from 1.25% to 1.10% with effect from 1 March 2025.", "您末四碼4821的儲蓄帳戶利率將自2025年3月1日起由1.25%調整為1.10%。", "您尾号4821的储蓄账户利率将自2025年3月1日起由1.25%调整为1.10%。", "お客様の末尾4821の普通預金口座の金利は、2025年3月1日より1.25%から1.10%に変更されます。"),
  c("bank", "Your minimum payment of $135.00 is due on April 18, 2025.", "您的最低應繳金額135.00美元，繳款期限為2025年4月18日。", "您的最低还款额135.00美元，还款期限为2025年4月18日。", "最低お支払い額135.00ドルのお支払期限は2025年4月18日です。"),
  c("bank", "If you do not recognise this transaction, please call us immediately on 0800 123 4567.", "如果您不認得這筆交易，請立即致電0800 123 4567與我們聯絡。", "如果您不认识这笔交易，请立即致电0800 123 4567与我们联系。", "この取引に心当たりがない場合は、すぐに0800 123 4567までお電話ください。"),
  c("bank", "Your loan application of NT$1,200,000 has been approved.", "您申請的新臺幣1,200,000元貸款已核准。", "您申请的新台币1,200,000元贷款已获批准。", "お申し込みいただいた1,200,000台湾ドルの融資が承認されました。"),
  c("bank", "We will never ask you for your password or one-time code.", "我們絕不會要求您提供密碼或一次性驗證碼。", "我们绝不会要求您提供密码或一次性验证码。", "当行がパスワードやワンタイムコードをお尋ねすることは決してありません。"),
  c("bank", "A late fee of $25 was charged to your account.", "您的帳戶已被收取25美元的滯納金。", "您的账户已被收取25美元的滞纳金。", "お客様の口座に25ドルの延滞料が請求されました。"),
  // Labels
  c("label", "Contains: wheat, milk, soy. May contain traces of nuts.", "本產品含有小麥、牛奶、大豆，可能含有微量堅果。", "本产品含有小麦、牛奶、大豆，可能含有微量坚果。", "小麦、乳、大豆を含む。ナッツが微量に含まれる場合があります。"),
  c("label", "Best before: see bottom of can", "有效日期：標示於罐底", "保质期：见罐底", "賞味期限：缶底に記載"),
  c("label", "Hand wash cold. Do not bleach. Lay flat to dry.", "冷水手洗，不可漂白，平放晾乾。", "冷水手洗，不可漂白，平铺晾干。", "冷水で手洗い。漂白剤は使用不可。平干しにしてください。"),
  c("label", "Net weight 500 g", "淨重500公克", "净重500克", "内容量 500 g"),
  c("label", "Made in Taiwan", "臺灣製造", "台湾制造", "台湾製"),
  c("label", "Keep refrigerated after opening and consume within 3 days.", "開封後請冷藏，並於3天內食用完畢。", "开封后请冷藏，并在3天内食用完毕。", "開封後は冷蔵し、3日以内にお召し上がりください。"),
  c("label", "Warning: flammable. Keep away from heat and open flames.", "警告：易燃。請遠離熱源及明火。", "警告：易燃。请远离热源和明火。", "警告：可燃性。熱や火気から遠ざけてください。"),
  // Letters
  c("letter", "Thank you for your interest in the position. We are pleased to invite you to an interview on Tuesday, 14 May at 10:30 a.m.", "感謝您對此職位的興趣。我們很高興邀請您於5月14日星期二上午10時30分前來面試。", "感谢您对该职位的关注。我们很高兴邀请您于5月14日星期二上午10:30参加面试。", "本職にご関心をお寄せいただきありがとうございます。5月14日（火）午前10時30分の面接にご案内いたします。"),
  c("letter", "Your parcel could not be delivered because nobody was home.", "因無人在家，您的包裹未能送達。", "因家中无人，您的包裹未能送达。", "ご不在のため、お荷物をお届けできませんでした。"),
  c("letter", "Please bring this letter and your passport with you to the appointment.", "赴約時請攜帶本信函及您的護照。", "赴约时请携带本信函和您的护照。", "ご来所の際は、この手紙とパスポートをお持ちください。"),
  c("letter", "We are sorry to inform you that your application was not successful.", "很遺憾通知您，您的申請未獲通過。", "很遗憾地通知您，您的申请未获通过。", "誠に残念ながら、お申し込みは不採用となりました。"),
  c("letter", "The school will be closed from 23 December to 6 January for the winter holidays.", "學校將於12月23日至1月6日因寒假停課。", "学校将于12月23日至1月6日因寒假停课。", "学校は冬休みのため、12月23日から1月6日まで休校となります。"),
  // Forms
  c("form", "Total amount due", "應付總額", "应付总额", "ご請求金額合計"),
  c("form", "Date of birth", "出生日期", "出生日期", "生年月日"),
  c("form", "Please print clearly in block letters.", "請以正楷清楚填寫。", "请用正楷清楚填写。", "楷書ではっきりとご記入ください。"),
  c("form", "I hereby declare that the information given above is true and correct.", "本人特此聲明，以上所填資料均屬真實無誤。", "本人特此声明，以上所填信息真实无误。", "上記の記載内容は真実かつ正確であることを宣言します。"),
  c("form", "Signature of applicant", "申請人簽名", "申请人签名", "申請者署名"),
  // Travel
  c("travel", "Boarding closes 20 minutes before departure.", "登機門將於起飛前20分鐘關閉。", "登机口将于起飞前20分钟关闭。", "搭乗手続きは出発の20分前に締め切ります。"),
  c("travel", "Check-out is at 11:00 a.m. Late check-out costs $40.", "退房時間為上午11:00，延遲退房須加收40美元。", "退房时间为上午11:00，延迟退房需加收40美元。", "チェックアウトは午前11時です。レイトチェックアウトは40ドルです。"),
  c("travel", "This ticket is valid for one journey on the day of issue only.", "本票券僅限發售當日單程使用。", "本票仅限发售当日单程使用。", "この乗車券は発行当日限り、1回の乗車に有効です。"),
];

/**
 * Written after the rules and the set phrases, to see what a page looks like that nobody has seen before. Four
 * mistakes they showed were repaired (README.md); no phrase was added for them.
 */
export const UNSEEN: readonly Case[] = [
  c("contract", "The Contractor shall complete the kitchen renovation by 15 August 2026 and remove all construction waste at its own expense.", "承攬人應於2026年8月15日前完成廚房整修，並自費清除所有施工廢棄物。", "承包人应于2026年8月15日前完成厨房装修，并自费清除所有施工垃圾。", "請負人は2026年8月15日までに台所の改修を完了し、工事廃棄物をすべて自己の費用で撤去するものとする。"),
  c("contract", "The Employee is entitled to 14 days of paid leave per year, which cannot be carried over to the following year.", "受僱人每年享有14天有薪休假，未休完者不得延至次年使用。", "员工每年享有14天带薪休假，未休完的不得转至下一年。", "従業員には年間14日の有給休暇が与えられ、翌年への繰り越しはできない。"),
  c("contract", "If either party breaches this contract, it shall compensate the other party for all losses suffered.", "任一方違反本契約者，應賠償他方因此所受之一切損失。", "任何一方违反本合同的，应赔偿对方因此遭受的一切损失。", "いずれかの当事者が本契約に違反した場合、相手方が被ったすべての損害を賠償するものとする。"),
  c("leaflet", "Do not drive or operate machinery after taking this medicine, as it may cause dizziness.", "本藥可能引起頭暈，服藥後請勿開車或操作機械。", "本药可能引起头晕，服药后请勿驾驶或操作机器。", "めまいを起こすことがありますので、服用後は車の運転や機械の操作をしないでください。"),
  c("leaflet", "If you miss a dose, take it as soon as you remember, but do not take two doses at the same time.", "若忘記服藥，請於想起時立即服用，但不可一次服用兩倍劑量。", "如果忘记服药，请在想起时立即服用，但不要同时服用两次的剂量。", "飲み忘れた場合は、気づいたときにすぐ服用してください。ただし、2回分を一度に服用しないでください。"),
  c("leaflet", "Keep the bottle tightly closed and out of the reach of children.", "請將瓶蓋旋緊，並放在兒童拿不到的地方。", "请将瓶盖拧紧，并放在儿童接触不到的地方。", "瓶のふたをしっかり閉め、子どもの手の届かない所に保管してください。"),
  c("menu", "Slow-cooked beef cheek with red wine sauce and mashed potatoes", "慢燉牛頰肉佐紅酒醬及馬鈴薯泥", "慢炖牛颊肉配红酒汁和土豆泥", "牛ほほ肉の赤ワイン煮込み マッシュポテト添え"),
  c("menu", "Pan-fried scallion pancake with egg and cheese", "起司蛋蔥油餅", "芝士鸡蛋葱油饼", "ねぎ入りパイ 卵とチーズ"),
  c("menu", "All set meals come with soup, salad and a drink of your choice.", "所有套餐皆附湯、沙拉及飲料一杯，飲料可任選。", "所有套餐均附汤、沙拉和一杯任选饮料。", "すべてのセットにスープ、サラダ、お好みのドリンクが付きます。"),
  c("sign", "Bicycles left here will be removed without notice.", "此處停放之自行車將逕行移置，不另通知。", "停放在此处的自行车将被移走，恕不另行通知。", "ここに放置された自転車は予告なく撤去します。"),
  c("sign", "This lift is out of order. Please use the stairs on your left.", "本電梯故障，請使用左側樓梯。", "本电梯故障，请使用左侧楼梯。", "このエレベーターは故障中です。左側の階段をご利用ください。"),
  c("sign", "Beware of falling rocks after heavy rain.", "大雨過後，請小心落石。", "大雨过后，请小心落石。", "大雨の後は落石にご注意ください。"),
  c("bank", "We noticed an unusual login to your account on 9 May 2026 at 11:42 p.m. If this was not you, change your password immediately.", "我們發現您的帳戶於2026年5月9日晚上11:42有異常登入。若非您本人，請立即變更密碼。", "我们发现您的账户于2026年5月9日晚上11:42有异常登录。如非您本人操作，请立即更改密码。", "2026年5月9日午後11時42分に、お客様の口座への通常とは異なるログインがありました。お心当たりがない場合は、すぐにパスワードを変更してください。"),
  c("bank", "Your loan application for $35,000 has been approved at a fixed interest rate of 4.75% for 60 months.", "您申請的35,000美元貸款已獲核准，固定利率4.75%，為期60個月。", "您申请的35,000美元贷款已获批准，固定利率为4.75%，期限60个月。", "35,000ドルのローンのお申し込みが承認されました。固定金利4.75%、期間は60か月です。"),
  c("bank", "Foreign currency transactions are subject to a fee of 1.5% of the transaction amount.", "外幣交易將收取交易金額1.5%的手續費。", "外币交易将收取交易金额1.5%的手续费。", "外貨取引には、取引金額の1.5%の手数料がかかります。"),
  c("letter", "Thank you for your interest in the position. Unfortunately, we have decided to move forward with another candidate.", "感謝您對本職缺感興趣。很遺憾，我們已決定錄取其他應徵者。", "感谢您对该职位感兴趣。很遗憾，我们已决定录用其他候选人。", "本ポジションにご関心をお寄せいただき、ありがとうございます。残念ながら、他の候補者の方で選考を進めることになりました。"),
  c("letter", "Please bring your ID card and the original receipt when you collect the parcel.", "領取包裹時，請攜帶身分證及收據正本。", "领取包裹时，请携带身份证和收据原件。", "荷物をお受け取りの際は、身分証明書と領収書の原本をお持ちください。"),
  c("letter", "The school trip on 24 October has been postponed because of the typhoon. A new date will be announced next week.", "10月24日的校外教學因颱風延期，新日期將於下週公布。", "10月24日的校外活动因台风延期，新的日期将于下周公布。", "10月24日の遠足は台風のため延期になりました。新しい日程は来週お知らせします。"),
  c("label", "Wash separately in cold water, do not bleach, and dry in the shade.", "請以冷水單獨洗滌，不可漂白，並置於陰涼處晾乾。", "请用冷水单独洗涤，不可漂白，并在阴凉处晾干。", "冷水で単独で洗い、漂白せず、陰干ししてください。"),
  c("label", "Contains milk and soy. May contain traces of nuts.", "含有牛奶及大豆，可能含有微量堅果。", "含有牛奶和大豆，可能含有微量坚果。", "乳成分・大豆を含みます。微量のナッツが含まれる場合があります。"),
  c("travel", "Passengers must be at the gate at least 20 minutes before departure.", "旅客須於起飛前至少20分鐘抵達登機門。", "旅客须在起飞前至少20分钟到达登机口。", "ご搭乗のお客様は、出発の20分前までに搭乗口へお越しください。"),
  c("travel", "The last train to the airport leaves at 11:15 p.m. from platform 3.", "開往機場的末班車於晚上11:15從第3月台發車。", "开往机场的末班车于晚上11:15从3号站台发车。", "空港行きの最終列車は、午後11時15分に3番線から発車します。"),
  c("form", "Please attach a copy of your passport and a recent photograph.", "請檢附護照影本及近期照片一張。", "请附上护照复印件和近期照片一张。", "パスポートのコピーと最近の写真を添付してください。"),
  c("form", "Have you been admitted to hospital in the past five years? If so, please give details.", "過去五年內您是否曾住院？若有，請詳細說明。", "过去五年内您是否曾住院？如有，请详细说明。", "過去5年間に入院したことがありますか。ある場合は、詳細をご記入ください。"),
];
