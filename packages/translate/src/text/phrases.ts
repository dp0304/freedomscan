/**
 * Labels, signs and set sentences. A network needs a whole sentence to know what "Push" or 尾款 means;
 * here is how these are really written. English | Traditional Chinese | Japanese (| Simplified Chinese where
 * it isn't the same words). The first of several ways is the one that is written; `#` is any number.
 */
import { mainland } from "../chinese/index.ts";
import { isOther, words, type Other } from "./words.ts";

const ROWS = `
Name; Full name | 姓名; 全名 | 氏名; お名前; 名前
First name; Given name; Given names; Forename | 名字; 名 | 名
Last name; Surname; Family name | 姓氏; 姓 | 姓
Date | 日期 | 日付; 年月日
Date of birth; Birth date; Birthdate; DOB | 出生日期; 出生年月日; 生日 | 生年月日
Place of birth | 出生地; 出生地點 | 出生地
Sex; Gender | 性別 | 性別
Male | 男; 男性 | 男; 男性
Female | 女; 女性 | 女; 女性
Age | 年齡 | 年齢
Nationality | 國籍 | 国籍
Marital status | 婚姻狀況 | 婚姻状況
Single | 未婚 | 独身
Married | 已婚 | 既婚
Occupation | 職業 | 職業
Address | 地址; 住址 | 住所
Home address | 住家地址; 戶籍地址 | 自宅住所
Mailing address; Postal address; Correspondence address | 通訊地址; 郵寄地址 | 郵送先住所
City | 城市 | 市区町村
Country | 國家 | 国
Postal code; Postcode; ZIP code; Zip | 郵遞區號 | 郵便番号 | 邮政编码
Phone; Telephone; Tel; Phone number; Telephone number | 電話; 電話號碼; 聯絡電話 | 電話; 電話番号
Mobile; Mobile phone; Mobile number; Cell phone | 手機; 手機號碼; 行動電話 | 携帯電話; 携帯番号
Time | 時間; 時刻 | 時間; 時刻
Street; Street address | 街道 | 番地; 町名・番地
Place, date; Place and date; Date and place | 地點、日期 | 場所・日付
Email; E-mail; Email address; E-mail address | 電子郵件; 電子信箱 | メールアドレス; Eメール | 电子邮箱
Website | 網站; 網址 | ウェブサイト
Fax | 傳真 | FAX; ファックス
Contact | 聯絡方式 | 連絡先
Contact person | 聯絡人 | 担当者
Emergency contact | 緊急聯絡人 | 緊急連絡先
Relationship | 關係 | 続柄
Signature; Signed | 簽名; 簽章; 簽署 | 署名; サイン
Applicant's signature; Signature of applicant | 申請人簽名; 申請人簽章 | 申請者署名
Applicant | 申請人 | 申請者
Application date; Date of application | 申請日期; 申請日 | 申請日; 申込日
Date filled in; Date completed; Date of completion | 填表日期; 填寫日期 | 記入日; ご記入日 | 填表日期
Filled in by; Completed by | 填表人; 填寫人 | 記入者
Employee number; Employee no.; Employee ID; Staff ID; Staff number | 員工編號; 工號; 員編 | 社員番号; 従業員番号 | 员工编号
Leave request; Leave application; Leave request form; Leave application form; Application for leave; Request for leave | 請假單; 假單; 請假申請單; 請假申請書; 請假申請表 | 休暇届; 休暇申請書; 休暇願 | 请假单
Type of leave; Leave type | 假別; 請假類別; 請假種類; 請假類型 | 休暇の種類; 休暇区分 | 请假类型
Annual leave; Paid leave; Vacation leave | 特休; 特別休假; 年假; 年休假 | 年次有給休暇; 有給休暇; 年休 | 年假
Personal leave | 事假 | 私用休暇
Sick leave | 病假; 普通傷病假 | 病気休暇; 病欠
Official leave | 公假 | 公務休暇
Marriage leave; Wedding leave | 婚假 | 結婚休暇; 慶弔休暇(結婚)
Bereavement leave; Funeral leave; Compassionate leave | 喪假 | 忌引休暇; 忌引
Maternity leave | 產假 | 産休; 産前産後休暇
Paternity leave | 陪產假; 陪產檢及陪產假 | 配偶者出産休暇; 父親休暇
Parental leave; Childcare leave | 育嬰假; 育嬰留職停薪 | 育児休業; 育休 | 育儿假
Compensatory leave; Compensatory time off; Time off in lieu | 補休 | 代休; 振替休日 | 调休
Leave period; Period of leave; Dates of leave; Leave dates | 請假期間; 請假日期; 請假時間 | 休暇期間 | 请假时间
Reason for leave; Reason for absence | 請假事由; 請假原因; 請假理由 | 休暇の理由; 欠勤理由
Reason; Reasons | 事由; 原因; 理由 | 理由; 事由
Substitute; Deputy; Acting person; Job substitute | 職務代理人; 工作代理人; 代理人 | 業務代行者; 代理人
Supervisor; Department head; Head of department; Line manager; Manager | 單位主管; 部門主管; 主管; 直屬主管 | 所属長; 部門長; 上長 | 部门主管
Human resources; HR; HR department; Personnel department; Personnel | 人事單位; 人事; 人事部; 人事部門; 人資 | 人事部; 人事課; 人事 | 人事部
General manager | 總經理 | 総支配人; 社長 | 总经理
Approved; Approved by; Approval | 核准; 批准; 核准人; 批示 | 承認; 承認者 | 批准
Reviewed by; Checked by; Verified by | 複核; 覆核; 審核; 複核人; 審核人 | 確認者; 照査 | 复核
Prepared by | 製表; 製表人; 經辦; 經辦人; 承辦人 | 作成者; 担当 | 制表
Issued by; Issuer; Invoice issued by | 開票人; 開立人; 開票單位 | 発行者; 発行元 | 开票人
Payee; Beneficiary | 收款人; 受款人 | 受取人 | 收款人
Payer | 付款人; 繳款人 | 支払人 | 付款人
Seal; Company seal; Official seal; Stamp; Company stamp | 蓋章; 用印; 公司章; 印鑑; 印章 | 印; 社印; 捺印; 押印 | 盖章
Amount in words; In words | 大寫; 金額大寫; 大寫金額 | 漢数字; 金額(漢数字) | 大写
Amount in figures; In figures | 小寫; 金額小寫; 小寫金額 | 算用数字; 金額(算用数字) | 小写
Address, phone; Address and phone; Address and telephone number | 地址、電話; 地址及電話 | 住所・電話番号; 住所、電話番号
Bank and account number; Bank name and account number | 開戶行及帳號; 開戶銀行及帳號 | 取引銀行・口座番号; 銀行名・口座番号 | 开户行及账号
Taxpayer identification number; Taxpayer ID | 納稅人識別號; 統一社會信用代碼/納稅人識別號 | 納税者識別番号 | 纳税人识别号
Check code; Verification code | 校驗碼; 驗證碼 | 検証コード; 確認コード | 校验码
Page total; Total for this page | 本頁合計; 本頁小計 | 本ページ合計
Date of issue; Issue date; Issued on; Date issued | 發行日期; 核發日期; 簽發日期; 發證日期 | 発行日
Date of expiry; Expiry date; Expiration date; Expires; Exp. date | 有效期限; 到期日; 有效日期 | 有効期限 | 有效期至
Valid until; Valid through; Good through | 有效期限至; 有效期至 | 有効期限
Passport number; Passport no. | 護照號碼 | 旅券番号; パスポート番号
ID number; ID no.; Identity card number | 身分證字號; 身分證號碼; 身份證號碼; 身分證統一編號 | 身分証番号 | 身份证号码
Tax ID; VAT number; Tax identification number | 統一編號; 稅籍編號 | 納税者番号 | 税号
Company; Company name | 公司名稱; 公司 | 会社名
Department | 部門 | 部署
Position; Job title; Title | 職稱; 職位 | 役職
Remarks; Notes; Note; Comments | 備註; 附註 | 備考
Number; # | 編號; 號碼; 序號 | 番号
Not applicable; N/A | 不適用 | 該当なし
Yes | 是 | はい
No | 否 | いいえ
Page | 頁; 頁次 | ページ
Page # of #; #/# pages | 第#頁，共#頁; 第#頁,共#頁; 第#頁共#頁 | #/#ページ
Page # | 第#頁 | #ページ
Continued on next page; Please turn over; PTO | 續下頁; 請翻頁; 接下頁 | 次ページに続く
For office use only; Official use only | 以下由本公司填寫; 承辦單位專用; 以下由承辦人員填寫 | 事務処理欄
Please print clearly in block letters; Please print clearly; Please write clearly in block letters | 請以正楷清楚填寫; 請以正楷填寫 | 楷書ではっきりとご記入ください
I hereby declare that the information given above is true and correct; I declare that the above information is true and correct | 本人茲聲明以上所填資料均屬實; 本人特此聲明以上所填資料均屬真實無誤; 以上資料均屬實 | 上記の記載内容は事実に相違ありません
Application form | 申請表; 申請書 | 申請書
Registration form | 報名表; 登記表 | 登録用紙; 申込書
Certificate | 證明書; 證書 | 証明書
Receipt; Official receipt | 收據 | 領収書; レシート
Invoice | 發票; 帳單 | 請求書; 御請求書; ご請求書
Invoice copy; Customer's copy; Customer copy | 發票聯; 收執聯; 客戶聯 | お客様控え
Tax invoice | 統一發票; 稅務發票 | 適格請求書; 税務請求書 | 增值税发票
Quotation; Quote | 報價單 | 見積書; 御見積書; お見積書
Order confirmation; Confirmation of order | 訂單確認; 訂單確認書 | 注文確認書
Payment reminder; Reminder; Overdue notice | 催款通知; 繳款提醒; 催繳通知 | 督促状; お支払いのご案内
Credit note; Credit memo | 折讓單; 銷貨折讓單 | クレジットノート; 返品伝票 | 贷项通知单
Purchase order | 採購單; 訂購單 | 発注書; 注文書
Delivery note; Packing slip | 送貨單; 出貨單 | 納品書
Statement; Account statement; Bank statement; Statement of account | 對帳單 | 取引明細書 | 对账单
Contract; Agreement | 合約; 合約書; 契約; 契約書 | 契約書 | 合同
Lease agreement; Lease; Rental agreement; Tenancy agreement; Residential lease agreement | 租賃契約; 租賃契約書; 房屋租賃契約; 房屋租賃契約書; 租賃合約; 租約 | 賃貸借契約書; 建物賃貸借契約書 | 租赁合同
Employment contract; Employment agreement | 勞動契約; 聘僱契約 | 雇用契約書; 労働契約書 | 劳动合同
Sales contract; Sales agreement; Contract of sale | 買賣契約; 買賣合約; 買賣契約書 | 売買契約書 | 买卖合同
Service agreement; Service contract | 服務合約; 服務合約書; 服務契約書 | 業務委託契約書; サービス契約書 | 服务合同
Non-disclosure agreement; NDA; Confidentiality agreement; Mutual non-disclosure agreement | 保密協議書; 保密協議; 保密合約; 保密契約書 | 秘密保持契約書; 機密保持契約書 | 保密协议
Proforma invoice; Pro forma invoice | 形式發票; 預估發票 | 見積送り状; プロフォーマインボイス | 形式发票
Commercial invoice | 商業發票 | 商業送り状; コマーシャルインボイス | 商业发票
Packing list | 裝箱單 | 梱包明細書; パッキングリスト | 装箱单
Bill of lading | 提單; 海運提單 | 船荷証券 | 提单
Certificate of origin | 產地證明書; 原產地證明書; 產地證明 | 原産地証明書 | 原产地证明
Customs declaration; Customs declaration form | 報關單; 海關申報單 | 税関申告書; 携帯品・別送品申告書 | 报关单
Certificate of employment; Employment certificate; Proof of employment | 在職證明書; 在職證明; 工作證明; 服務證明書; 服務證明 | 在職証明書; 勤務証明書; 就労証明書 | 在职证明
Certificate of separation; Separation certificate | 離職證明書; 離職證明 | 退職証明書; 離職票 | 离职证明
Proof of income; Certificate of income | 收入證明; 所得證明; 薪資證明 | 所得証明書; 収入証明書 | 收入证明
Certificate of enrollment; Certificate of enrolment; Proof of enrollment | 在學證明書; 在學證明 | 在学証明書 | 在读证明; 在校证明
Transcript; Academic transcript; Transcript of records | 成績單; 成績證明書 | 成績証明書; 成績表 | 成绩单
Diploma; Degree certificate; Graduation certificate | 畢業證書; 學位證書 | 卒業証書; 学位記; 卒業証明書 | 毕业证书
Payslip; Pay slip; Pay stub; Salary slip | 薪資單; 薪資明細; 薪資明細表; 薪資條 | 給与明細書; 給与明細; 給料明細 | 工资单; 工资条
Business license; Business licence; Trade license | 營業執照; 營業登記證; 商業登記證 | 営業許可証 | 营业执照
Marriage certificate | 結婚證書; 結婚證明書 | 結婚証明書; 婚姻届受理証明書 | 结婚证
Birth certificate | 出生證明書; 出生證明 | 出生証明書 | 出生证明
Death certificate | 死亡證明書; 死亡證明 | 死亡証明書; 死亡診断書 | 死亡证明
Family register; Certified copy of family register | 戶籍謄本 | 戸籍謄本; 戸籍全部事項証明書 | 户籍誊本
Certificate of residence; Proof of residence | 居住證明 | 住民票; 住民票の写し | 居住证明
Résumé; Resume; CV; Curriculum vitae | 履歷表; 履歷 | 履歴書; 職務経歴書 | 简历
Affidavit; Statutory declaration | 切結書 | 誓約書; 宣誓書 | 声明书
Declaration | 聲明書; 聲明 | 申告書; 宣誓 | 声明
Consent form; Letter of consent | 同意書 | 同意書 | 同意书
Medical record; Medical records | 病歷 | 診療録; カルテ | 病历
Referral letter; Referral | 轉診單 | 紹介状; 診療情報提供書 | 转诊单
Insurance policy | 保險單; 保單 | 保険証券 | 保险单
Auto insurance policy; Car insurance policy; Motor insurance policy; Personal auto policy | 汽車保險單 | 自動車保険証券 | 汽车保险单
Personal auto policy declarations; Auto policy declarations | 汽車保險單摘要 | 自動車保険証券 | 汽车保险单摘要
Policy period; Policy term; Period of insurance | 保險期間; 保單期間 | 保険期間 | 保险期间
Named insured; Insured person; Insured; Name of insured | 被保險人 | 被保険者; 記名被保険者 | 被保险人
Policyholder; Policy holder; Policy owner | 要保人 | 保険契約者 | 投保人
Premium; Insurance premium | 保險費; 保費 | 保険料 | 保险费
Total premium; Total policy premium | 保險費合計; 總保險費 | 保険料合計 | 保险费合计
Coverage; Coverages | 承保項目; 承保範圍 | 補償内容; 補償項目 | 承保项目
Limit of liability; Limits of liability; Liability limit | 責任限額 | 支払限度額 | 责任限额
Limits; Limit | 限額 | 限度額 | 限额
Deductible | 自負額 | 免責金額 | 免赔额
Bodily injury liability | 體傷責任 | 対人賠償責任; 対人賠償 | 人身伤害责任
Property damage liability | 財損責任 | 対物賠償責任; 対物賠償 | 财产损失责任
Power of attorney; Letter of authorization | 委託書; 授權書 | 委任状
Terms and conditions; General terms and conditions | 條款與條件; 條款及細則 | 利用規約; 取引条件
Terms of payment; Payment terms | 付款條件; 付款條款 | 支払条件
Late applications will not be accepted; Late submissions will not be accepted | 逾期不受理; 逾期恕不受理; 逾期不予受理 | 期限後の受付はいたしません
Copayment; Co-payment; Patient's share | 部分負擔; 部分負擔金額 | 自己負担; 自己負担額
Transaction date; Date of transaction | 交易日期; 交易日; 交易時間 | 取引日; お取引日
Amount due for this period; Amount due this period | 本期應繳金額; 本期應繳總額; 本期應付金額 | 今回お支払額
Days of medication; Days' supply | 用藥天數; 給藥天數; 給藥日數 | 投薬日数
Article #; Section # | 第#條 | 第#条
Chapter # | 第#章 | 第#章
Paragraph # | 第#項; 第#款 | 第#項; 第#号
Part # | 第#編; 第#篇 | 第#編
Parties to this contract; Parties; The parties; The undersigned | 立契約書人; 立合約書人; 立合同人; 立書人; 契約當事人 | 契約当事者 | 签约双方
Appendix; Annex | 附錄; 附件 | 付録
Attachment; Enclosure; Encl. | 附件 | 添付書類
Tenant; Lessee | 承租人; 租客 | 借主
Landlord; Lessor | 出租人; 房東 | 貸主; 大家
Contract no.; Contract number; Agreement no.; Agreement number | 合約編號; 契約編號 | 契約番号 | 合同编号
This contract is made in two copies, one for each party | 本契約一式二份，由雙方各執一份為憑; 本合約一式兩份，雙方各執一份; 本契約書一式二份，雙方各執一份為憑; 本合同一式兩份，甲乙雙方各執一份; 本契約一式兩份，雙方各執乙份為憑 | 本契約書は2通作成し、各自1通を保有する; 本契約の成立を証するため、本書2通を作成し、甲乙各1通を保有する | 本合同一式两份，双方各执一份
Party A | 甲方 | 甲
Party B | 乙方 | 乙
In case of dispute, the parties agree that the court at the place of the property shall have jurisdiction | 如有爭議，雙方同意以房屋所在地之法院為管轄法院 | 本契約に関する紛争は、物件所在地の裁判所を管轄裁判所とする
Term; Lease term; Term of lease; Term of the lease | 租期; 租賃期間 | 契約期間 | 租期
Rent and deposit; Rent and security deposit | 租金與押金; 租金及押金 | 賃料と敷金
Governing law; Applicable law | 準據法 | 準拠法 | 适用法律
Termination; Termination of agreement; Termination of contract | 契約終止; 終止 | 契約の解除 | 合同终止
Utilities | 水電瓦斯費; 水電費 | 光熱費 | 水电煤气费
On moving out; When moving out | 搬離時 | 退去時
On moving in; When moving in | 入住時 | 入居時
Buyer; Purchaser | 買方; 購買方; 買受人 | 買主; 購入者 | 购买方
Seller | 賣方; 銷售方; 賣方名稱 | 売主; 販売者 | 销售方
Party A | 甲方 | 甲
Party B | 乙方 | 乙
Witness | 見證人 | 証人; 立会人
Order number; Order no.; Order # | 訂單編號; 訂單號碼 | 注文番号
Invoice number; Invoice no.; Invoice # | 發票號碼; 發票編號 | 請求書番号; 請求番号; ご請求番号
Invoice date; Date of invoice | 發票日期; 開票日期 | 請求日
Order date | 訂購日期; 訂單日期 | 注文日
Date of service; Service date | 服務日期 | サービス提供日
Delivery date; Date of delivery | 交貨日期; 送貨日期; 到貨日期 | 納品日; 配達日
Bank details; Banking details; Payment details | 匯款帳戶; 銀行帳戶資料 | 振込先; お振込先 | 收款账户
Customer number; Customer no.; Customer ID | 客戶編號; 客戶代號 | お客様番号
Customer; Client | 客戶; 顧客 | お客様
Reference number; Reference; Ref. no.; Ref. | 參考編號; 案號 | 整理番号; 照会番号
Account number; Account no. | 帳號; 帳戶號碼 | 口座番号
Account name; Account holder | 戶名 | 口座名義
Bank | 銀行 | 銀行
Branch | 分行 | 支店
Bill to; Billed to; Billing address | 帳單地址; 付款人 | 請求先
Ship to; Shipping address; Delivery address | 送貨地址; 收件地址 | 配送先; お届け先 | 收货地址
Item number; Item no.; Article number; Article no.; Product code; Product no.; SKU | 品號; 料號; 貨號; 商品編號; 產品編號 | 品番; 商品番号; 商品コード | 货号
Item; Items; Pos; Pos. | 項目; 品項; 品名; 項目名稱 | 品目; 項目
Goods or taxable services; Description of goods or services; Goods and services | 貨物或應稅勞務、服務名稱; 貨物或應稅勞務名稱; 貨物及服務名稱 | 品名・役務名 | 货物或应税劳务、服务名称
Specification; Specifications; Spec.; Specs | 規格; 規格型號 | 仕様; 規格 | 规格型号
Pack; Packs; Package; Packages; pkg; pkg. | 包; 包裝 | パック; 袋
Inventory list; Stock list; Inventory | 庫存清單; 盤點表; 盤點清單 | 在庫一覧; 棚卸表 | 库存清单
Stock; In stock; Quantity in stock; Current stock | 庫存; 庫存量; 現有庫存 | 在庫; 在庫数 | 库存
Minimum stock; Reorder level; Min. stock | 安全庫存; 最低庫存 | 最低在庫; 発注点
Warehouse | 倉庫 | 倉庫 | 仓库
Storage location; Bin location; Shelf | 儲位; 庫位; 貨架 | 棚番; 保管場所 | 库位
Description | 說明; 品名規格; 摘要 | 内容; 摘要
Quantity; Qty; Qty. | 數量 | 数量
Unit; UOM | 單位 | 単位
pcs; pcs.; pc; pc. | 件; 個; 支; 隻; 只; 顆 | 個; 本; 点
unit | 台 | 台
box; boxes | 箱; 盒 | 箱
set; sets | 套; 組 | セット; 組
sheet; sheets | 張 | 枚
bottle; bottles | 瓶 | 瓶
roll; rolls | 卷; 捲 | 巻
pair; pairs | 雙; 對 | 組
dozen | 打 | ダース
lot; lots | 批; 式 | ロット; 式
item | 項 | 点
copies | 份 | 部
times | 次 | 回
month; months | 月 | か月
year; years | 年 | 年
day; days | 天 | 日
night; nights | 晚 | 泊
person; persons | 人; 位 | 名; 人
Bag; Bags | 袋 | 袋
hrs; hrs. | 小時 | 時間
Flat rate; Lump sum; Flat fee | 一式; 統包 | 一式
Net amount; Net total; Total net; Net | 未稅金額; 淨額 | 税抜金額 | 不含税金额
Gross amount; Gross total; Total gross; Total incl. VAT; Total including tax | 含稅總額; 含稅金額 | 税込金額 | 价税合计
Unit price; Price per unit; Rate | 單價 | 単価
Price | 價格; 售價 | 価格; 値段
Amount | 金額 | 金額
Subtotal; Sub-total; Sub total | 小計 | 小計
Total; Grand total; Total amount; Sum total | 總計; 合計; 總額; 總金額 | 合計; 総計
Discount | 折扣; 折讓 | 割引; 値引
Tax rate; VAT rate | 稅率 | 税率
Tax rate/levy rate | 稅率/徵收率 | 税率/徴収率 | 税率/征收率
Tax amount; Amount of tax | 稅額 | 税額
Tax | 稅金 | 税
VAT; Sales tax; GST | 營業稅; 加值稅; 增值稅 | 消費税
Tax included; Including tax; VAT included | 含稅 | 税込; 税込み
Tax excluded; Excluding tax; Plus tax | 未稅; 稅外加; 不含稅 | 税抜; 税別; 税抜き
Service charge | 服務費 | サービス料
Handling fee; Processing fee; Administration fee | 手續費; 處理費 | 手数料; 事務手数料
Fee; Fees; Charge; Charges; Rates | 費用; 收費; 收費標準; 費率 | 料金; 料金表
Shipping; Shipping fee; Delivery fee; Postage | 運費 | 送料
Deposit; Security deposit | 押金; 訂金; 保證金 | 保証金; 敷金; 手付金
Rent; Monthly rent | 租金; 月租; 每月租金 | 家賃; 賃料
Balance; Account balance | 餘額; 結餘; 帳戶餘額 | 残高; 差引残高 | 余额
Balance due; Outstanding balance | 應付餘額; 尾款 | 差引請求額 | 应付余额
Amount due; Total due; Total amount due; Total payable; Total amount payable | 應付總額; 應付金額; 應繳總額; 應繳金額 | 請求額; お支払い金額; ご請求金額
Amount paid | 已付金額 | 支払済; お預かり
Paid | 已付款; 已付 | 支払済み
Minimum payment; Minimum payment due; Minimum amount due | 最低應繳金額 | 最低支払額 | 最低还款额
Due date; Payment due date; Payment due | 繳款期限; 付款期限; 繳款截止日 | 支払期限; お支払期限 | 付款截止日
Late fee; Late payment fee | 滯納金; 逾期費用 | 延滞料; 遅延損害金
Cash | 現金 | 現金
Change; Change due | 找零 | お釣り; おつり
Credit card | 信用卡 | クレジットカード
Debit card | 簽帳金融卡; 金融卡 | デビットカード | 借记卡
Bank transfer; Wire transfer | 銀行轉帳; 匯款 | 銀行振込 | 银行转账
Payment method; Method of payment; Paid by | 付款方式; 支付方式; 繳款方式; 繳費方式 | 支払方法; お支払い方法
Refund | 退款 | 返金
Cashier | 收銀員; 收銀台 | レジ; レジ担当
Thank you for your purchase; Thank you for shopping with us | 感謝您的購買; 謝謝惠顧 | お買い上げありがとうございます
Thank you; Thanks | 謝謝; 感謝您 | ありがとうございます; ありがとうございました
Please keep this receipt; Please retain this receipt | 請保留本收據; 請妥善保存本收據 | このレシートは保管してください
Interest rate | 利率 | 金利; 利率
Annual percentage rate; APR | 年利率; 年百分率 | 実質年率
Savings account | 儲蓄帳戶; 存款帳戶 | 普通預金口座; 貯蓄口座
Current account; Checking account | 支票帳戶; 活期存款帳戶 | 当座預金口座
Deposits | 存入; 存款 | お預入れ
Withdrawals; Withdrawal | 提款; 支出 | お引出し; 出金
Opening balance; Previous balance | 前期餘額; 上期餘額; 上期結餘; 前期結餘; 期初餘額 | 前回残高; 繰越残高
Closing balance; New balance | 本期餘額; 期末餘額; 本期結餘 | 今回残高
Transfer in; Incoming transfer; Transfer received | 轉帳存入; 轉入 | 振込入金 | 转账存入
Transfer out; Outgoing transfer; Transfer sent | 轉帳支出; 轉出 | 振込出金 | 转账支出
ATM withdrawal; ATM withdrawals; Cash withdrawal; Cash withdrawals | ATM提款; 現金提款; 跨行提款; 自動櫃員機提款 | ATM出金; ATM引出し | ATM取款
Cash deposit; Cash deposits | 現金存入; 現金存款 | 現金預入れ | 现金存款
Direct debit; Automatic payment; Autopay | 自動扣繳; 自動扣款; 代扣; 代繳 | 口座振替; 自動引落し | 自动扣款
Electricity bill; Electricity; Electric bill | 電費; 代繳電費 | 電気料金; 電気代 | 电费
Water bill | 水費; 代繳水費 | 水道料金; 水道代 | 水费
Gas bill | 瓦斯費; 代繳瓦斯費; 燃氣費 | ガス料金; ガス代 | 燃气费
Phone bill; Telephone bill | 電話費; 電信費; 代繳電信費; 代繳電話費 | 電話料金; 電話代 | 电话费
Salary; Wages; Wage; Salary payment; Payroll | 薪資; 薪資轉帳; 薪水; 工資 | 給与; 給料 | 工资
Credit card payment; Credit card bill | 信用卡繳款; 繳信用卡費; 信用卡費; 信用卡款 | クレジットカード支払; カード引落し | 信用卡还款
Interest; Interest paid; Interest earned | 利息; 存款利息; 利息收入 | 利息; お利息
Statement period; Billing period; Period covered | 對帳期間; 帳單期間; 計費期間 | 明細期間; ご利用期間 | 账单周期
Transaction details; Transactions; Transaction history | 交易明細; 往來明細 | 取引明細; お取引明細 | 交易明细
Dear Sir or Madam; Dear Sir/Madam; To whom it may concern | 敬啟者; 您好 | 拝啓; ご担当者様 | 尊敬的先生/女士
Dear customer; Dear valued customer; Dear customers | 親愛的客戶您好; 親愛的顧客您好; 親愛的客戶; 親愛的顧客 | お客様各位
Yours sincerely; Sincerely; Yours faithfully; Yours truly; Sincerely yours; Kind regards; Best regards; Regards; With kind regards | 敬上; 此致; 敬祝商祺; 順頌商祺 | 敬具; よろしくお願いいたします | 此致敬礼
Subject; Re | 主旨; 主題 | 件名 | 事由
From | 寄件人; 寄件者 | 差出人
To | 收件人; 收件者 | 宛先
Notice; Important notice | 通知; 重要通知; 公告; 啟事 | お知らせ; 重要なお知らせ
To our guests; For our guests; Dear guests; Dear guest | 致各位住客; 敬告住客; 致貴賓 | ご宿泊のお客様へ; お客様へ | 致各位住客
Water outage; Water supply interruption; Water cut | 停水; 停水通知; 停水公告 | 断水; 断水のお知らせ
Time of the water outage; Water outage time | 停水時間 | 断水時間
Power outage; Power cut | 停電; 停電通知; 停電公告 | 停電; 停電のお知らせ
Time of the power outage; Power outage time | 停電時間 | 停電時間
# nights, # days; # nights and # days; # nights/# days | #2 #天#夜 | #泊#日
Before day # of each month; By day # of each month | 每月#日前; 每月#號前; 每月#日以前 | 毎月#日まで; 毎月#日までに
Day # of each month; On day # of each month | 每月#日; 每月#號 | 毎月#日
Urgent | 緊急; 急件 | 至急
Confidential; Strictly confidential | 機密; 密件 | 機密; 親展; 社外秘
Draft | 草稿 | 草案; 下書き
Copy | 副本; 影本 | 写し; コピー | 副本
Original | 正本; 原本 | 原本
Take # tablet # times a day after meals; Take # tablet # times daily after meals; Take # tablets # times a day after meals; Take # tablets # times daily after meals | #2每日#次，每次#錠，飯後服用 | #2 1日#回、1回#錠を食後に服用してください; #2 1日#回、1回#錠を食後に服用
Take # tablet # times a day before meals; Take # tablets # times a day before meals; Take # tablets # times daily before meals | #2每日#次，每次#錠，飯前服用 | #2 1日#回、1回#錠を食前に服用してください; #2 1日#回、1回#錠を食前に服用
Take # tablet # times a day; Take # tablets # times a day; Take # tablet # times daily; Take # tablets # times daily | #2每日#次，每次#錠 | #2 1日#回、1回#錠を服用してください; #2 1日#回、1回#錠を服用
Take # capsule # times a day after meals; Take # capsules # times a day after meals; Take # capsules # times daily after meals | #2每日#次，每次#粒膠囊，飯後服用 | #2 1日#回、1回#カプセルを食後に服用
Take # tablet once a day; Take # tablet once daily; Take # tablets once daily | 每日一次，每次#錠 | 1日1回、#錠を服用
# times daily; # times a day; # times per day | 每日#次; 一日#次; 每天#次 | 1日#回
Once daily; Once a day | 每日一次; 每天一次 | 1日1回
Do not take more than # tablets in # hours; Do not exceed # tablets in # hours | #2#小時內請勿服用超過#錠; #2#小時內不要服用超過#錠; #2#小時內勿服用超過#錠 | #2#時間以内に#錠を超えて服用しないでください
Before meals | 飯前; 餐前 | 食前
After meals | 飯後; 餐後 | 食後
At bedtime; Before bedtime | 睡前 | 就寝前; 寝る前
With food; Take with food | 隨餐服用 | 食事と一緒に服用
As needed; When needed | 需要時使用; 必要時 | 必要に応じて; 頓服
Dosage; Dose; How to use; Directions; Directions for use; Usage | 用法用量; 用法與用量; 使用方法; 用法; 用量 | 用法・用量; 使用方法; 使い方
Indications; Uses | 適應症; 用途 | 効能・効果; 効能; 適応症
Side effects; Possible side effects; Adverse reactions | 副作用; 可能的副作用; 不良反應 | 副作用
Contraindications | 禁忌; 禁忌症 | 禁忌
Warnings; Warning | 警告; 警語 | 警告
Precautions; Cautions | 注意事項; 使用注意事項 | 使用上の注意; 注意事項
Caution; Attention | 注意 | 注意
Danger | 危險 | 危険
Requests | 請您配合 | お願い
Active ingredient; Active ingredients | 有效成分; 主成分 | 有効成分
Ingredients | 成分; 原料; 配料 | 原材料名; 原材料; 成分 | 配料
Storage; How to store | 保存方法; 保存方式; 儲存方式 | 保存方法
Keep out of the reach of children; Keep out of reach of children; Keep away from children | 請置於兒童無法取得之處; 請放置於兒童無法取得之處; 請放在兒童無法取得的地方; 避免兒童接觸 | お子様の手の届かないところに保管してください | 请放在儿童接触不到的地方
Store in a cool, dry place; Store in a cool dry place; Keep in a cool, dry place | 請存放於陰涼乾燥處; 請置於陰涼乾燥處; 存放於陰涼乾燥處 | 涼しく乾燥した場所に保管してください
Store below #°C; Do not store above #°C | 請存放於#°C以下; 請保存於#°C以下 | #°C以下で保存してください
Store at room temperature | 請於室溫保存; 室溫保存 | 常温で保存してください; 常温保存
Protect from light; Keep away from light | 避光保存; 請避免光線照射 | 遮光して保存してください
Keep away from direct sunlight; Avoid direct sunlight | 避免陽光直射; 請避免陽光直射 | 直射日光を避けてください; 直射日光を避けて保存
Shake well before use; Shake well before using | 使用前請搖勻; 使用前搖勻 | 使用前によく振ってください
For external use only | 僅供外用; 限外用 | 外用のみ
Do not swallow | 請勿吞食 | 飲み込まないでください
Prescription only; Prescription only medicine | 處方藥; 本藥須由醫師處方使用 | 処方箋医薬品
Consult your doctor; Consult a doctor; Ask your doctor | 請諮詢醫師; 請洽詢醫師 | 医師にご相談ください
Read the package leaflet before use; Read the instructions before use; Read instructions carefully before use | 使用前請詳閱說明書; 使用前請詳閱仿單 | 使用前に説明書をよくお読みください
Keep refrigerated; Refrigerate; Store in the refrigerator | 請冷藏; 冷藏保存; 需冷藏 | 要冷蔵; 冷蔵庫で保存してください
Keep frozen | 冷凍保存; 請冷凍保存 | 要冷凍
Refrigerate after opening; Keep refrigerated after opening | 開封後請冷藏 | 開封後は要冷蔵; 開封後は冷蔵庫で保存してください
Net weight; Net wt.; Net wt | 淨重; 內容量 | 内容量; 正味重量
Net weight # g; Net wt. # g; Net wt # g | 淨重#公克; 淨重#克 | 内容量 #g | 净重#克
Net volume; Net contents; Contents | 容量; 內容物; 內容量 | 内容量
Best before; Best before date; Best by; BBE | 賞味期限; 最佳賞味期; 最佳食用期限 | 賞味期限 | 最佳食用日期
Best before: see bottom of can; Best before see bottom of can | 有效日期：標示於罐底; 賞味期限：標示於罐底 | 賞味期限：缶底に記載
Use by; Use-by date; EXP; Exp. | 有效日期; 有效期限; 保存期限; 使用期限 | 消費期限; 使用期限 | 保质期至
Shelf life | 保存期限; 保存期間 | 保存期間 | 保质期
Manufacturing date; Production date; Date of manufacture; MFG; Mfg. date; MFD | 製造日期; 生產日期 | 製造日; 製造年月日 | 生产日期
Manufacturer; Manufactured by | 製造商; 製造廠商; 製造廠 | 製造者; 製造元 | 生产商
Importer; Imported by | 進口商 | 輸入者
Distributor; Distributed by | 經銷商 | 販売元; 販売者
Country of origin; Origin | 原產地; 產地 | 原産国; 原産地
Lot number; Batch number; Lot no.; Batch no.; Lot; Batch | 批號 | ロット番号; 製造番号
Serial number; Serial no.; S/N | 序號 | シリアル番号; 製造番号
Model; Model no.; Model number | 型號 | 型番; 型式
Size | 尺寸; 尺碼 | サイズ
Color; Colour | 顏色 | 色; カラー
Made in Taiwan | 臺灣製造; 台灣製造; 臺灣製; 台灣製 | 台湾製
Made in China | 中國製造; 中國製 | 中国製
Made in Japan | 日本製造; 日本製 | 日本製
Nutrition facts; Nutrition information; Nutritional information | 營養標示; 營養成分 | 栄養成分表示 | 营养成分表
Calories; Energy | 熱量 | 熱量; エネルギー; カロリー
Protein | 蛋白質 | たんぱく質
Fat; Total fat | 脂肪; 總脂肪 | 脂質
Saturated fat | 飽和脂肪 | 飽和脂肪酸
Trans fat | 反式脂肪 | トランス脂肪酸
Carbohydrate; Carbohydrates; Total carbohydrate | 碳水化合物 | 炭水化物
Sugar; Sugars | 糖 | 糖類; 砂糖
Sodium | 鈉 | ナトリウム
Salt | 鹽 | 食塩; 食塩相当量; 塩
Serving size; Per serving | 每份; 每一份量 | 1食分あたり
Allergens; Allergen information; Allergy information | 過敏原資訊; 過敏原 | アレルギー情報; アレルゲン
May contain traces of nuts; May contain nuts | 可能含有微量堅果 | 微量のナッツ類を含む場合があります
Hand wash cold; Hand wash in cold water; Hand wash only | 冷水手洗; 請手洗 | 冷水で手洗い; 手洗いしてください
Machine wash cold | 冷水機洗 | 冷水で洗濯機洗い可
Do not bleach | 不可漂白; 請勿漂白 | 漂白しないでください; 漂白不可
Do not iron | 不可熨燙; 請勿熨燙 | アイロン不可
Do not tumble dry | 不可烘乾; 請勿烘乾 | タンブル乾燥不可
Lay flat to dry; Dry flat | 平放晾乾 | 平干しにしてください
Dry clean only | 僅限乾洗; 只可乾洗 | ドライクリーニングのみ
Flammable; Highly flammable; Inflammable | 易燃; 易燃物 | 火気厳禁; 可燃性
Keep away from heat and open flames; Keep away from heat and open flame; Keep away from fire | 請遠離熱源及明火; 遠離火源; 請遠離火源 | 熱や火気を避けてください
Recycle; Please recycle | 請回收; 資源回收 | リサイクル
Menu | 菜單 | メニュー; お品書き
Drinks menu | 飲料單 | ドリンクメニュー
Starters; Appetizers; Appetisers | 開胃菜; 前菜 | 前菜
Soup; Soups | 湯; 湯品 | スープ
Salads; Salad | 沙拉 | サラダ
Main courses; Main course; Mains; Main dishes; Entrees; Entrées | 主菜; 主餐 | メイン料理; メインディッシュ
Side dishes; Sides | 配菜; 小菜; 附餐 | サイドメニュー; 副菜
Desserts; Dessert | 甜點 | デザート
Beverages; Drinks; Beverage | 飲料; 飲品 | お飲み物; 飲み物; ドリンク
Hot drinks | 熱飲 | ホットドリンク
Cold drinks | 冷飲 | コールドドリンク
Noodles | 麵類; 麵食 | 麺類
Rice; Rice dishes | 飯類 | ご飯もの
Seafood | 海鮮 | 海鮮; シーフード
Vegetables | 蔬菜; 時蔬 | 野菜
Vegetarian | 素食 | ベジタリアン
Vegan | 純素; 全素 | ヴィーガン
Spicy | 辣; 辣味 | 辛口; 辛い
Today's special; Today's specials; Daily special; Special of the day | 今日特餐; 本日特餐; 今日推薦 | 本日のおすすめ; 日替わり
Set meal; Set menu; Combo | 套餐 | 定食; セットメニュー; セット
Breakfast | 早餐 | 朝食; モーニング
Lunch | 午餐 | ランチ; 昼食
Dinner | 晚餐 | ディナー; 夕食
Takeaway; Take away; Takeout; To go; Take out | 外帶 | テイクアウト; お持ち帰り | 外带
For here; Dine in; Eat in | 內用 | 店内; イートイン; 店内飲食 | 堂食
Bill, please; The bill, please | 請結帳; 買單 | お会計お願いします
Braised beef noodle soup; Beef noodle soup; Taiwanese beef noodle soup | 紅燒牛肉麵; 牛肉麵 | 牛肉麺
Soup dumplings; Xiaolongbao; Steamed soup dumplings | 小籠包; 小籠湯包 | 小籠包
Braised pork rice; Braised pork over rice | 滷肉飯; 魯肉飯 | ルーロー飯
Fried chicken cutlet; Large fried chicken cutlet | 炸雞排; 雞排 | 台湾風フライドチキン
Oyster omelette | 蚵仔煎; 蠔油煎 | 牡蠣オムレツ
Stinky tofu | 臭豆腐 | 臭豆腐
Mapo tofu | 麻婆豆腐 | 麻婆豆腐
Kung Pao chicken | 宮保雞丁 | 鶏肉のピリ辛ピーナッツ炒め; 宮保鶏丁
Sweet and sour pork | 糖醋排骨; 糖醋里肌; 咕咾肉 | 酢豚
Egg fried rice; Fried rice; Fried rice with egg | 蛋炒飯; 炒飯 | チャーハン; 炒飯
Fried noodles; Stir-fried noodles; Chow mein | 炒麵 | 焼きそば
Wonton soup | 餛飩湯; 雲吞湯 | ワンタンスープ
Hot and sour soup | 酸辣湯 | 酸辣湯
Steamed pork dumplings | 豬肉蒸餃 | 豚肉の蒸し餃子
Pan-fried dumplings; Potstickers | 鍋貼; 煎餃 | 焼き餃子; 餃子
Boiled dumplings; Dumplings | 水餃; 餃子 | 水餃子
Spring rolls; Spring roll | 春捲 | 春巻き
Scallion pancake; Spring onion pancake | 蔥油餅; 蔥抓餅 | ネギ餅
Peking duck; Roast duck | 北京烤鴨; 烤鴨 | 北京ダック
Steamed fish | 清蒸魚; 清蒸鮮魚 | 蒸し魚
Stir-fried seasonal vegetables; Seasonal vegetables | 炒時蔬; 清炒時蔬; 炒青菜; 燙青菜 | 季節の野菜炒め
Stir-fried seasonal vegetables with garlic; Seasonal vegetables with garlic; Garlic seasonal vegetables | 蒜炒時蔬; 蒜香時蔬; 蒜蓉時蔬 | 季節野菜のにんにく炒め
White rice; Steamed rice | 白飯; 米飯 | ご飯; ライス; 白ご飯
Congee; Rice porridge | 粥; 稀飯 | お粥
Hot pot | 火鍋 | 火鍋; 鍋
Small | 小; 小份; 小碗; 小杯 | 小; 小盛り
Medium | 中; 中份; 中碗; 中杯 | 中; 並盛り
Large | 大; 大份; 大碗; 大杯 | 大; 大盛り
Bubble tea; Pearl milk tea; Boba milk tea | 珍珠奶茶; 波霸奶茶 | タピオカミルクティー
Milk tea | 奶茶 | ミルクティー
Black tea | 紅茶 | 紅茶
Green tea | 綠茶 | 緑茶; お茶
Oolong tea | 烏龍茶 | ウーロン茶
Iced lemon tea | 冰檸檬紅茶; 凍檸茶 | アイスレモンティー
Soy milk | 豆漿 | 豆乳
Coffee | 咖啡 | コーヒー
Water; Mineral water | 礦泉水; 水 | お水; ミネラルウォーター; 水
Beer | 啤酒 | ビール
Red wine | 紅酒 | 赤ワイン | 红葡萄酒
White wine | 白酒; 白葡萄酒 | 白ワイン | 白葡萄酒
Juice; Fruit juice | 果汁 | ジュース; フルーツジュース
Less sugar; Half sugar | 少糖; 半糖 | 甘さ控えめ
No sugar; Sugar-free; Unsweetened | 無糖 | 無糖; 砂糖なし
Less ice | 少冰 | 氷少なめ
No ice | 去冰 | 氷なし
Beef | 牛肉 | 牛肉
Pork | 豬肉 | 豚肉
Chicken | 雞肉 | 鶏肉
Fish | 魚 | 魚
Shrimp; Prawns | 蝦; 蝦子 | 海老; エビ
Eggs; Egg | 雞蛋; 蛋 | 卵; 玉子
Tofu | 豆腐 | 豆腐
Caesar salad | 凱薩沙拉 | シーザーサラダ | 凯撒沙拉
Grilled salmon | 烤鮭魚 | 鮭の塩焼き; サーモンのグリル
French fries; Fries; Chips | 薯條 | フライドポテト
Cheesecake | 起司蛋糕; 乳酪蛋糕 | チーズケーキ | 芝士蛋糕
Ice cream | 冰淇淋 | アイスクリーム
Push | 推 | 押す
Pull | 拉 | 引く
Push to open | 推開 | 押して開ける
Open | 營業中; 開啟 | 営業中 | 营业中
Closed | 休息中; 打烊; 本日公休 | 準備中; 閉店; 本日休業; 本日休診 | 休息中
Closed on Mondays; Closed Mondays | 週一公休; 星期一公休 | 月曜定休; 月曜日定休
Closed on Mondays and public holidays; Closed Mondays and public holidays | 週一及國定假日公休 | 月曜日・祝日休業; 月曜・祝日定休 | 周一及法定节假日休息
Opening hours; Business hours; Hours; Open hours; Hours of operation | 營業時間; 服務時間; 開放時間 | 営業時間; 受付時間; 開館時間
Entrance; Way in; Enter | 入口 | 入口
Exit; Way out | 出口 | 出口
Emergency exit; Fire exit | 緊急出口; 安全門; 逃生門 | 非常口 | 安全出口
Emergency exit only. Alarm will sound; Emergency exit only alarm will sound | 僅供緊急逃生使用，開啟時警報會響 | 非常口専用。開けると警報が鳴ります
No entry; Do not enter; No admittance | 禁止進入; 請勿進入; 禁止入內 | 立入禁止; 進入禁止
Staff only; Employees only; Authorized personnel only; Authorised personnel only; No entry for unauthorized persons | 非工作人員請勿進入; 閒人勿進; 員工專用; 非工作人員禁止進入 | 関係者以外立入禁止; スタッフ専用
Private; Private property | 私人土地; 私人產業 | 私有地
No smoking; Smoking prohibited | 禁止吸菸; 禁菸; 請勿吸菸; 禁止吸煙 | 禁煙 | 禁止吸烟
Smoking area | 吸菸區 | 喫煙所; 喫煙エリア
No parking; Parking prohibited | 禁止停車; 請勿停車 | 駐車禁止 | 禁止停车
No parking at any time | 全天禁止停車; 任何時間禁止停車 | 終日駐車禁止
Vehicles will be towed at owner's expense; Violators will be towed at owner's expense | 違者拖吊，費用由車主負擔; 違規停車將拖吊，費用由車主負擔 | 違反車両は所有者の費用負担でレッカー移動します | 违者拖车，费用由车主承担
Parking; Car park; Parking lot | 停車場 | 駐車場
No photography; No photos; Photography prohibited | 禁止拍照; 請勿拍照; 禁止攝影 | 撮影禁止; 写真撮影禁止
No food or drink; No eating or drinking; No food or drinks allowed | 禁止飲食; 請勿飲食 | 飲食禁止; 飲食はご遠慮ください
No pets; No pets allowed; No dogs allowed | 禁止攜帶寵物; 寵物勿入 | ペット同伴禁止
Caution: wet floor; Wet floor; Caution wet floor; Slippery when wet; Slippery floor | 小心地滑; 地面濕滑; 小心地面濕滑 | 足元注意; 床が濡れています; 足元注意、床が濡れています; 滑りやすいのでご注意ください
Mind the step; Watch your step | 小心台階; 小心階梯; 小心腳步; 請小心腳步; 注意台階 | 段差注意; 足元にご注意ください
Mind the gap; Mind the gap between the train and the platform; Please mind the gap; Please mind the gap between the train and the platform | 小心月台間隙; 請注意列車與月台間的空隙; 請小心月台間隙 | 電車とホームの間にご注意ください
Mind your head; Watch your head | 小心碰頭; 小心頭部 | 頭上注意
Danger: high voltage; High voltage; Danger high voltage | 高壓危險; 高壓電危險 | 高圧危険; 高電圧危険
Do not touch; Please do not touch | 請勿觸摸; 請勿碰觸; 禁止觸摸 | 触らないでください; お手を触れないでください
Out of order; Out of service | 故障; 故障待修; 暫停使用; 暫停服務 | 故障中; 使用中止
Under construction | 施工中 | 工事中
Beware of the dog; Beware of dog | 內有惡犬 | 猛犬注意
Keep quiet; Quiet please; Silence | 請保持安靜; 肅靜 | お静かに
Please queue here; Queue here; Line up here | 請在此排隊 | ここにお並びください
Please take a number; Take a number | 請抽號碼牌; 請取號碼牌 | 番号札をお取りください
Please take a number and wait to be called | 請抽號碼牌等候叫號 | 番号札を取ってお待ちください
Information; Information desk; Information counter | 服務台; 詢問處; 旅客服務中心 | 案内所; インフォメーション
Reception; Front desk | 櫃檯; 接待處; 櫃台 | 受付; フロント | 前台
Toilet; Toilets; Restroom; Restrooms; Bathroom; WC; Washroom | 洗手間; 廁所; 化妝室 | お手洗い; トイレ; 化粧室
Men; Gentlemen; Gents | 男廁; 男士 | 男性; 男子
Women; Ladies | 女廁; 女士 | 女性; 女子
Elevator; Lift | 電梯; 升降機 | エレベーター
Escalator | 手扶梯; 電扶梯 | エスカレーター
Stairs | 樓梯 | 階段
# floor; #F; Floor #; Level # | #樓 | #階
Ground floor | 一樓 | 1階
Basement | 地下室 | 地下
Meeting room; Conference room | 會議室 | 会議室
Fire extinguisher | 滅火器 | 消火器
First aid | 急救 | 応急手当; 救急箱
Free Wi-Fi; Free WiFi | 免費Wi-Fi; 免費無線網路 | 無料Wi-Fi
Sold out | 售完; 已售完; 售罄 | 売り切れ; 完売
On sale; Sale | 特價; 特賣; 促銷 | セール; 特価; 特売
Free; Free of charge | 免費 | 無料
Free admission; Admission free | 免費入場; 免費參觀 | 入場無料
Reserved | 已預約; 保留席; 已訂位 | 予約席; 予約済み
For sale | 出售 | 売り物; 売ります
For rent; To let | 出租; 招租 | 貸します; 入居者募集; テナント募集
Ticket; Tickets | 車票; 門票; 票 | 切符; チケット; 乗車券 | 票
Admission ticket; Admission | 入場券; 門票 | 入場券
One way; One-way; Single | 單程 | 片道
One-way ticket; Single ticket | 單程票 | 片道切符
Round trip; Return | 來回; 往返 | 往復
Return ticket; Round-trip ticket | 來回票; 去回票 | 往復切符
Adult; Adults | 成人; 全票 | 大人
Child; Children | 兒童; 孩童 | 小人; 子供; こども
Senior; Seniors | 敬老; 長者; 敬老票 | シニア; 高齢者
Student; Students | 學生 | 学生
Departure; Departures; Dep. | 出發; 出境; 起飛 | 出発
Arrival; Arrivals; Arr. | 抵達; 入境; 到達 | 到着
Departure time | 出發時間; 發車時間 | 出発時刻
Arrival time | 抵達時間; 到達時間 | 到着時刻
Boarding pass | 登機證 | 搭乗券 | 登机牌
Boarding time | 登機時間 | 搭乗時刻
Boarding gate; Gate | 登機門 | 搭乗口; ゲート | 登机口
Flight; Flight no.; Flight number | 航班; 航班編號; 班機 | 便名
Seat; Seat no. | 座位; 座號 | 座席; 座席番号
Class | 艙等; 車廂等級 | クラス
Passenger; Passenger name | 旅客; 旅客姓名; 乘客 | 乗客; 搭乗者名
Baggage; Luggage | 行李 | 荷物; 手荷物
Baggage claim; Baggage reclaim | 行李提領; 行李提領處 | 手荷物受取所 | 行李提取处
Customs | 海關 | 税関
Immigration; Passport control | 入境審查; 護照查驗; 證照查驗 | 入国審査
Platform; Platform # | 月台; 第#月台 | ホーム; #番線 | 站台
Bus stop | 公車站; 公車站牌; 巴士站 | バス停 | 公交车站
Train station; Station; Railway station | 車站; 火車站 | 駅
Airport | 機場 | 空港
Taxi | 計程車 | タクシー
Check-in; Check in | 入住; 報到; 登機報到 | チェックイン
Check-out; Check out; Checkout | 退房 | チェックアウト
Check-in time | 入住時間 | チェックイン時刻
Check-out time | 退房時間 | チェックアウト時刻
Room; Room number; Room no. | 房號; 房間號碼; 房間 | 部屋番号; 部屋
Do not disturb; Please do not disturb | 請勿打擾 | 起こさないでください
Timetable; Schedule | 時刻表; 課表; 行程表 | 時刻表; 時間割
Monday; Mon; Mon. | 星期一; 週一 | 月曜日; 月
Tuesday; Tue; Tues; Tue. | 星期二; 週二 | 火曜日; 火
Wednesday; Wed; Wed. | 星期三; 週三 | 水曜日; 水
Thursday; Thu; Thurs; Thu. | 星期四; 週四 | 木曜日; 木
Friday; Fri; Fri. | 星期五; 週五 | 金曜日; 金
Saturday; Sat; Sat. | 星期六; 週六 | 土曜日; 土
Sunday; Sun; Sun. | 星期日; 週日; 星期天 | 日曜日; 日
Weekdays; Monday to Friday; Mon-Fri; Monday-Friday; Mon - Fri | 週一至週五; 星期一至星期五; 平日 | 平日; 月曜日~金曜日
Weekends; Weekend | 週末 | 週末; 土日
Public holidays; Public holiday; National holidays; Holidays | 國定假日; 例假日 | 祝日; 祝祭日 | 法定节假日
Daily; Every day | 每日; 每天 | 毎日; 日替わり
Morning | 上午; 早上 | 午前; 朝
Afternoon | 下午 | 午後
Evening | 晚上 | 夜; 夕方
January; Jan | 1月 | 1月
February; Feb | 2月 | 2月
March; Mar | 3月 | 3月
April; Apr | 4月 | 4月
June; Jun | 6月 | 6月
July; Jul | 7月 | 7月
August; Aug | 8月 | 8月
September; Sep; Sept | 9月 | 9月
October; Oct | 10月 | 10月
November; Nov | 11月 | 11月
December; Dec | 12月 | 12月
School | 學校 | 学校
Class timetable | 課表; 功課表 | 時間割
Teacher | 老師; 教師 | 先生; 教師
Subject; Subjects | 科目 | 科目; 教科
Grade; Score; Marks | 成績; 分數 | 成績; 点数
Homework | 作業; 家庭作業; 回家作業 | 宿題
Mathematics; Math; Maths | 數學 | 数学; 算数
English | 英文; 英語 | 英語
Science | 自然; 科學; 理化 | 理科
History | 歷史 | 歴史
Summary | 摘要; 總結 | 概要; 要約
Introduction | 簡介; 前言 | はじめに; 概要
Contents; Table of contents | 目錄 | 目次
Agenda | 議程 | 議題; 議事次第
Minutes; Meeting minutes; Minutes of the meeting | 會議紀錄; 會議記錄 | 議事録
Figure # | 圖#; 圖 # | 図#
Table # | 表#; 表 # | 表#
Instructions; User manual; Instruction manual; Manual | 使用說明; 說明書; 使用說明書; 操作手冊 | 取扱説明書; 説明書
Warranty; Guarantee | 保固; 保證 | 保証 | 保修
Warranty card; Warranty certificate | 保固卡; 保證書 | 保証書 | 保修卡
Warranty period | 保固期間; 保固期 | 保証期間 | 保修期
Patient; Patient name | 病患姓名; 病患; 患者 | 患者; 患者氏名
Doctor; Physician | 醫師; 醫生 | 医師; 担当医
Hospital | 醫院 | 病院
Pharmacy | 藥局; 藥房 | 薬局 | 药房
Diagnosis | 診斷 | 診断; 診断名
Medical certificate; Doctor's certificate | 診斷證明書 | 診断書
Prescription | 處方箋 | 処方箋
Appointment; Appointment date | 預約; 預約日期 | 予約; 予約日
Insurance | 保險 | 保険
Health insurance | 健康保險; 健保 | 健康保険
Policy number; Policy no. | 保單號碼 | 証券番号 | 保单号码
`;

export type Column = "en" | "zh-Hant" | "zh-Hans" | "ja" | Other;
const ORDER = ["en", "zh-Hant", "ja", "zh-Hans"] as const;

/** Capitals, marks at the end and blanks make no difference; Chinese is compared in simplified characters. */
const key = (text: string, lang: "en" | "zh" | "ja", number = /\d+/g): string => {
  const t = text.normalize("NFKC").replace(number, "#").replace(/[’‘]/g, "'").replace(/[\s.。:：!！,，、;；]+$/u, "");
  return lang === "en" ? t.toLowerCase().replace(/\s+/g, " ") : (lang === "zh" ? mainland(t) : t).replace(/\s+|[，,、。]/g, "");
};

type Row = Partial<Record<(typeof ORDER)[number], string>>;
interface Way {
  row: Row;
  /** As it stands in the list: "1日#回". */
  text: string;
}
let books: Record<"en" | "zh" | "ja", Map<string, Way[]>> | null = null;
function open(): NonNullable<typeof books> {
  if (books) return books;
  books = { en: new Map(), zh: new Map(), ja: new Map() };
  for (const line of ROWS.trim().split("\n")) {
    const cells = line.split(" | ").map((c) => c.split("; "));
    const row: Row = {};
    cells.forEach((ways, i) => {
      row[ORDER[i]!] = ways[0]!;
      const lang = i === 0 ? "en" : i === 2 ? "ja" : "zh";
      const book = books![lang];
      for (const text of ways) {
        const k = key(text.replace(TURNED, ""), lang);
        // The first entry of the list wins, the same word may stand for two things; "1月" and "2月" are two entries under one key.
        const there = book.get(k);
        if (!there) book.set(k, [{ row, text }]);
        else if (/\d/.test(text)) there.push({ row, text });
      }
    });
  }
  return books;
}
interface Words {
  /** What a word means in English. */
  read: Map<string, string>;
  /** An English entry, by the first of its ways, in this language. */
  write: Map<string, string>;
}
let others: Record<Other, Words> | null = null;
/** "Rechnungs-Nr.:" → "rechnungs-nr" */
const plain = (text: string): string => key(text, "en").replace(/ ?\/ ?/g, "/");
function openOthers(): Record<Other, Words> {
  if (others) return others;
  const made = {} as Record<Other, Words>;
  for (const { english, ways } of words()) {
    for (const [lang, list] of Object.entries(ways) as [Other, string[]][]) {
      const book = (made[lang] ??= { read: new Map(), write: new Map() });
      const own = plain(lookUp(english, "en", "en", /#/g) ?? english);
      if (list[0] && !book.write.has(own)) book.write.set(own, list[0]);
      for (const w of list) if (!book.read.has(plain(w))) book.read.set(plain(w), english);
    }
  }
  return (others = made);
}
/** Puts the numbers of a text where an entry has "#". */
const filled = (entry: string, text: string): string => {
  const numbers = text.match(/\d+/g) ?? [];
  let i = 0;
  return entry.replace(/#/g, () => numbers[i++] ?? "");
};

/** In front of a text whose two numbers come in the other order than in English. */
const TURNED = /^#2 ?/;

/** "1 1/2", "0.5": one number, where the list has "#". */
const WHOLE = /\d+ \d+\/\d+|\d+[/.]\d+|\d+/g;

let short: Map<string, Set<string>> | null = null;
/** "Qty.", "Pos.": the dot belongs to the word and ends no sentence. */
export function isShort(text: string, lang: string): boolean {
  if (!text.endsWith(".")) return false;
  short ??= new Map<string, Set<string>>([
    ["en", new Set(ROWS.split(/ \| |; |\n/).filter((w) => /^[ -~]+\.$/.test(w)).map((w) => w.toLowerCase()))],
    ...(["de", "fr", "es", "it", "pt", "ko"] as const).map((l) => [l, new Set(words().flatMap((w) => w.ways[l]).filter((w) => w.endsWith(".")).map((w) => w.toLowerCase()))] as const),
  ]);
  return short.get(lang)?.has(text.toLowerCase()) ?? false;
}

/** Null when it isn't in the list. `lang`: what `text` is in. */
export function phrase(text: string, lang: string, to: Column): string | null {
  if (isOther(lang)) {
    const english = openOthers()[lang].read.get(plain(text));
    return english === undefined ? null : to === "en" ? filled(english, text) : phrase(filled(english, text), "en", to);
  }
  if (isOther(to)) {
    const english = phrase(text, lang, "en");
    const said = english === null ? undefined : openOthers()[to].write.get(plain(english));
    return said === undefined ? null : filled(said, english!);
  }
  const said = lookUp(text, lang, to, /\d+/g) ?? (/\d[/.]\d/.test(text) ? lookUp(text, lang, to, WHOLE) : null);
  if (said !== null || !/^[\p{Script=Han}\s]+$/u.test(text)) return said;
  // 請求書, 御見積書: titles without a single kana, which pass for Chinese; and Chinese words on a Japanese paper.
  const twin = lang.startsWith("zh") ? "ja" : lang === "ja" ? "zh" : null;
  return twin && lookUp(text, twin, to, /\d+/g);
}
function lookUp(text: string, lang: string, to: Exclude<Column, Other>, number: RegExp): string | null {
  const from = lang.startsWith("zh") ? "zh" : lang;
  if (from !== "en" && from !== "zh" && from !== "ja") return null;
  const all = text.match(number) ?? [];
  // What stands where the list has "#"; the "1" of "1日#回" has to be a 1.
  const places = (w: Way): string[] => w.text.replace(TURNED, "").match(/\d+|#/g) ?? [];
  const found = open()[from].get(key(text, from, number))?.find((w) => ((own) => own.length === all.length && own.every((x, i) => x === "#" || x === all[i]))(places(w)));
  if (!found) return null;
  const own = places(found);
  const numbers = all.filter((_, i) => own[i] === "#");
  const said = found.row[to] ?? mainland(found.row["zh-Hant"]!);
  const plain = said.replace(TURNED, "");
  if ((plain.match(/#/g)?.length ?? 0) !== numbers.length) return null;
  if (TURNED.test(said) !== TURNED.test(found.text)) numbers.reverse();
  let i = 0;
  return plain.replace(/#/g, () => numbers[i++]!);
}
/** How many entries there are. */
export const phraseCount = (): number => ROWS.trim().split("\n").length + words().length;
