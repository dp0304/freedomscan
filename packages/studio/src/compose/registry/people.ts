/** Three invented people for the résumé samples: a designer, a researcher, a graduate. */
import type { Lang, ResumeData } from "../types.ts";

export const DESIGNER: Record<Lang, ResumeData> = {
  "zh-Hant": {
    name: "陳語彤",
    headline: "資深產品設計師",
    phone: "0912-000-148",
    email: "yutong@example.com",
    city: "台北市",
    website: "yutong.example.com",
    facts: [
      { label: "出生", value: "1994 年 5 月" },
      { label: "年資", value: "9 年" },
    ],
    summary: "九年數位產品設計經驗，帶過 8 人設計團隊，擅長把複雜的流程變成一眼就懂的介面。重視研究與數據，也在意每一個像素與每一句文案。",
    experience: [
      {
        title: "資深產品設計師",
        org: "雲朵生活科技",
        place: "台北",
        from: "2021-07",
        points: [
          "主導會員與訂閱流程改版，付費轉換率由 3.1% 提升至 5.4%，客服詢問量下降 32%。",
          "建立跨平台設計系統，收錄 120 餘個元件，新功能的平均設計時間縮短 40%。",
          "帶領 4 位設計師，推行每週可用性測試，累計訪談 160 位使用者。",
        ],
      },
      {
        title: "產品設計師",
        org: "青禾網路",
        place: "台中",
        from: "2018-03",
        to: "2021-06",
        points: ["負責行動銀行 App 從無到有的設計，上線半年下載量突破 50 萬次。", "與工程師共同制定無障礙規範，全站通過 AA 等級檢測。", "規劃新手引導與空白狀態文案，首週留存率提升 11%。"],
      },
      {
        title: "視覺設計師",
        org: "微光設計工作室",
        place: "台北",
        from: "2016-07",
        to: "2018-02",
        points: ["完成 30 餘個品牌與網站專案，客戶涵蓋餐飲、教育與文化機構。"],
      },
    ],
    education: [
      { title: "設計學 碩士", org: "海岸科技大學", from: "2014-09", to: "2016-06", text: "論文：長者使用行動支付的介面研究" },
      { title: "工業設計 學士", org: "島嶼大學", from: "2010-09", to: "2014-06" },
    ],
    projects: [{ title: "社區共餐小幫手", org: "志工專案", from: "2022", to: "2024", text: "為社區長者設計訂餐工具，服務 6 個據點、每週 400 份餐點。" }],
    skills: [
      { name: "產品設計", level: 5, items: "使用者研究、資訊架構、互動原型" },
      { name: "設計系統", level: 5, items: "排版、元件規範、動態" },
      { name: "數據分析", level: 3, items: "SQL、A/B 測試、問卷" },
      { name: "工具", level: 4, items: "Figma、After Effects、HTML / CSS" },
    ],
    languages: [
      { name: "中文", level: "母語" },
      { name: "英文", level: "流利（C1）" },
      { name: "日文", level: "日常會話（N3）" },
    ],
    awards: [
      { title: "亞洲介面設計獎 銀獎", date: "2023" },
      { title: "年度最佳團隊", org: "雲朵生活科技", date: "2022" },
    ],
    certificates: [{ title: "專業使用者經驗設計師認證", date: "2020" }],
    interests: "登山、底片攝影、手沖咖啡",
  },
  "zh-Hans": {
    name: "陈语彤",
    headline: "资深产品设计师",
    phone: "138-0000-0148",
    email: "yutong@example.com",
    city: "杭州",
    website: "yutong.example.com",
    facts: [
      { label: "出生年月", value: "1994.05" },
      { label: "工作年限", value: "9 年" },
    ],
    summary: "九年数字产品设计经验，带过 8 人设计团队，擅长把复杂的流程变成一眼就懂的界面。重视研究与数据，也在意每一个像素与每一句文案。",
    experience: [
      {
        title: "资深产品设计师",
        org: "云朵生活科技",
        place: "杭州",
        from: "2021-07",
        points: [
          "主导会员与订阅流程改版，付费转化率由 3.1% 提升至 5.4%，客服咨询量下降 32%。",
          "搭建跨平台设计系统，收录 120 余个组件，新功能的平均设计时间缩短 40%。",
          "带领 4 位设计师，推行每周可用性测试，累计访谈 160 位用户。",
        ],
      },
      {
        title: "产品设计师",
        org: "青禾网络",
        place: "上海",
        from: "2018-03",
        to: "2021-06",
        points: ["负责手机银行 App 从零到一的设计，上线半年下载量突破 50 万次。", "与工程师共同制定无障碍规范，全站通过 AA 级检测。", "规划新手引导与空状态文案，首周留存率提升 11%。"],
      },
      {
        title: "视觉设计师",
        org: "微光设计工作室",
        place: "上海",
        from: "2016-07",
        to: "2018-02",
        points: ["完成 30 余个品牌与网站项目，客户涵盖餐饮、教育与文化机构。"],
      },
    ],
    education: [
      { title: "设计学 硕士", org: "海岸科技大学", from: "2014-09", to: "2016-06", text: "论文：老年人使用移动支付的界面研究" },
      { title: "工业设计 学士", org: "岛屿大学", from: "2010-09", to: "2014-06" },
    ],
    projects: [{ title: "社区食堂小帮手", org: "志愿项目", from: "2022", to: "2024", text: "为社区老人设计订餐工具，服务 6 个站点、每周 400 份餐食。" }],
    skills: [
      { name: "产品设计", level: 5, items: "用户研究、信息架构、交互原型" },
      { name: "设计系统", level: 5, items: "排版、组件规范、动效" },
      { name: "数据分析", level: 3, items: "SQL、A/B 测试、问卷" },
      { name: "工具", level: 4, items: "Figma、After Effects、HTML / CSS" },
    ],
    languages: [
      { name: "中文", level: "母语" },
      { name: "英语", level: "流利（C1）" },
      { name: "日语", level: "日常会话（N3）" },
    ],
    awards: [
      { title: "亚洲界面设计奖 银奖", date: "2023" },
      { title: "年度最佳团队", org: "云朵生活科技", date: "2022" },
    ],
    certificates: [{ title: "专业用户体验设计师认证", date: "2020" }],
    interests: "登山、胶片摄影、手冲咖啡",
  },
  en: {
    name: "Nora Chen",
    headline: "Senior Product Designer",
    phone: "+1 555 010 0148",
    email: "nora@example.com",
    city: "Portland, OR",
    website: "nora.example.com",
    summary: "Product designer with nine years of experience, four of them leading a team. I turn complicated processes into screens people understand at first sight, and care about research and numbers as much as about pixels and words.",
    experience: [
      {
        title: "Senior Product Designer",
        org: "Cloudlet Living",
        place: "Portland",
        from: "2021-07",
        points: [
          "Led the redesign of membership and subscription: paid conversion rose from 3.1% to 5.4%, support requests fell by 32%.",
          "Built a cross-platform design system of 120 components that cut the design time of new features by 40%.",
          "Lead four designers and a weekly usability test; 160 people interviewed so far.",
        ],
      },
      {
        title: "Product Designer",
        org: "Greenfield Networks",
        place: "Seattle",
        from: "2018-03",
        to: "2021-06",
        points: [
          "Designed a mobile banking app from the first sketch to launch; half a million downloads in six months.",
          "Wrote the accessibility rules together with engineering and passed the AA audit.",
          "Planned onboarding and empty states: first-week retention up by 11%.",
        ],
      },
      {
        title: "Visual Designer",
        org: "Glimmer Studio",
        place: "Seattle",
        from: "2016-07",
        to: "2018-02",
        points: ["Delivered more than 30 brand and web projects for restaurants, schools and museums."],
      },
    ],
    education: [
      { title: "MA, Design", org: "Coast University of Technology", from: "2014-09", to: "2016-06", text: "Thesis: mobile payment interfaces for older people" },
      { title: "BA, Industrial Design", org: "Island University", from: "2010-09", to: "2014-06" },
    ],
    projects: [{ title: "Community Kitchen Helper", org: "Volunteer project", from: "2022", to: "2024", text: "An ordering tool for older neighbours: six kitchens, 400 meals a week." }],
    skills: [
      { name: "Product design", level: 5, items: "User research, information architecture, prototyping" },
      { name: "Design systems", level: 5, items: "Typography, components, motion" },
      { name: "Data", level: 3, items: "SQL, A/B testing, surveys" },
      { name: "Tools", level: 4, items: "Figma, After Effects, HTML / CSS" },
    ],
    languages: [
      { name: "English", level: "Native" },
      { name: "Mandarin", level: "Fluent (C1)" },
      { name: "Japanese", level: "Conversational" },
    ],
    awards: [
      { title: "Silver, Asia Interface Design Award", date: "2023" },
      { title: "Team of the Year", org: "Cloudlet Living", date: "2022" },
    ],
    certificates: [{ title: "Certified UX Professional", date: "2020" }],
    interests: "Hiking, film photography, pour-over coffee",
  },
};

export const RESEARCHER: Record<Lang, ResumeData> = {
  "zh-Hant": {
    name: "周以恆",
    headline: "材料科學博士 · 助理研究員",
    phone: "02-5550-0126",
    email: "yiheng@example.com",
    city: "新竹市",
    website: "zhou-lab.example.com",
    summary: "研究方向為固態電解質與低溫電池，關注離子在介面的傳輸機制。發表論文 14 篇，主持計畫 2 件，並長期指導大學部專題。",
    education: [
      { title: "材料科學與工程 博士", org: "海岸科技大學", from: "2015-09", to: "2019-06", text: "論文：硫化物固態電解質的介面穩定性。指導教授：何清遠" },
      { title: "應用化學 碩士", org: "島嶼大學", from: "2013-09", to: "2015-06" },
      { title: "化學 學士", org: "島嶼大學", from: "2009-09", to: "2013-06", text: "以系排名第一畢業" },
    ],
    experience: [
      { title: "助理研究員", org: "北岸能源研究所", place: "新竹", from: "2022-08", points: ["主持「零下四十度可用的固態電池」計畫，帶領 5 人小組。", "建立低溫阻抗量測平台，開放 3 個實驗室共用。"] },
      { title: "博士後研究員", org: "湖濱大學 能源中心", place: "蘇黎世", from: "2019-09", to: "2022-07", points: ["以中子繞射解析離子傳輸路徑，成果刊登於《能源材料學報》封面。"] },
    ],
    publications: [
      { title: "Interface-stable sulfide electrolytes at −40 °C", org: "Journal of Energy Materials 18, 204–219", from: "2025", text: "Zhou Y., Ho C., Weber L." },
      { title: "A neutron view of lithium paths in glassy solids", org: "Solid State Letters 41, 77–90", from: "2022", text: "Zhou Y., Weber L." },
      { title: "Moisture-tolerant coatings for solid-state cells", org: "Applied Interfaces 9, 1310–1322", from: "2020", text: "Ho C., Zhou Y., Lin S." },
      { title: "Grain boundaries that conduct", org: "Materials Notes 27, 15–24", from: "2018", text: "Zhou Y., Ho C." },
    ],
    projects: [
      { title: "零下四十度可用的固態電池", org: "國家能源科技計畫", from: "2023", to: "2026", text: "計畫主持人，經費 900 萬元" },
      { title: "可回收的陶瓷隔膜", org: "產學合作", from: "2021", to: "2023", text: "共同主持人" },
    ],
    awards: [
      { title: "青年材料學者獎", org: "東亞材料學會", date: "2024" },
      { title: "優秀博士論文獎", org: "海岸科技大學", date: "2019" },
    ],
    skills: [
      { name: "實驗", items: "手套箱操作、阻抗分析、X 光與中子繞射" },
      { name: "計算", items: "Python、分子動力學模擬" },
    ],
    languages: [
      { name: "中文", level: "母語" },
      { name: "英文", level: "C2" },
      { name: "德文", level: "B1" },
    ],
  },
  "zh-Hans": {
    name: "周以恒",
    headline: "材料科学博士 · 助理研究员",
    phone: "021-5550-0126",
    email: "yiheng@example.com",
    city: "上海",
    website: "zhou-lab.example.com",
    summary: "研究方向为固态电解质与低温电池，关注离子在界面的传输机制。发表论文 14 篇，主持课题 2 项，并长期指导本科生科研训练。",
    education: [
      { title: "材料科学与工程 博士", org: "海岸科技大学", from: "2015-09", to: "2019-06", text: "论文：硫化物固态电解质的界面稳定性。导师：何清远" },
      { title: "应用化学 硕士", org: "岛屿大学", from: "2013-09", to: "2015-06" },
      { title: "化学 学士", org: "岛屿大学", from: "2009-09", to: "2013-06", text: "以专业排名第一毕业" },
    ],
    experience: [
      { title: "助理研究员", org: "北岸能源研究所", place: "上海", from: "2022-08", points: ["主持“零下四十度可用的固态电池”课题，带领 5 人小组。", "搭建低温阻抗测量平台，开放给 3 个实验室共用。"] },
      { title: "博士后研究员", org: "湖滨大学 能源中心", place: "苏黎世", from: "2019-09", to: "2022-07", points: ["以中子衍射解析离子传输路径，成果刊登于《能源材料学报》封面。"] },
    ],
    publications: [
      { title: "Interface-stable sulfide electrolytes at −40 °C", org: "Journal of Energy Materials 18, 204–219", from: "2025", text: "Zhou Y., Ho C., Weber L." },
      { title: "A neutron view of lithium paths in glassy solids", org: "Solid State Letters 41, 77–90", from: "2022", text: "Zhou Y., Weber L." },
      { title: "Moisture-tolerant coatings for solid-state cells", org: "Applied Interfaces 9, 1310–1322", from: "2020", text: "Ho C., Zhou Y., Lin S." },
      { title: "Grain boundaries that conduct", org: "Materials Notes 27, 15–24", from: "2018", text: "Zhou Y., Ho C." },
    ],
    projects: [
      { title: "零下四十度可用的固态电池", org: "国家能源科技计划", from: "2023", to: "2026", text: "课题负责人，经费 300 万元" },
      { title: "可回收的陶瓷隔膜", org: "校企合作", from: "2021", to: "2023", text: "共同负责人" },
    ],
    awards: [
      { title: "青年材料学者奖", org: "东亚材料学会", date: "2024" },
      { title: "优秀博士论文奖", org: "海岸科技大学", date: "2019" },
    ],
    skills: [
      { name: "实验", items: "手套箱操作、阻抗分析、X 射线与中子衍射" },
      { name: "计算", items: "Python、分子动力学模拟" },
    ],
    languages: [
      { name: "中文", level: "母语" },
      { name: "英语", level: "C2" },
      { name: "德语", level: "B1" },
    ],
  },
  en: {
    name: "Dr. Henry Zhou",
    headline: "Materials scientist, assistant professor",
    phone: "+1 555 010 0126",
    email: "h.zhou@example.edu",
    city: "Ithaca, NY",
    website: "zhou-lab.example.edu",
    summary: "I work on solid electrolytes and batteries that keep running in the cold, with a focus on how ions cross interfaces. 14 papers, principal investigator of two grants, and a committed teacher of undergraduates.",
    education: [
      { title: "PhD, Materials Science and Engineering", org: "Coast University of Technology", from: "2015-09", to: "2019-06", text: "Thesis: Interface stability of sulfide solid electrolytes. Advisor: Prof. C. Ho" },
      { title: "MSc, Applied Chemistry", org: "Island University", from: "2013-09", to: "2015-06" },
      { title: "BSc, Chemistry", org: "Island University", from: "2009-09", to: "2013-06", text: "First in class" },
    ],
    experience: [
      { title: "Assistant Professor", org: "North Shore Institute of Energy", place: "Ithaca", from: "2022-08", points: ["Principal investigator of “Solid-state cells at −40 °C”; leads a group of five.", "Built a cryogenic impedance bench that three other laboratories now share."] },
      { title: "Postdoctoral Researcher", org: "Lakeside University, Energy Centre", place: "Zurich", from: "2019-09", to: "2022-07", points: ["Mapped ion paths with neutron diffraction; cover article of the Journal of Energy Materials."] },
    ],
    publications: [
      { title: "Interface-stable sulfide electrolytes at −40 °C", org: "Journal of Energy Materials 18, 204–219", from: "2025", text: "Zhou H., Ho C., Weber L." },
      { title: "A neutron view of lithium paths in glassy solids", org: "Solid State Letters 41, 77–90", from: "2022", text: "Zhou H., Weber L." },
      { title: "Moisture-tolerant coatings for solid-state cells", org: "Applied Interfaces 9, 1310–1322", from: "2020", text: "Ho C., Zhou H., Lin S." },
      { title: "Grain boundaries that conduct", org: "Materials Notes 27, 15–24", from: "2018", text: "Zhou H., Ho C." },
    ],
    projects: [
      { title: "Solid-state cells at −40 °C", org: "National Energy Programme", from: "2023", to: "2026", text: "Principal investigator, $290,000" },
      { title: "Recyclable ceramic separators", org: "Industry partnership", from: "2021", to: "2023", text: "Co-investigator" },
    ],
    awards: [
      { title: "Young Materials Scholar", org: "East Asian Materials Society", date: "2024" },
      { title: "Outstanding Doctoral Thesis", org: "Coast University of Technology", date: "2019" },
    ],
    skills: [
      { name: "Laboratory", items: "Glovebox work, impedance analysis, X-ray and neutron diffraction" },
      { name: "Computing", items: "Python, molecular dynamics" },
    ],
    languages: [
      { name: "English", level: "C2" },
      { name: "Mandarin", level: "Native" },
      { name: "German", level: "B1" },
    ],
  },
};

export const GRADUATE: Record<Lang, ResumeData> = {
  "zh-Hant": {
    name: "許知夏",
    headline: "應徵職位：數據分析師",
    phone: "0900-000-172",
    email: "zhixia@example.com",
    city: "高雄市",
    facts: [
      { label: "出生", value: "2005 年 3 月" },
      { label: "可到職", value: "2027 年 7 月" },
    ],
    summary: "資訊管理系應屆畢業生，喜歡從雜亂的資料裡找出答案。做過兩段實習與三個完整專題，學得快，也樂於把結果講清楚。",
    education: [{ title: "資訊管理學系 學士", org: "島嶼大學", place: "高雄", from: "2023-09", to: "2027-06", points: ["GPA 3.9 / 4.3，系排名前 5%", "主修課程：統計學、資料庫系統、機器學習、消費者行為"] }],
    experience: [
      { title: "數據分析實習生", org: "慢慢咖啡 總部", place: "高雄", from: "2026-07", to: "2026-12", points: ["整理 24 家門市的銷售資料，找出離峰時段，協助調整班表，人力成本下降 8%。", "製作每週營運儀表板，店長不用再手動彙整報表。"] },
      { title: "行政助理（工讀）", org: "島嶼大學 圖書館", place: "高雄", from: "2025-02", to: "2026-06", points: ["用試算表自動化逾期通知，每週省下約 5 小時。"] },
    ],
    projects: [
      { title: "公車到站時間預測", org: "畢業專題 · 組長", from: "2026-02", to: "2026-12", points: ["以三個月的公開資料訓練模型，平均誤差 1.4 分鐘，獲專題展第一名。"] },
      { title: "校園二手書平台", org: "課程專題", from: "2025-09", to: "2026-01", points: ["負責資料庫設計與後台，三週內有 420 位同學註冊。"] },
    ],
    sections: [{ title: "校園經歷", entries: [{ title: "資管系學會 活動長", from: "2025-08", to: "2026-07", points: ["籌辦 300 人迎新活動，預算控制在 12 萬元內。"] }] }],
    skills: [
      { name: "Python", level: 4, items: "pandas、scikit-learn" },
      { name: "SQL", level: 4, items: "查詢、資料清理" },
      { name: "視覺化", level: 4, items: "試算表、儀表板" },
      { name: "簡報", level: 5, items: "把結果說成故事" },
    ],
    languages: [
      { name: "中文", level: "母語" },
      { name: "英文", level: "中高級" },
    ],
    awards: [
      { title: "書卷獎（4 次）", date: "2024–2026" },
      { title: "校際數據競賽 佳作", date: "2025" },
    ],
    certificates: [{ title: "資料分析師 初級能力鑑定", date: "2026" }],
  },
  "zh-Hans": {
    name: "许知夏",
    headline: "求职意向：数据分析师",
    phone: "139-0000-0172",
    email: "zhixia@example.com",
    city: "成都",
    facts: [
      { label: "出生年月", value: "2005.03" },
      { label: "到岗时间", value: "2027 年 7 月" },
    ],
    summary: "信息管理专业应届毕业生，喜欢从杂乱的数据里找出答案。做过两段实习与三个完整项目，学得快，也乐于把结果讲清楚。",
    education: [{ title: "信息管理与信息系统 本科", org: "岛屿大学", place: "成都", from: "2023-09", to: "2027-06", points: ["GPA 3.8 / 4.0，专业排名前 5%", "主修课程：统计学、数据库系统、机器学习、消费者行为"] }],
    experience: [
      { title: "数据分析实习生", org: "慢慢咖啡 总部", place: "成都", from: "2026-07", to: "2026-12", points: ["整理 24 家门店的销售数据，找出低峰时段，协助调整排班，人力成本下降 8%。", "制作每周运营看板，店长不用再手动汇总报表。"] },
      { title: "行政助理（勤工助学）", org: "岛屿大学 图书馆", place: "成都", from: "2025-02", to: "2026-06", points: ["用表格自动化逾期通知，每周省下约 5 小时。"] },
    ],
    projects: [
      { title: "公交到站时间预测", org: "毕业设计 · 组长", from: "2026-02", to: "2026-12", points: ["以三个月的公开数据训练模型，平均误差 1.4 分钟，获优秀毕业设计。"] },
      { title: "校园二手书平台", org: "课程项目", from: "2025-09", to: "2026-01", points: ["负责数据库设计与后台，三周内有 420 位同学注册。"] },
    ],
    sections: [{ title: "校园经历", entries: [{ title: "学院学生会 活动部长", from: "2025-08", to: "2026-07", points: ["筹办 300 人迎新活动，预算控制在 3 万元内。"] }] }],
    skills: [
      { name: "Python", level: 4, items: "pandas、scikit-learn" },
      { name: "SQL", level: 4, items: "查询、数据清洗" },
      { name: "可视化", level: 4, items: "表格、看板" },
      { name: "汇报", level: 5, items: "把结果讲成故事" },
    ],
    languages: [
      { name: "中文", level: "母语" },
      { name: "英语", level: "六级" },
    ],
    awards: [
      { title: "一等奖学金（3 次）", date: "2024–2026" },
      { title: "校际数据竞赛 三等奖", date: "2025" },
    ],
    certificates: [{ title: "数据分析师 初级证书", date: "2026" }],
  },
  en: {
    name: "Summer Xu",
    headline: "Looking for: Junior Data Analyst",
    phone: "+1 555 010 0172",
    email: "summer@example.com",
    city: "Austin, TX",
    summary: "Information systems graduate who enjoys finding answers in untidy data. Two internships, three finished projects, a fast learner who likes to explain results in plain words.",
    education: [{ title: "BSc, Information Systems", org: "Island University", place: "Austin", from: "2023-09", to: "2027-06", points: ["GPA 3.9 / 4.0, top 5% of the class", "Statistics, databases, machine learning, consumer behaviour"] }],
    experience: [
      { title: "Data Analyst Intern", org: "Slow Coffee, head office", place: "Austin", from: "2026-07", to: "2026-12", points: ["Cleaned sales data of 24 shops, found the quiet hours and helped to change the rota: labour cost down by 8%.", "Built a weekly dashboard, so shop managers no longer collect reports by hand."] },
      { title: "Office Assistant (part-time)", org: "Island University Library", place: "Austin", from: "2025-02", to: "2026-06", points: ["Automated overdue notices with a spreadsheet and saved about five hours a week."] },
    ],
    projects: [
      { title: "When will the bus arrive?", org: "Final project, team lead", from: "2026-02", to: "2026-12", points: ["Trained a model on three months of open data: 1.4 minutes mean error, first prize at the project fair."] },
      { title: "Second-hand books on campus", org: "Course project", from: "2025-09", to: "2026-01", points: ["Designed the database and back office; 420 students signed up in three weeks."] },
    ],
    sections: [{ title: "Campus life", entries: [{ title: "Events lead, Information Systems Society", from: "2025-08", to: "2026-07", points: ["Ran the welcome week for 300 students on a budget of $4,000."] }] }],
    skills: [
      { name: "Python", level: 4, items: "pandas, scikit-learn" },
      { name: "SQL", level: 4, items: "Queries, data cleaning" },
      { name: "Visualisation", level: 4, items: "Spreadsheets, dashboards" },
      { name: "Presenting", level: 5, items: "Turning results into a story" },
    ],
    languages: [
      { name: "English", level: "Fluent" },
      { name: "Mandarin", level: "Native" },
    ],
    awards: [
      { title: "Dean's List, four terms", date: "2024–2026" },
      { title: "Honourable mention, Intercollege Data Contest", date: "2025" },
    ],
    certificates: [{ title: "Data Analyst, level 1", date: "2026" }],
  },
};
