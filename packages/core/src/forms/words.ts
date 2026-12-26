/**
 * What forms call things, in the ten languages of the product. Phrases are separated by "|"; a "?" behind one
 * marks a word that says little by itself ("name", "address", "date"): it only counts when nothing unknown
 * stands beside it, because "name of the bank" is not the name of the person.
 */
import type { Locale } from "@freedomscan/schema";
import type { Asked } from "./types.ts";

type Words = Partial<Record<Asked, string>>;

export const ASKS: Record<Locale, Words> = {
  en: {
    name: "full name|name?|name in full|full legal name|legal name|printed name|print name|name printed|first and last name|first last name|last name first name|last first|last first middle|name last first|name last first middle|name last first mi|first name last name|given and family name|surname and given names|surname and first name|name and surname|names?|title and full name",
    familyName: "last name|family name|surname|sur name|lastname|familyname|lname|last?",
    givenName: "first name|given name|given names|forename|forenames|christian name|firstname|givenname|fname|first names|first?|given?",
    middleName: "middle name|middle names|middlename|mname|other given names|second name|middle?",
    middleInitial: "middle initial|m i|mi?|initial?",
    latinName: "name in english|english name|name in latin letters|name as in passport|name as on passport|name as shown in passport|name as it appears on passport|name as in the passport|name as shown on passport|passport name|romanized name|name in pinyin",
    formerName: "maiden name|former name|former names|other names|other names used|previous name|previous names|birth name|name at birth|nickname|alias|preferred name|also known as|other last names|other last names used|nee",
    title: "salutation|title?|courtesy title|prefix?",
    sex: "sex|gender",
    birthDate: "date of birth|birth date|birthdate|dob|d o b|birthday|born on|born|birth?|dateofbirth",
    age: "age?|age in years|age last birthday",
    birthPlace: "place of birth|birthplace|birth place|city of birth|town of birth|town or city of birth|city or town of birth|city town of birth|place and country of birth|country of birth|city and country of birth|born in",
    nationality: "nationality|citizenship|country of citizenship|citizen of|nationality citizenship|country of nationality|nationalities",
    address: "address?|home address|residential address|current address|permanent address|mailing address|postal address|correspondence address|full address|complete address|residence address|address of residence|permanent residence address|living address|place of residence|usual residential address|addr?",
    street: "street|street address|street name|street and number|number and street|street number and name|address line 1|address 1|address1|addr1|addr 1|line 1?|address number street and apt or suite no|address number street|house number and street|street and house number",
    houseNumber: "house number|house no|house nr|building number|street number|street no",
    unit: "apt|apartment|apt no|apartment number|unit number|unit no|suite no|apt suite|apt ste flr|apt unit|apt ste|suite?|unit?|flat?|flat number|address line 2|address 2|address2|addr2|addr 2|line 2?",
    district: "district|suburb",
    city: "city|town|city or town|city town|town city|town or city|municipality",
    state: "state|state province|state or province|province|province or state|prefecture|state code|county?|region?",
    postalCode: "zip|zip code|zipcode|postal code|postcode|post code|zip postal code|postal zip code|zip or postal code|postal or zip code|postalcode",
    cityLine: "city state zip|city state and zip|city state and zip code|city state zip code|city town state zip|city town state zip code|city or town state and zip code|city or town state zip|city or town state or province country and zip or foreign postal code|postcode and city|postal code and city|zip city|city and postcode|city and state|city state",
    country: "country?|country of residence|country name|country region|country or region",
    phone: "phone|telephone|phone number|telephone number|phone no|telephone no|tel|tel no|contact number|contact phone|contact phone number|contact telephone number|daytime phone|daytime telephone|daytime phone number|daytime telephone number|day phone|evening phone|primary phone|preferred phone|best phone number|phonenumber|contact no",
    mobile: "mobile|mobile phone|mobile phone number|mobile number|mobile no|mobile telephone number|cell|cell phone|cell phone number|cellphone|cell number|cellular|cellular phone",
    homePhone: "home phone|home phone number|home telephone|home telephone number|residence phone|landline|home tel|homephone",
    workPhone: "work phone|work phone number|work telephone|business phone|business telephone|office phone|office telephone|work tel|office tel|workphone|extension|ext",
    fax: "fax|fax number|fax no|facsimile",
    email: "email|e mail|email address|e mail address|emailaddress|electronic mail|mail?",
    idNumber: "id number|id no|id card number|id card no|identity card number|identity card no|identity number|identity no|national id|national id number|national id no|national identification number|identification number|identification no|identity document number|identity document no|personal id number|personal identification number|social security number|social security no|ssn|ss number|ssn or itin|social security|id?",
    passportNumber: "passport number|passport no|passport|passport nr|passportnumber|passport document number",
    passportExpiry: "passport expiry|passport expiry date|passport expiration date|passport expiration|passport valid until|expiry date of passport|expiration date of passport|date of expiry of passport|passport date of expiry|passport expires",
    passportIssueDate: "passport issue date|passport date of issue|date of issue of passport|issue date of passport|passport issued on",
    licenseNumber: "driver license number|drivers license number|driver s license number|driver license no|driver s license no|drivers license no|driver license|driver s license|drivers license|driving licence number|driving licence no|driving licence|driving license number|driving license|dl number|dl no|licence number?|license number?|driver s licence number",
    licenseExpiry: "driver license expiration date|driver s license expiration date|license expiration date|licence expiry date|driving licence expiry date|license expiry date|license expiration",
    expiry: "expiry date?|expiration date?|date of expiry?|date of expiration?|expires?|valid until?|expiry?|expiration?|valid through?|valid thru?|exp date?",
    issueDate: "date of issue?|issue date?|issued on?|issued?|date issued?",
    employer: "employer|name of employer|employer name|employer s name|current employer|present employer|place of work|workplace|company name|name of company|employed by|company|name of employer company",
    occupation: "occupation|profession|job title|current occupation|present occupation|job|position?|occupation or profession|occupation profession",
    today: "date?|today s date|todays date|date signed|date of application|application date|signature date|date of signature|signed on|date completed|dated?|date of signing|date today|completion date|date of request|request date",
    signature: "signature|sign here|sign|signed|signed by|signatures|initials here",
    relationship: "relationship|relation|relationship to you|relationship to patient|relationship to applicant|relation to patient|relationship to student|relationship to child",
  },
  "zh-Hant": {
    name: "姓名|全名|本名|姓名全稱|名字?|中文姓名|中文名字|中文名|戶名|戶名姓名|姓名簽名",
    familyName: "姓|姓氏|中文姓|中文姓氏",
    givenName: "名|名字?|中文名字",
    latinName: "英文姓名|英文名字|英文名|英文全名|護照英文姓名|護照英文名字|護照英文名|護照姓名|護照上姓名|拼音|羅馬拼音|姓名拼音|外文姓名|護照上的英文姓名|英文拼音",
    latinFamilyName: "英文姓|英文姓氏|外文姓|護照英文姓",
    formerName: "曾用名|曾用姓名|別名|原名|舊姓名|舊姓|更改前姓名|原姓名|原住民族傳統姓名|暱稱|綽號|別稱",
    title: "稱謂|尊稱",
    sex: "性別|性别",
    birthDate: "出生日期|出生年月日|生日|出生年月|出生日|出生|生年月日|出生年",
    age: "年齡|年歲|歲數|足歲|實歲|歲",
    birthPlace: "出生地|出生地點|出生城市|出生國家|出生地國家|出生國",
    nationality: "國籍|國別|國籍地區|國家地區|國籍或地區|國籍別",
    address: "地址|住址|通訊地址|通訊處|聯絡地址|連絡地址|戶籍地址|戶籍住址|戶籍所在地|戶籍|居住地址|居住地|現居地址|現居地|現住地址|現居住地址|現住址|現在住址|永久地址|住所|居所|居留地址|郵寄地址|住宅地址|住家地址|家庭地址|家庭住址|送貨地址|寄送地址|目前住址|目前地址|聯絡住址|通信地址|詳細地址|來臺住址|來臺地址|在臺地址|在臺住址",
    street: "街道|街道地址|路街|路名|街路|路街門牌",
    houseNumber: "門牌|門牌號碼",
    district: "鄉鎮市區|鄉鎮區|市區鄉鎮|區域|行政區|鄉鎮市",
    city: "縣市|城市|市縣|居住城市|居住縣市",
    state: "州省|省份|省|州|州別|省州",
    postalCode: "郵遞區號|郵區|郵政編碼|郵編|郵遞區碼",
    country: "國家?|居住國家|居住國|所在國家|國名?",
    phone: "電話|聯絡電話|連絡電話|電話號碼|聯絡電話號碼|聯絡方式|連絡方式|聯繫電話|聯繫方式|日間電話|日間聯絡電話|夜間電話|夜間聯絡電話|電話日|電話夜",
    mobile: "手機|手機號碼|行動電話|行動電話號碼|手機電話|行動|手提電話|流動電話|手機門號|行動號碼",
    homePhone: "住家電話|住宅電話|家用電話|市話|市內電話|室內電話|固定電話|宅電|家裡電話|家中電話|電話宅|電話家|電話住家|電話住宅|住家市話",
    workPhone: "公司電話|辦公電話|辦公室電話|電話公|電話公司|單位電話|分機|辦公處電話|工作電話",
    fax: "傳真|傳真號碼|傳真電話",
    email: "電子郵件|電子信箱|電子郵件信箱|電子郵箱|電郵|電郵地址|電子郵件地址|信箱|郵箱|電子信箱地址|電子郵件帳號",
    idNumber: "身分證字號|身分證號碼|身分證號|身份證字號|身份證號碼|身份證號|國民身分證統一編號|國民身分證字號|身分證統一編號|身分證統編|身分證明文件號碼|身分證|身份證|身分證明號碼|統一證號|居留證號碼|居留證統一證號|身分證字號統一證號|身分證統一證號|國民身分證|香港身份證號碼|證件號碼|證件字號|證號|身分證字號居留證號碼|身分證或居留證號碼|統一編號?",
    passportNumber: "護照號碼|護照號|護照|護照編號",
    passportExpiry: "護照有效期限|護照有效期|護照效期|護照到期日|護照有效日期|護照有效期至|護照截止日期|護照效期截止日|護照到期日期",
    passportIssueDate: "護照發照日期|護照核發日期|護照簽發日期|護照發照日|護照發行日期",
    licenseNumber: "駕照號碼|駕駛執照號碼|駕照|駕駛執照|駕照字號|駕駛執照字號|駕照管轄編號",
    licenseExpiry: "駕照有效期限|駕照有效日期|駕照到期日|駕照有效期",
    expiry: "有效期限?|有效期至?|有效期?|到期日?|到期日期?|效期?|有效日期?|截止日期?|效期截止日?",
    issueDate: "發照日期?|發證日期?|核發日期?|簽發日期?|發行日期?",
    employer: "服務單位|工作單位|任職單位|任職公司|服務公司|就職公司|就業單位|公司名稱|服務機關|任職機構|服務機構|雇主|雇主名稱|公司|目前任職公司|現職公司|服務處所|公司行號|服務單位名稱|現職單位|任職機關|就業公司|現任職公司",
    occupation: "職業|職稱|職務|目前職業|現職|行業職業|工作職稱",
    today: "日期?|填表日期|填寫日期|申請日期|申請日|填表日|簽署日期|簽名日期|簽章日期|立書日期|申請時間|填單日期|填報日期|製表日期|簽約日期|立同意書日期|今日日期|報名日期|登記日期",
    signature: "簽名|簽章|簽署|簽名蓋章|簽名或蓋章|蓋章|親簽|簽字|親筆簽名|署名|簽名處|簽名欄|用印|蓋印|正楷簽名",
    relationship: "關係|與申請人關係|與本人關係|與本人之關係|與病人關係|與病患關係|與學生關係|與患者關係|與申請人之關係|親屬關係|與被保險人關係",
  },
  "zh-Hans": {
    name: "姓名|全名|本名|名字?|中文姓名|中文名字|中文名|户名|真实姓名",
    familyName: "姓|姓氏|中文姓",
    givenName: "名|名字?",
    latinName: "英文姓名|英文名字|英文名|英文全名|护照英文姓名|护照姓名|拼音|姓名拼音|拼音姓名|外文姓名|汉语拼音|护照上的姓名",
    latinFamilyName: "英文姓|英文姓氏|外文姓|拼音姓|姓拼音",
    latinGivenName: "拼音名|名拼音",
    formerName: "曾用名|别名|原名|曾用姓名|昵称",
    title: "称谓|尊称",
    sex: "性别|性別",
    birthDate: "出生日期|出生年月日|生日|出生年月|出生日|出生",
    age: "年龄|周岁|年纪|岁",
    birthPlace: "出生地|出生地点|出生城市|出生国家",
    nationality: "国籍|国籍地区|国别|国家地区|国籍或地区",
    address: "地址|住址|通讯地址|通信地址|联系地址|户籍地址|户籍所在地|户口所在地|户籍|居住地址|居住地|现居地址|现住地址|现居住地址|现住址|现居住地|家庭住址|家庭地址|常住地址|经常居住地|永久地址|住所|居所|邮寄地址|收货地址|住宅地址|详细地址|目前住址|联络地址|在华地址|境内住址",
    street: "街道|街道地址|路名",
    houseNumber: "门牌|门牌号|门牌号码",
    district: "区县|县区|行政区",
    city: "城市|市|县市|居住城市|所在城市",
    state: "省|省份|省市|州|省自治区|省市自治区|州省",
    postalCode: "邮政编码|邮编|邮码",
    country: "国家?|居住国家|居住国|所在国家|国名?",
    phone: "电话|联系电话|电话号码|联系方式|联络电话|日间电话|联系人电话号码",
    mobile: "手机|手机号码|手机号|移动电话|移动电话号码|联系手机|手机电话|本人手机",
    homePhone: "住宅电话|家庭电话|固定电话|家用电话|座机|宅电|住宅固定电话",
    workPhone: "单位电话|公司电话|办公电话|办公室电话|工作电话|分机",
    fax: "传真|传真号码|传真号",
    email: "电子邮件|电子邮箱|邮箱|邮箱地址|电邮|电子邮件地址|电子信箱|电子邮箱地址",
    idNumber: "身份证号码|身份证号|公民身份号码|居民身份证号码|居民身份证号|身份证|身份证件号码|身份证件号|证件号码|证件号|身份号码|有效身份证件号码|有效证件号码|身份证明号码",
    passportNumber: "护照号码|护照号|护照|护照编号",
    passportExpiry: "护照有效期|护照有效期至|护照有效期限|护照到期日|护照有效期截止日期|护照截止日期|护照有效日期",
    passportIssueDate: "护照签发日期|护照发证日期",
    licenseNumber: "驾驶证号|驾驶证号码|驾照号码|驾照号|驾驶证|驾驶证件号码",
    licenseExpiry: "驾驶证有效期|驾驶证有效期限|驾照有效期",
    expiry: "有效期?|有效期至?|有效期限?|到期日?|到期日期?|截止日期?|有效日期?|证件有效期?|证件有效期限?",
    issueDate: "签发日期?|发证日期?|颁发日期?|核发日期?",
    employer: "工作单位|服务单位|任职单位|单位名称|公司名称|任职公司|就职公司|现工作单位|雇主|单位|公司|工作单位名称|所在单位|就业单位",
    occupation: "职业|职务|职称|职位|现任职务|从事职业",
    today: "日期?|填表日期|填写日期|申请日期|申请日|签字日期|签署日期|签名日期|填报日期|登记日期|填表时间|申请时间|报名日期",
    signature: "签名|签字|签章|签署|签字盖章|签名盖章|盖章|本人签名|本人签字|署名|签名处|手写签名|亲笔签名",
    relationship: "关系|与申请人关系|与本人关系|与患者关系|与学生关系|与病人关系|与申请人的关系|与患者的关系",
  },
  ja: {
    name: "氏名|お名前|名前|姓名|申込者氏名|フルネーム|氏名漢字|氏名署名",
    familyName: "姓|姓漢字|名字|氏?",
    givenName: "名|名漢字",
    latinName: "ローマ字|ローマ字氏名|氏名ローマ字|英字氏名|氏名英字|アルファベット氏名|英文氏名|パスポート表記|旅券記載氏名|ローマ字表記|英字",
    formerName: "旧姓|旧氏名|旧氏|通称名|通称|変更前氏名",
    nameReading: "フリガナ|ふりがな|カナ氏名|氏名カナ|カナ|セイ|メイ|せい|めい|氏名フリガナ|氏名ふりがな|お名前フリガナ|シメイ",
    title: "敬称",
    sex: "性別",
    birthDate: "生年月日|誕生日|出生年月日|生年月日年齢",
    age: "年齢|満年齢|満|歳|才",
    birthPlace: "出生地|出身地",
    nationality: "国籍|国籍地域|国籍等",
    address: "住所|現住所|ご住所|自宅住所|連絡先住所|お届け先住所|送付先住所|郵送先住所|居住地|居所|住所地|日本での連絡先住所|住所又は居所|住民票の住所",
    street: "番地|丁目番地|町名番地|丁目番地号|町名番地等|番地等",
    unit: "建物名|マンション名|建物名部屋番号|アパートマンション名|建物名号室|部屋番号|方書",
    city: "市区町村|市町村|市区郡|市区町村名|都市名",
    state: "都道府県|都道府県名",
    postalCode: "郵便番号|〒",
    country: "国名?|国?|居住国",
    phone: "電話番号|電話|連絡先電話番号|連絡先?|日中連絡先|お電話番号|日中の連絡先|昼間の連絡先|連絡先電話|日中連絡のとれる電話番号",
    mobile: "携帯電話|携帯電話番号|携帯番号|携帯|携帯電話等",
    homePhone: "自宅電話|自宅電話番号|固定電話|固定電話番号|自宅",
    workPhone: "勤務先電話|勤務先電話番号|会社電話|会社電話番号|内線",
    fax: "ファックス|ファクス|ファックス番号",
    email: "メールアドレス|電子メール|電子メールアドレス|メール|イーメール|電子メール番地|eメール|eメールアドレス",
    idNumber: "個人番号|マイナンバー|個人番号マイナンバー|在留カード番号|身分証明書番号|身分証番号",
    passportNumber: "旅券番号|パスポート番号|パスポート|旅券",
    passportExpiry: "旅券有効期限|パスポート有効期限|旅券有効期間満了日",
    passportIssueDate: "旅券発行年月日|旅券発行日",
    licenseNumber: "運転免許証番号|免許証番号|運転免許番号|運転免許証|免許証の番号",
    licenseExpiry: "免許証有効期限|運転免許証有効期限",
    expiry: "有効期限?|有効期間満了日?|満了日?|有効期間?",
    issueDate: "発行年月日?|交付年月日?|発行日?|交付日?",
    employer: "勤務先|勤務先名|勤務先名称|会社名|お勤め先|勤め先|就業先|勤務先会社名|雇用主",
    occupation: "職業|ご職業|職種|役職|現在の職業",
    today: "記入日|申請日|申込日|提出日|届出日|記入年月日|申請年月日|申込年月日|届出年月日|日付?|年月日?|作成日|署名日|提出年月日|作成年月日",
    signature: "署名|自署|サイン|ご署名|印|捺印|押印|記名押印|署名欄|本人署名|署名又は記名押印|㊞",
    relationship: "続柄|本人との関係|申請者との関係|患者との関係|関係|あなたとの続柄|世帯主との続柄",
  },
  ko: {
    name: "성명|이름|성함|한글성명|성명한글|한글이름|이름성명",
    familyName: "성|성씨",
    givenName: "명?",
    latinName: "영문성명|영문이름|성명영문|영문|여권영문이름|영문명|영문이름여권",
    latinFamilyName: "영문성|영문성씨",
    formerName: "개명전성명|구성명|별명|개명전이름",
    sex: "성별",
    birthDate: "생년월일|생일|출생일|출생년월일",
    age: "나이|연령|만나이|세",
    birthPlace: "출생지|출생국가",
    nationality: "국적|국적지역",
    address: "주소|현주소|자택주소|거주지|집주소|거주지주소|우편주소|주소지|도로명주소|배송지주소|현거주지|주민등록상주소|주민등록주소",
    street: "도로명|상세주소",
    city: "시군구|도시|시구군",
    state: "시도|도",
    postalCode: "우편번호",
    country: "국가?|거주국가|거주국",
    phone: "전화번호|전화|연락처|연락전화번호|연락가능한전화번호|유선전화|전화연락처",
    mobile: "휴대전화|휴대폰|핸드폰|휴대폰번호|휴대전화번호|핸드폰번호|이동전화|휴대전화연락처",
    homePhone: "집전화|자택전화|자택전화번호|집전화번호|자택",
    workPhone: "직장전화|회사전화|직장전화번호|내선번호",
    fax: "팩스|팩스번호",
    email: "이메일|전자우편|이메일주소|전자우편주소|메일주소|이메일주소확인",
    idNumber: "주민등록번호|외국인등록번호|주민번호|주민등록번호외국인등록번호|신분증번호|생년월일주민등록번호",
    passportNumber: "여권번호|여권",
    passportExpiry: "여권만료일|여권유효기간|여권유효기간만료일",
    passportIssueDate: "여권발급일|여권발행일",
    licenseNumber: "운전면허번호|운전면허증번호|면허번호|운전면허",
    licenseExpiry: "운전면허유효기간|면허만료일",
    expiry: "만료일?|유효기간?|유효기간만료일?|유효기한?",
    issueDate: "발급일?|발행일?|발급일자?",
    employer: "직장|직장명|근무처|회사명|소속|근무회사|고용주|직장명칭|소속회사",
    occupation: "직업|직위|직책|직종|직급",
    today: "작성일|신청일|날짜?|일자?|작성일자|신청일자|신청년월일|접수신청일|서명일|년월일?|제출일",
    signature: "서명|날인|서명또는인|인|서명날인|자필서명|도장",
    relationship: "관계|신청인과의관계|본인과의관계|환자와의관계|학생과의관계",
  },
  de: {
    name: "name?|vor und nachname|vor und zuname|vor und familienname|name und vorname|vorname und name|vorname und nachname|vorname nachname|name vorname|nachname vorname|familienname vorname|nachname und vorname|familienname und vorname|familien und vorname|vollstandiger name|namen?|zuname und vorname|zu und vorname|vor nachname|vor zuname|nach und vorname",
    familyName: "nachname|familienname|zuname|nachnamen|familiennamen",
    givenName: "vorname|vornamen|rufname|vorname n|vornamen n",
    formerName: "geburtsname|fruherer name|fruhere namen|ehemaliger name|madchenname|kunstlername|ordensname|geb|geborene|ggf geburtsname|fruhere familiennamen|geburtsname falls abweichend",
    title: "anrede|titel?|akademischer grad",
    sex: "geschlecht",
    birthDate: "geburtsdatum|geboren am|geb datum|geb am|tag der geburt|geburtstag|geboren|gebdatum|geb dat",
    age: "alter|lebensalter",
    birthPlace: "geburtsort|geburtsland|geburtsort und land|geburtsort land|geboren in|geburtsort kreis land",
    nationality: "staatsangehorigkeit|staatsangehorigkeiten|staatsburgerschaft|nationalitat|staatsangehorigkeit en",
    address: "adresse?|anschrift?|wohnanschrift|wohnadresse|postanschrift|privatadresse|privatanschrift|meldeadresse|vollstandige anschrift|derzeitige anschrift|aktuelle anschrift|wohnsitz|wohnhaft in|wohnhaft|postadresse|heimatanschrift|gegenwartige anschrift",
    street: "strasse|strasse und hausnummer|strasse hausnummer|strasse hausnr|strasse haus nr|strasse nr|strasse und nr|strasse nummer|str nr|str hausnr|str|strasse und haus nr|strasse und hausnr|strasse platz hausnummer|strasse hausnummer zusatze|strasse und hausnummer bzw postfach",
    houseNumber: "hausnummer|haus nr|hausnr|hausnummer zusatz|nr?",
    unit: "adresszusatz|zusatz?|wohnungsnummer|stockwerk",
    district: "ortsteil|stadtteil",
    city: "ort|wohnort|stadt|gemeinde|ort gemeinde",
    state: "bundesland|kanton",
    postalCode: "plz|postleitzahl",
    cityLine: "plz ort|plz und ort|plz wohnort|postleitzahl ort|postleitzahl und ort|postleitzahl wohnort|plz und wohnort|postleitzahl und wohnort|plz stadt|plz ort wohnort|plz gemeinde",
    country: "land|wohnsitzland|staat",
    phone: "telefon|telefonnummer|telefon nr|tel|tel nr|rufnummer|telefonnr|telefon tagsuber|telefon fur ruckfragen|telefon mit vorwahl|tagsuber erreichbar unter|tel nummer|festnetz oder mobil|telefon handy|telefon mobil",
    mobile: "handy|handynummer|mobil|mobiltelefon|mobilnummer|mobil nr|mobiltelefonnummer|handy nr|mobilfunk|mobilfunknummer|mobilfunknr",
    homePhone: "telefon privat|festnetz|festnetznummer|tel privat|privat telefon",
    workPhone: "telefon dienstlich|telefon geschaftlich|tel dienstlich|tel geschaftlich|dienstlich|geschaftlich|durchwahl",
    fax: "telefax|fax|faxnummer",
    email: "e mail|email|e mail adresse|email adresse|mail adresse|mailadresse|emailadresse",
    idNumber: "personalausweisnummer|ausweisnummer|ausweis nr|personalausweis nr|personalausweis|nummer des personalausweises|nr des personalausweises|ausweisnr|personalausweisnr|seriennummer des ausweises",
    passportNumber: "reisepassnummer|passnummer|pass nr|reisepass nr|reisepass|nummer des reisepasses|nr des reisepasses|passnr",
    passportExpiry: "reisepass gultig bis|pass gultig bis|gultigkeit des reisepasses|ablaufdatum des reisepasses",
    passportIssueDate: "ausstellungsdatum des reisepasses|reisepass ausgestellt am",
    licenseNumber: "fuhrerscheinnummer|fuhrerschein nr|fuhrerschein|fuhrerscheinnr|nummer des fuhrerscheins",
    licenseExpiry: "fuhrerschein gultig bis",
    expiry: "gultig bis?|ablaufdatum?|gultigkeit?|gultigkeitsdatum?",
    issueDate: "ausstellungsdatum?|ausgestellt am?|ausstellungstag?",
    employer: "arbeitgeber|name des arbeitgebers|derzeitiger arbeitgeber|firma|beschaftigt bei|firmenname",
    occupation: "beruf|tatigkeit|berufsbezeichnung|ausgeubter beruf|derzeitige tatigkeit|erlernter beruf|beruf tatigkeit|ausgeubte tatigkeit",
    today: "datum?|heutiges datum|datum der antragstellung|antragsdatum|datum der unterschrift|ort datum|ort und datum|ort den|den?",
    signature: "unterschrift|unterschreiben|eigenhandige unterschrift|unterschriften|gezeichnet",
    relationship: "verwandtschaftsverhaltnis|beziehung|verhaltnis|verhaltnis zum antragsteller|verwandtschaftsgrad",
  },
  fr: {
    name: "nom complet|nom et prenom|nom et prenoms|nom prenom|nom prenoms|noms et prenoms|prenom et nom|prenom nom|nom?|nom s et prenom s|nom et prenom s|noms prenoms|identite?",
    familyName: "nom de famille|nom d usage|nom usuel|nom patronymique|nom marital",
    givenName: "prenom|prenoms|prenom s|1er prenom|premier prenom|prenom usuel",
    middleName: "autres prenoms|deuxieme prenom|2eme prenom",
    formerName: "nom de naissance|nom de jeune fille|ancien nom|pseudonyme|surnom|nom de naissance si different|ne e|nee",
    title: "civilite|titre?",
    sex: "sexe|genre",
    birthDate: "date de naissance|ne e le|ne le|nee le|naissance?|date naissance|ne nee le",
    age: "age?",
    birthPlace: "lieu de naissance|ville de naissance|pays de naissance|commune de naissance|ne e a|ne a|nee a|lieu et pays de naissance|departement de naissance",
    nationality: "nationalite|nationalites|citoyennete",
    address: "adresse?|adresse postale|adresse complete|adresse personnelle|domicile|adresse actuelle|adresse du domicile|domicilie a|demeurant a|adresse de residence|adresse permanente|demeurant|adresse de correspondance|adresse habituelle",
    street: "rue|numero et rue|n et rue|voie|numero et voie|n et voie|numero et nom de la voie|rue et numero|n et libelle de la voie|numero et libelle de la voie|adresse ligne 1|nom de la voie|n rue",
    houseNumber: "numero de rue|n de rue|numero de voie|n de voie",
    unit: "complement d adresse|appartement|batiment|etage|appt|complement|adresse ligne 2",
    city: "ville|commune|localite|ville commune",
    state: "departement|province|region|canton",
    postalCode: "code postal|cp|npa",
    cityLine: "code postal et ville|code postal ville|cp ville|cp et ville|code postal et commune|code postal commune|code postal localite",
    country: "pays|pays de residence",
    phone: "telephone|numero de telephone|n de telephone|tel|n tel|telephones|coordonnees telephoniques|numero telephone|telephone fixe ou portable",
    mobile: "portable|telephone portable|mobile|telephone mobile|tel portable|tel mobile|gsm|natel|numero de portable|n de portable",
    homePhone: "telephone fixe|telephone domicile|tel domicile|fixe|tel fixe|telephone personnel",
    workPhone: "telephone professionnel|telephone travail|tel professionnel|tel travail|tel bureau|telephone bureau",
    fax: "telecopie|fax|telecopieur",
    email: "courriel|adresse electronique|adresse e mail|adresse mail|adresse courriel|e mail|mail|email|adresse email|adresse de messagerie|messagerie electronique|mel",
    idNumber: "numero de carte d identite|n de carte d identite|numero de carte nationale d identite|n carte d identite|numero cni|n cni|carte d identite|piece d identite n|numero de piece d identite|n de piece d identite|numero de la piece d identite|numero de la carte d identite|carte nationale d identite|cni",
    passportNumber: "numero de passeport|n de passeport|passeport n|numero du passeport|n du passeport|passeport|n passeport|passeport numero",
    passportExpiry: "date d expiration du passeport|passeport valable jusqu au|validite du passeport|date de validite du passeport",
    passportIssueDate: "date de delivrance du passeport|passeport delivre le",
    licenseNumber: "numero de permis de conduire|n de permis de conduire|numero du permis|permis de conduire n|permis de conduire|n permis de conduire|numero du permis de conduire",
    licenseExpiry: "date d expiration du permis",
    expiry: "date d expiration?|valable jusqu au?|expire le?|date de validite?|date de fin de validite?|validite?",
    issueDate: "date de delivrance?|delivre le?|delivree le?|date d emission?",
    employer: "employeur|nom de l employeur|entreprise|societe|employeur actuel|lieu de travail|nom de l entreprise|raison sociale",
    occupation: "profession|metier|fonction|emploi|situation professionnelle|activite professionnelle|profession exercee",
    today: "date?|fait le|date de la demande|date du jour|date de signature|le?|fait a le|date de demande|a le",
    signature: "signature|lu et approuve|signature precedee de la mention lu et approuve",
    relationship: "lien de parente|lien|relation|lien avec le demandeur|lien avec le patient|parente|qualite",
  },
  es: {
    name: "nombre completo|nombre y apellidos|nombre y apellido|apellidos y nombre|apellidos y nombres|nombres y apellidos|nombre apellidos|apellidos nombre|apellido y nombre|nombre s y apellido s|nombre y apellido s|nombre?|nombre legal completo",
    familyName: "apellidos|apellido|apellido s|primer apellido|1er apellido|apellido paterno|apellido 1",
    givenName: "nombres|nombre de pila|primer nombre|nombre s",
    middleName: "segundo nombre",
    formerName: "apellido de soltera|nombre de soltera|otros nombres|nombre anterior|alias|segundo apellido|2 apellido|2do apellido|apellido materno|apellido 2",
    title: "tratamiento|titulo?",
    sex: "sexo|genero",
    birthDate: "fecha de nacimiento|f nacimiento|fecha nacimiento|nacido el|nacida el|fecha nac|f de nacimiento|nacimiento?|fecha de nac|f nac|nacido a el",
    age: "edad",
    birthPlace: "lugar de nacimiento|pais de nacimiento|ciudad de nacimiento|localidad de nacimiento|municipio de nacimiento|provincia de nacimiento|lugar y pais de nacimiento",
    nationality: "nacionalidad|ciudadania",
    address: "direccion?|domicilio|direccion postal|domicilio actual|direccion completa|direccion particular|residencia|domicilio habitual|direccion de residencia|direccion actual|domicilio a efectos de notificaciones|domicilio particular|direccion del domicilio|domiciliado en",
    street: "calle|calle y numero|via publica|nombre de la via|calle numero|calle plaza|calle n|direccion linea 1|domicilio calle y numero|calle plaza avda|nombre via",
    houseNumber: "numero de la via|numero de calle|num?|no exterior|numero exterior",
    unit: "piso|puerta|escalera|piso puerta|departamento?|interior|no interior|numero interior|direccion linea 2|depto",
    district: "colonia|barrio",
    city: "ciudad|localidad|poblacion|municipio|ciudad localidad|ciudad municipio|localidad municipio",
    state: "provincia|estado|comunidad autonoma|entidad federativa|provincia estado|estado provincia",
    postalCode: "codigo postal|c p|cp|c postal|cod postal",
    cityLine: "codigo postal y localidad|cp y localidad|cp y poblacion|c p y poblacion|cp localidad|codigo postal y ciudad|codigo postal localidad",
    country: "pais|pais de residencia",
    phone: "telefono|numero de telefono|n de telefono|telefono de contacto|tel|tfno|tlf|telefonos|telefono contacto|num telefono|telefono fijo movil|telf|n telefono",
    mobile: "movil|telefono movil|celular|telefono celular|numero de movil|numero de celular|n movil|tel movil|tel celular|n de movil",
    homePhone: "telefono fijo|telefono particular|telefono de casa|telefono domicilio|tel fijo|fijo",
    workPhone: "telefono del trabajo|telefono de trabajo|telefono laboral|telefono de oficina|telefono profesional|extension",
    fax: "fax",
    email: "correo electronico|correo|e mail|email|direccion de correo electronico|direccion de correo|direccion electronica|correo e",
    idNumber: "dni|nie|nif|dni nie|dni nif|nif nie|dni nif nie|nif cif|numero de documento de identidad|n de documento de identidad|documento de identidad|documento nacional de identidad|numero de identificacion|cedula|cedula de identidad|n de dni|numero de dni|curp|numero de documento?|n documento?|documento?|n de documento?|dni pasaporte|dni nie pasaporte|nif nie pasaporte|dni o pasaporte|n identificacion",
    passportNumber: "numero de pasaporte|n de pasaporte|pasaporte|pasaporte n|n pasaporte|num pasaporte|numero pasaporte|no de pasaporte|no pasaporte",
    passportExpiry: "caducidad del pasaporte|fecha de caducidad del pasaporte|vencimiento del pasaporte|fecha de vencimiento del pasaporte",
    passportIssueDate: "fecha de expedicion del pasaporte",
    licenseNumber: "numero de permiso de conducir|permiso de conducir|licencia de conducir|numero de licencia de conducir|carnet de conducir|n de licencia de conducir|permiso de conduccion|n permiso de conducir",
    licenseExpiry: "caducidad del permiso de conducir",
    expiry: "fecha de caducidad?|fecha de vencimiento?|valido hasta?|vencimiento?|caducidad?|valida hasta?|fecha de expiracion?",
    issueDate: "fecha de expedicion?|fecha de emision?|expedido el?",
    employer: "empresa|empleador|lugar de trabajo|centro de trabajo|nombre de la empresa|empresa en la que trabaja",
    occupation: "profesion|ocupacion|puesto|cargo|oficio|profesion u oficio|puesto de trabajo",
    today: "fecha?|fecha de solicitud|fecha de hoy|fecha de la solicitud|fecha de firma|fecha de la firma|en a de de|lugar y fecha|lugar fecha",
    signature: "firma|firmado|firma del interesado|firma y sello|fdo|rubrica",
    relationship: "parentesco|relacion|vinculo|relacion con el solicitante|relacion con el paciente|parentesco con el alumno",
  },
  it: {
    name: "nome e cognome|cognome e nome|nome cognome|cognome nome|nominativo|nome completo|nome?",
    familyName: "cognome|cognomi",
    givenName: "nome proprio|nomi|nome di battesimo",
    middleName: "secondo nome",
    formerName: "cognome da nubile|cognome alla nascita|cognome da nubile per le donne coniugate|alias|cognome precedente",
    title: "titolo?|appellativo",
    sex: "sesso|genere",
    birthDate: "data di nascita|nato il|nata il|nato a il|nata a il|nato a a il|nascita?|data nascita|nato nata il|nato il giorno",
    age: "eta",
    birthPlace: "luogo di nascita|comune di nascita|stato di nascita|provincia di nascita|nato a|nata a|paese di nascita|nato nata a|citta di nascita|nato a a|luogo e provincia di nascita",
    nationality: "cittadinanza|nazionalita",
    address: "indirizzo?|indirizzo di residenza|residenza|residente in|residente a|domicilio|indirizzo completo|indirizzo postale|indirizzo di domicilio|recapito postale|residente",
    street: "via|via e numero|via numero|via n|via piazza|via piazza n|via e numero civico|via piazza numero civico|strada|via e n civico|indirizzo e numero civico",
    houseNumber: "numero civico|n civico|civico|nr civico",
    unit: "interno|scala|piano",
    district: "frazione",
    city: "citta|comune|localita|comune di residenza|citta comune|comune di",
    state: "provincia|prov|provincia di residenza|pr",
    postalCode: "cap|codice postale|c a p|codice avviamento postale",
    cityLine: "cap e citta|cap citta|cap e comune|cap comune|cap localita|cap e localita",
    country: "paese|stato?|nazione|paese di residenza|stato di residenza",
    phone: "telefono|numero di telefono|n di telefono|tel|recapito telefonico|n telefono|recapiti telefonici|telefono fisso cellulare|num telefono|numero telefonico",
    mobile: "cellulare|telefono cellulare|cell|numero di cellulare|n cellulare|tel cellulare|n di cellulare|telefono mobile",
    homePhone: "telefono fisso|telefono abitazione|tel abitazione|telefono di casa|tel fisso",
    workPhone: "telefono ufficio|telefono lavoro|tel ufficio",
    fax: "fax",
    email: "e mail|email|indirizzo e mail|indirizzo email|posta elettronica|indirizzo di posta elettronica|mail|e mail pec",
    idNumber: "codice fiscale|numero carta d identita|n carta d identita|numero di carta d identita|carta d identita n|carta d identita|numero documento|n documento|numero del documento|documento di identita n|documento d identita n|c f|cod fiscale|numero documento di identita",
    passportNumber: "numero di passaporto|numero passaporto|passaporto n|n passaporto|passaporto|numero del passaporto|passaporto numero",
    passportExpiry: "scadenza passaporto|scadenza del passaporto|data di scadenza del passaporto|data scadenza passaporto",
    passportIssueDate: "data di rilascio del passaporto|passaporto rilasciato il",
    licenseNumber: "numero patente|patente di guida n|patente di guida|patente n|numero di patente|n patente|numero patente di guida|patente",
    licenseExpiry: "scadenza patente|scadenza della patente",
    expiry: "data di scadenza?|scadenza?|valido fino al?|valida fino al?|data scadenza?|scade il?",
    issueDate: "data di rilascio?|rilasciato il?|rilasciata il?|data rilascio?|data di emissione?",
    employer: "datore di lavoro|azienda|ditta|luogo di lavoro|nome del datore di lavoro|presso la ditta|impiegato presso|societa",
    occupation: "professione|occupazione|mansione|qualifica|attivita lavorativa|professione attuale",
    today: "data?|data odierna|luogo e data|data della richiesta|data di compilazione|data della domanda|data firma|luogo data|li?",
    signature: "firma|firma leggibile|in fede|firmato|firma per esteso",
    relationship: "grado di parentela|parentela|relazione|rapporto di parentela|relazione con il paziente|in qualita di",
  },
  pt: {
    name: "nome completo|nome?|nome completo legivel|nome e apelido|nome e sobrenome|nome por extenso",
    familyName: "sobrenome|apelido|apelidos|ultimo nome|nome de familia|sobrenomes",
    givenName: "primeiro nome|nome proprio|nomes proprios|nome proprio s|prenome",
    middleName: "nome do meio|segundo nome",
    formerName: "nome de solteira|nome de solteiro|nome anterior|nome social|alcunha|outros nomes",
    title: "tratamento|titulo?",
    sex: "sexo|genero",
    birthDate: "data de nascimento|data nascimento|data nasc|nascimento?|nascido em|nascida em|nascido a|data de nasc|dt nascimento|dt nasc|nascido a em",
    age: "idade",
    birthPlace: "local de nascimento|naturalidade|cidade de nascimento|pais de nascimento|natural de|lugar de nascimento",
    nationality: "nacionalidade|cidadania",
    address: "endereco?|morada|endereco residencial|endereco completo|morada completa|endereco para correspondencia|residencia|domicilio|residente em|endereco de correspondencia|morada de residencia|endereco atual|morada fiscal",
    street: "rua|rua e numero|logradouro|rua avenida|rua n|arruamento|rua numero|rua av",
    houseNumber: "numero da porta|n da porta|n porta",
    unit: "complemento|andar|apartamento|apto|bloco",
    district: "bairro|freguesia",
    city: "cidade|localidade|municipio|concelho|cidade municipio",
    state: "estado|uf|distrito|provincia",
    postalCode: "codigo postal|cep|cod postal|c postal",
    cityLine: "codigo postal e localidade|codigo postal localidade|cep e cidade|cep cidade",
    country: "pais|pais de residencia",
    phone: "telefone|numero de telefone|n de telefone|contacto telefonico|telefone de contato|telefone de contacto|tel|telef|contacto|contato|telefone para contato|telefone com ddd|n telefone",
    mobile: "telemovel|celular|telefone celular|numero de telemovel|n de telemovel|numero de celular|n telemovel|telefone movel|n celular",
    homePhone: "telefone fixo|telefone residencial|telefone de casa|telefone residencia|tel residencial",
    workPhone: "telefone do trabalho|telefone comercial|telefone de servico|tel comercial|ramal",
    fax: "fax",
    email: "e mail|email|correio eletronico|endereco de e mail|endereco de email|endereco eletronico|correio electronico",
    idNumber: "cpf|rg|cartao de cidadao|numero do cartao de cidadao|n do cartao de cidadao|bilhete de identidade|bi|numero de identificacao civil|numero do documento de identidade|documento de identidade|documento de identificacao|n de identificacao civil|n documento|numero do documento|cc|rg n|carteira de identidade|n do cc|numero de identificacao|identidade rg|n de documento de identificacao|bi cc",
    passportNumber: "numero do passaporte|n do passaporte|passaporte|passaporte n|numero de passaporte|n passaporte",
    passportExpiry: "validade do passaporte|data de validade do passaporte|passaporte valido ate",
    passportIssueDate: "data de emissao do passaporte",
    licenseNumber: "numero da carta de conducao|carta de conducao|cnh|numero da cnh|carteira de motorista|carteira nacional de habilitacao|n da carta de conducao|n carta de conducao|carta de conducao n",
    licenseExpiry: "validade da carta de conducao|validade da cnh",
    expiry: "data de validade?|validade?|valido ate?|data de expiracao?|valida ate?",
    issueDate: "data de emissao?|emitido em?|data de expedicao?|data emissao?",
    employer: "empresa|empregador|entidade patronal|local de trabalho|nome da empresa|entidade empregadora|empresa onde trabalha",
    occupation: "profissao|ocupacao|cargo|funcao|profissao atual",
    today: "data?|data de hoje|data do pedido|data da solicitacao|data da assinatura|local e data|data de preenchimento|data do requerimento",
    signature: "assinatura|assinado|rubrica|assinatura do requerente|assinar",
    relationship: "parentesco|grau de parentesco|relacao|vinculo|relacao com o paciente|relacao com o aluno",
  },
};

/** The person the form is about. "~": probably, but it can be the other side as well (tenant, customer, insured). */
export const OWN =
  "applicant|applicants|applicant s|your|yours|yourself|you|patient|patients|patient s|student|student s|pupil|pupil s|participant|participant s|passenger|traveller|traveler|employee|employee s|guest|visitor|visitor s|candidate|candidate s|member|member s|account holder|account holder s|cardholder|cardholder s|claimant|petitioner|self|personal|registrant|attendee|individual|taxpayer|declarant|signer|signatory|undersigned|volunteer|borrower|respondent|user|subscriber|primary applicant|principal applicant|person completing this form|holder|" +
  "~customer|~customer s|~client|~client s|~tenant|~tenant s|~lessee|~renter|~buyer|~purchaser|~insured|~insured s|~policyholder|~policy holder|~sender|" +
  "申請人|申請者|申请人|申请者|患者|病患|病人|病者|就診者|就診人|就诊人|就诊者|學生|学生|學員|学员|幼生|幼兒|本人|當事人|当事人|旅客|乘客|員工|员工|報名者|報名人|报名人|报名者|參加者|參加人|参加者|参加人|立書人|立同意書人|立切結書人|具結人|填表人|填寫人|填写人|填報人|考生|會員|会员|開戶人|开户人|持卡人|存款人|存戶|入境者|入境人|聲明人|声明人|求職者|求职者|应聘人|应聘者|應徵者|應徵人|借款人|請假人|请假人|報銷人|报销人|請款人|请款人|借用人|領用人|领用人|繳款人|受檢者|受檢人|受检者|受试者|接種人|被接種人|被接种人|接種者|納稅義務人|纳税人|個人|个人|您|您的|貴|求診者|新生|志工|志願者|志愿者|登記人|登记人|簽署人|签署人|教職員|住客|房客|" +
  "~承租人|~乙方|~客戶|~客户|~顧客|~顾客|~訂購人|~订购人|~訂購者|~買方|~买方|~被保險人|~被保险人|~要保人|~投保人|~寄件人|~寄件者|~消費者|~消费者|~委託人|~委托人|~訂貨人|~购买人|~購買人|" +
  "申込者|申込人|ご本人|応募者|受験者|届出人|記入者|受診者|生徒|児童|園児|利用者|~お客様|ご利用者|宿泊者|被接種者|来院者|署名者|請求者|~契約者|~借主|~賃借人|~購入者|~依頼者|~注文者|" +
  "신청인|신청자|본인|환자|학생|지원자|참가자|작성자|제출자|응시자|회원|예금주|수검자|~고객|~임차인|~계약자|~구매자|~주문자|~주문인|" +
  "antragsteller|antragstellerin|antragstellers|antragstellende|antragstellende person|antragstellenden person|patientin|patienten|ihr|ihre|ihren|ihrer|personliche|personliche angaben|person|zur person|angaben zur person|teilnehmer|teilnehmerin|schuler|schulerin|schulers|bewerber|bewerberin|arbeitnehmer|arbeitnehmerin|karteninhaber|kontoinhaber|unterzeichner|unterzeichnende|mitglied|mitglieds|erklarende|steuerpflichtige|steuerpflichtigen|passagier|reisende|meldepflichtige|meldepflichtigen|~mieter|~mieterin|~mieters|~versicherte|~versicherter|~versicherten|~versicherungsnehmer|~kunde|~kunden|~kaufer|~besteller|~absender|" +
  "demandeur|demandeuse|du demandeur|votre|vos|eleve|l eleve|etudiant|candidat|participante|passager|salarie|titulaire|adherent|soussigne|soussigne e|je soussigne|je soussigne e|interesse|l interesse|assure e|declarant|~locataire|~assure|~client|~acheteur|~acquereur|~preneur|~expediteur|" +
  "solicitante|paciente|su|sus|alumno|alumna|alumno a|estudiante|pasajero|candidato|empleado|titular|interesado|trabajador|datos personales|~inquilino|~arrendatario|~asegurado|~cliente|~comprador|~tomador|~remitente|" +
  "richiedente|del richiedente|alunno|studente|partecipante|passeggero|dipendente|intestatario|titolare|sottoscritto|il sottoscritto|il la sottoscritto a|sottoscritto a|la sottoscritta|dichiarante|interessato|lavoratore|dati personali|dati anagrafici|~conduttore|~assicurato|~acquirente|~mittente|~locatario|" +
  "requerente|do requerente|aluno|do aluno|estudante|passageiro|interessado|trabalhador|seu|sua|seus|suas|utente|do utente|do paciente|do candidato|dados pessoais|~segurado|~arrendatario|~remetente";

/**
 * People of whom a form speaks without asking for the name: 「申請人：＿＿＿」, "Il/La sottoscritto/a ____". Only alone
 * before a blank; "your" and 「個人」 say whose something is, not who.
 */
export const PEOPLE =
  "applicant|patient|participant|employee|claimant|petitioner|declarant|undersigned|i the undersigned|borrower|registrant|tenant|lessee|insured|" +
  "申請人|申請者|申请人|申请者|病患|就診者|就診人|就诊人|本人|立書人|立同意書人|立切結書人|具結人|填表人|填寫人|填写人|填報人|報名者|報名人|报名人|借款人|請假人|请假人|報銷人|报销人|請款人|请款人|借用人|領用人|领用人|受檢者|受檢人|接種人|被接種人|登記人|登记人|聲明人|声明人|委託人|委托人|承租人|房客|乙方|要保人|被保險人|" +
  "申込者|申込人|届出人|記入者|借主|賃借人|契約者|委任者|" +
  "신청인|신청자|본인|환자|작성자|임차인|" +
  "antragsteller|antragstellerin|antragsteller in|patientin|unterzeichner|unterzeichnende|mieter|mieterin|" +
  "demandeur|soussigne|soussigne e|je soussigne|je soussigne e|locataire|solicitante|paciente|arrendatario|inquilino|" +
  "richiedente|sottoscritto|il sottoscritto|il la sottoscritto a|sottoscritto a|la sottoscritta|conduttore|requerente|utente";

/** Words of the grown-ups on a form about a child. */
export const PARENTS = /家長|家长|監護|监护|法定代理|父|母|保護者|보호자|학부모|parent|guardian|mother|father|\beltern|erziehungsber|sorgeber|tuteur|\bpere\b|\bmere\b|\bpadre|\bmadre|\btutor|genitor|encarregado de educ/i;

/** Parts of a form about earlier jobs, schools or homes: nothing of today belongs there. */
export const PAST = /\bhistory\b|\bprevious|\bprior\b|\bpast\b|\bformer\b|經歷|经历|學歷|学历|履歷|履历|職歷|过往|過往|以前|歴|경력|학력|이력|berufserfahrung|werdegang|fruher|\bprecedente?s?\b|anterior|experienc|esperienz/i;

/** Parts of a form that speak of others who don't sign it. */
export const TOPICS = /insur|assur|versicher|asegur|seguro|assicur|保險|保险|保険|보험|emergenc|emergenz|notfall|urgence|緊急|紧急|비상|긴급|\breferen|referenz|referenc|推薦|推荐/i;

/** School forms are often filled in by a parent: a grown-up's card is not the pupil's then. */
export const PUPIL = "student|student s|pupil|pupil s|學生|学生|幼生|幼兒|新生|生徒|児童|園児|학생|schuler|schulerin|schulers|eleve|l eleve|alumno|alumna|alumno a|alunno|aluno|do aluno";

/** Somebody else. "@": an organisation: by itself the question is where the person works, with an address or a phone it is theirs. */
export const OTHER =
  "emergency|emergency contact|emergency contact s|in case of emergency|contact person|contact person s|contact name|person to contact|person to notify|next of kin|father|fathers|father s|mother|mothers|mother s|mother s maiden|parent|parents|parent s|parents s|parent guardian|guardian|guardian s|legal guardian|spouse|spouse s|husband|husband s|wife|wife s|partner|partner s|child|child s|children|children s|son|daughter|dependent|dependents|dependant|dependants|sibling|siblings|brother|sister|relative|relatives|family member|family members|household member|beneficiary|beneficiary s|beneficiaries|reference|references|referee|referees|referred by|referring|witness|witness s|witnesses|agent|agent s|representative|representative s|authorized representative|proxy|attorney|attorney s|lawyer|landlord|landlord s|lessor|lessor s|owner|owner s|supervisor|supervisor s|manager|manager s|sponsor|sponsor s|inviter|inviting|host|host s|guarantor|guarantor s|co signer|cosigner|co applicant|joint applicant|second applicant|joint account holder|if joint tax return|second taxpayer|second social security number|spouse partner|translator|interpreter|interpreter s|preparer|preparer s|payee|payee s|recipient|recipient s|consignee|seller|seller s|vendor|supplier|shipper|notary|officer|physician|physician s|doctor|doctor s|dentist|teacher|teacher s|instructor|principal|escort|companion|accompanying|roommate|co worker|superior|department head|approver|approved by|reviewed by|received by|insurer|insurance company|insurance|" +
  "@employer|@employer s|@company|@company s|@business|@organization|@organisation|@firm|@workplace|@office|agency|institution|school|school s|university|college|hospital|clinic|pharmacy|bank|bank s|branch|hotel|" +
  "緊急聯絡人|緊急連絡人|緊急聯絡|緊急連絡|紧急联系人|紧急联络人|紧急联系|緊急聯繫人|聯絡人|聯繫人|联系人|联络人|連絡人|父|母|父親|父亲|母親|母亲|父母|父或母|家長|家长|監護人|监护人|法定代理人|法定監護人|配偶|丈夫|妻子|子女|孩子|兒女|儿女|兄弟|姊妹|親屬|亲属|親友|亲友|家屬|家属|眷屬|眷属|家庭成員|家庭成员|受益人|推薦人|推荐人|介紹人|介绍人|見證人|见证人|證明人|证明人|代理人|代辦人|代办人|代表人|負責人|负责人|受託人|受托人|被委託人|被委托人|受委託人|律師|律师|出租人|房東|房东|甲方|屋主|所有權人|所有人|主管|直屬主管|部門主管|经理|經理|邀請人|邀请人|擔保人|担保人|保證人|保证人|連帶保證人|連帶保证人|翻譯|翻译|譯者|收件人|收件者|收货人|收貨人|收款人|受款人|賣方|卖方|公證人|公证人|承辦人|承办人|經辦人|经办人|職務代理人|代理者|同行者|同行人|隨行人員|随行人员|陪同人|陪同人員|共同申請人|共同申请人|第二申請人|戶長|户主|被扶養人|扶養親屬|室友|同住人|同住者|接洽人|會計|護理師|醫師|医师|醫生|医生|主治醫師|導師|班導師|老師|老师|班主任|教師|教师|指導教授|" +
  "@公司|@單位|@单位|@雇主|@服務單位|@工作單位|@工作单位|@任職公司|@公司行號|@辦公室|@辦公|@办公|機構|机构|學校|学校|醫院|医院|診所|诊所|銀行|银行|分行|旅館|飯店|酒店|保險公司|保险公司|廠商|厂商|供應商|供应商|幼兒園|幼儿园|" +
  "緊急連絡先|緊急時連絡先|緊急時の連絡先|緊急時|保護者|配偶者|夫|妻|家族|同居家族|受取人|受益者|雇用主|担任|担任医|医師|主治医|推薦者|紹介者|証人|代表者|貸主|賃貸人|上司|所属長|保証人|連帯保証人|世帯主|同伴者|同行者|届出先|送り先|お届け先|見積者|@会社|@勤務先|学校名|病院|支店|@事業所|" +
  "비상연락처|비상연락망|비상연락|긴급연락처|보호자|학부모|부모|아버지|어머니|배우자|남편|아내|자녀|가족|수익자|수령인|받는사람|담임|의사|추천인|증인|대리인|법정대리인|대표자|임대인|집주인|보증인|세대주|동행인|판매자|@회사|@직장|학교|병원|은행|지점|" +
  "notfallkontakt|notfall|im notfall|ansprechpartner|ansprechpartnerin|kontaktperson|vater|vaters|mutter|eltern|elternteil|erziehungsberechtigte|erziehungsberechtigter|erziehungsberechtigten|sorgeberechtigte|sorgeberechtigten|sorgeberechtigter|gesetzlicher vertreter|gesetzliche vertreter|gesetzlichen vertreters|gesetzliche vertretung|vormund|ehepartner|ehepartners|ehegatte|ehegatten|ehefrau|ehemann|lebenspartner|kind|kinder|kindes|angehorige|angehoriger|begunstigter|begunstigte|schule|lehrer|lehrerin|klassenlehrer|arzt|hausarzt|hausarztes|krankenhaus|krankenkasse|kreditinstitut|kreditinstituts|referenz|zeuge|zeugen|vertreter|vertreters|bevollmachtigter|bevollmachtigte|bevollmachtigten|anwalt|vermieter|vermieters|vermieterin|eigentumer|eigentumers|wohnungsgeber|wohnungsgebers|vorgesetzter|vorgesetzte|vorgesetzten|burge|gastgeber|versicherung|empfanger|empfangers|verkaufer|verkaufers|mitreisende|mitreisender|weitere personen|zweite person|zahlungsempfanger|@arbeitgeber|@arbeitgebers|@firma|@unternehmen|" +
  "urgence|en cas d urgence|personne a contacter|personne a prevenir|personne a prevenir en cas d urgence|pere|du pere|mere|de la mere|representant legal|representant legaux|representants legaux|responsable legal|tuteur|tutrice|conjoint|conjointe|du conjoint|epoux|epouse|enfant|enfants|de l enfant|beneficiaire|du beneficiaire|ecole|etablissement|etablissement scolaire|professeur|medecin|medecin traitant|hopital|banque|agence|temoin|mandataire|representant|avocat|bailleur|du bailleur|proprietaire|responsable|garant|caution|hebergeant|hote|assureur|assurance|destinataire|vendeur|notaire|accompagnateur|superieur|superieur hierarchique|@employeur|@l employeur|@entreprise|@societe|@l entreprise|" +
  "emergencia|contacto de emergencia|persona de contacto|en caso de emergencia|padre|del padre|madre|de la madre|padres|padre madre o tutor|tutor|tutora|del tutor|tutor legal|representante legal|representante|del representante|conyuge|del conyuge|esposo|esposa|hijo|hija|hijos|hijo a|beneficiario|del beneficiario|escuela|colegio|centro escolar|profesor|medico|hospital|banco|sucursal|testigo|testigos|apoderado|abogado|arrendador|del arrendador|propietario|jefe|supervisor|garante|fiador|anfitrion|aseguradora|destinatario|vendedor|del vendedor|notario|avalista|acompanante|@empresa|@de la empresa|@empleador|@del empleador|" +
  "emergenza|contatto di emergenza|in caso di emergenza|persona da contattare|del padre|della madre|genitore|genitori|del genitore|dei genitori|tutore|del tutore|coniuge|del coniuge|marito|moglie|figlio|figlia|figli|scuola|insegnante|medico curante|ospedale|banca|filiale|referenza|testimone|delegato|del delegato|rappresentante|rappresentante legale|avvocato|locatore|del locatore|proprietario|responsabile|ospitante|assicurazione|venditore|notaio|accompagnatore|superiore|@azienda|@ditta|@datore di lavoro|@societa|@del datore di lavoro|" +
  "contato de emergencia|em caso de emergencia|pessoa de contacto|pessoa de contato|pai|do pai|mae|da mae|filiacao|encarregado de educacao|do encarregado de educacao|responsavel|do responsavel|responsavel legal|conjuge|do conjuge|marido|esposo a|filho|filha|filhos|escola|professor|testemunha|testemunhas|procurador|advogado|senhorio|do senhorio|locador|do locador|fiador do|anfitriao|seguradora|notario publico|@empregador|@entidade patronal|@da empresa";

/** What only the office may fill in. */
export const OFFICE =
  "office use only|for office use|for office use only|official use only|official use|for official use|for official use only|internal use only|for internal use|internal use|do not write|do not write below|staff use|staff use only|staff only|bank use only|for bank use|agency use only|for agency use|for administrative use|administrative use|for clinic use|for school use|" +
  "本欄由|以下由|由本|工作人員填寫|工作人员填写|由工作人員|由工作人员|機關填寫|机关填写|受理單位填寫|受理单位填写|審核|审核|審查|审查|核准|批准|核定|承辦|承办|經辦|经办|收件日期|收件編號|收件日|受理編號|受理日期|受理編|受理|收文|審批|审批|批示|單位意見|单位意见|主管意見|領導意見|领导意见|審查意見|銀行填寫|银行填写|銀行專用|银行专用|醫院填寫|院方填寫|醫護人員填寫|学校填写|學校填寫|校方|免填|勿填|請勿填寫|请勿填写|内部使用|內部使用|官方使用|官方填寫|公務使用|公务使用|館方填寫|本局填寫|本所填寫|櫃檯人員|柜台人员|複核|复核|覆核|" +
  "事務局使用欄|事務処理欄|事務局記入欄|職員記入欄|係員記入欄|受付欄|受付番号|受付印|受付日|受付|処理欄|記入しないでください|記入不要|当館記入|確認欄|決裁|担当者|係印|" +
  "담당자|처리기관|처리부서|접수번호|접수일|접수일자|접수|결재|사용란|기재하지|기재하지마세요|처리란|심사|승인|" +
  "nur fur|nur vom|amtliche vermerke|amtlicher vermerk|amtlich|wird von der|wird vom|vom amt|von der behorde|behorde|bearbeitungsvermerk|bearbeitungsvermerke|interner vermerk|interne vermerke|nicht ausfullen|dienstgebrauch|vermerke der behorde|vermerk|eingangsstempel|" +
  "reserve a|cadre reserve|reserve a l administration|usage interne|ne pas remplir|ne rien inscrire|partie reservee|a remplir par l administration|cadre reserve a l administration|" +
  "uso exclusivo|a rellenar por la administracion|uso interno|uso oficial|no rellenar|no escribir|para uso de|para uso de la oficina|espacio reservado|reservado|a rellenar por|registro de entrada|" +
  "riservato|uso ufficio|riservato all ufficio|spazio riservato|non compilare|a cura dell ufficio|riservato all amministrazione|" +
  "a preencher pelos servicos|nao preencher|espaco reservado|uso exclusivo da|a preencher pela";

/** Words that change nothing. */
export const FINE =
  "the|a|an|of|on|in|as|per|to|and|or|for|by|is|are|be|at|if|it|this|that|with|from|please|enter|print|printed|type|fill|write|provide|give|state your|insert|any|applicable|if any|if applicable|required|optional|mandatory|block|capital|capitals|letters|block letters|block capitals|capital letters|legibly|clearly|english|chinese|full|complete|current|present|exactly|appears|appear|shown|written|legal|field|fields|text|box|txt|tb|cb|chk|dd|edit|input|form|value|line|no|nr|number|item|part|section|question|formatted|combo|list|check|page|same|above|include|including|area code|with area code|e g|eg|i e|ie|ex|format|only|one|first page|main|primary|new|details|information|info|data|enter your|what is|identity|id card|official|document|documents|passport or id|travel document|country code|as in passport|as on passport|as shown in passport|as shown on passport|as in id|as shown on id|as it appears|as shown|tax return|income tax return|entity|see|see instructions|instructions|must|match|use|home|private|residential|permanent|" +
  "同護照|同护照|與護照相同|與護照一致|与护照一致|与护照相同|依護照|按护照|如護照|同身分證|同身份證|同身份证|與身分證相同|與身分證一致|与身份证一致|依身分證|" +
  "請|请|填|寫|写|填寫|填写|請填寫|正楷|正楷填寫|中文|必填|選填|选填|的|之|者|與|与|和|及|或|為|为|依|同|證件|证件|相同|一致|現|现|目前|完整|真實|正確|務必|詳細|详细|資料|资料|信息|基本|基本資料|基本资料|基本信息|個人資料|个人资料|个人信息|欄|栏|號|号|含|包含|請以|以|上|所載|所示|記載|如|例|例如|限|本|主要|常用|有效|" +
  "お|ご|の|を|に|は|が|で|と|記入|ください|必須|任意|漢字|本|現在|欄|" +
  "필수|선택|한글|정자|기재|작성|란|및|또는|등|" +
  "der|die|das|des|dem|den|ein|eine|und|oder|bitte|angeben|eintragen|ausfullen|druckbuchstaben|in druckbuchstaben|ggf|falls|vorhanden|vollstandig|aktuelle|aktueller|derzeitige|laut|ausweis|laut ausweis|gemass|wie im|siehe|im|am|in|zu|zum|zur|von|vom|bei|mit|freiwillig|freiwillige angabe|pflichtfeld|angabe|angaben|privat|deutsch|" +
  "le|la|les|l|de|du|des|d|et|ou|a|au|en|un|une|votre|merci|indiquer|precisez|obligatoire|facultatif|majuscules|en majuscules|lettres capitales|en capitales|complet|complete|actuel|actuelle|si|s|n|numero|renseigner|s il y a lieu|comme|sur|" +
  "el|los|las|del|al|y|o|u|por|favor|indique|escriba|obligatorio|opcional|mayusculas|en mayusculas|completo|completa|actual|segun|con|letra|imprenta|" +
  "il|lo|gli|di|della|dello|dei|e|ed|od|per|inserire|indicare|obbligatorio|facoltativo|stampatello|in stampatello|completo|attuale|se|come|" +
  "os|as|do|da|dos|das|em|no|na|por|favor|preencher|indicar|obrigatorio|letra de forma|letras maiusculas|completo|atual|se|conforme|numero de|n";

/** Things a "name", a "date" or a "number" can also belong to: with one of these nothing is filled in. */
export const THINGS =
  "account|account number|bank account|iban|bic|swift|policy|policy number|case|case number|order|order number|invoice|vehicle|plate|license plate|licence plate|registration|registration number|project|department|class|course|event|product|item name|pet|user|username|user name|login|password|file|reference number|tracking|flight|flight number|visa|visa number|membership|membership number|appointment|visit|travel|arrival|departure|start|end|from|until|effective|accident|incident|injury|onset|last visit|hire|admission|discharge|surgery|delivery|payment|receipt|purchase|marriage|wedding|divorce|death|graduation|entry|exit|tax|ein|tin|itin|employer identification number|vat|student id|student number|medical record|record number|room|room number|seat|group|subject|grade|website|web site|url|ip|line id|facebook|" +
  "帳號|账号|帳戶|账户|卡號|卡号|銀行帳號|银行账号|保單|保单|案號|案号|編號|编号|訂單|订单|發票|发票|車牌|车牌|車號|专业|科系|部門|部门|班級|班级|年級|年级|學號|学号|座號|病歷|病历|病歷號|病歷號碼|病历号|航班|班機|船名|車次|簽證|签证|預約|预约|就診日期|看診|初診|入院|出院|手術|到職|離職|到职|离职|入職|入职|請假|请假|請假日期|開始|开始|結束|结束|起|迄|旅行|旅遊|抵達|抵达|入境|出境|離境|离境|入住|退房|結婚|结婚|離婚|死亡|畢業|毕业|入學|入学|產品|产品|品名|商品|活動|活动|課程|课程|專案|项目|名稱|名称|網址|网址|帳單|账单|備註|备注|金額|金额|數量|数量|單價|单价|" +
  "口座|口座番号|注文|商品名|製品|部署|学年|組|番号|診察券|便名|搭乗|入国|出国|到着|出発|開始|終了|入社|退社|予約|来院|" +
  "계좌|계좌번호|주문|제품|부서|학년|반|번호|항공편|입국|출국|도착|출발|시작|종료|입사|퇴사|예약|방문|" +
  "konto|kontonummer|versicherungsnummer|versichertennummer|steuernummer|steuer id|identifikationsnummer|steueridentifikationsnummer|kundennummer|matrikelnummer|kennzeichen|aktenzeichen|einzug|einzugsdatum|auszug|auszugsdatum|beginn|ende|eintritt|austritt|vertrag|rechnung|bestellung|klasse|fach|abteilung|flug|flugnummer|visum|reise|ankunft|abreise|unfall|eheschliessung|hochzeit|" +
  "compte|numero de compte|numero de securite sociale|n de securite sociale|securite sociale|police|contrat|facture|commande|immatriculation|classe|service|vol|sejour|arrivee|depart|debut|fin|mariage|accident|dossier|n de dossier|" +
  "cuenta|numero de cuenta|numero de seguridad social|seguridad social|poliza|contrato|factura|pedido|matricula|clase|curso|grado|departamento de|vuelo|viaje|llegada|salida|inicio|fin|matrimonio|boda|accidente|expediente|" +
  "conto|numero di conto|polizza|contratto|fattura|ordine|targa|classe|corso|reparto|volo|viaggio|arrivo|partenza|inizio|fine|matrimonio|incidente|pratica|partita iva|" +
  "conta|numero da conta|apolice|fatura|encomenda|turma|voo|viagem|chegada|partida|inicio|fim|casamento|processo|nif|nus";

/** Parts of a date, as words of a label or behind a blank. */
export const UNITS = {
  era: "era|民國|民国|元号|年号|昭和|平成|令和",
  year: "year|yr|yyyy|yy|年|西元年|民國年|년|jahr|jjjj|jj|annee|aaaa|aa|ano|anno|año",
  month: "month|mo|mm|月|월|monat|mois|mes|mese",
  day: "day|dd|日|일|tag|tt|jour|dia|giorno|gg",
} as const;
