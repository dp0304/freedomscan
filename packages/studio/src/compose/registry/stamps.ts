/** Watermark-camera stamps: names, form slots and sample values. The drawings are in `../stamp/`. */
import type { Lang, LocalText, Slot, StampFields, StampId, TemplateInfo } from "../types.ts";
import { L, pick, slot } from "./slots.ts";

const F = {
  time: slot("time", "datetime", L("時間", "时间", "Time")),
  title: slot("title", "text", L("標題", "标题", "Heading"), { max: 10 }),
  company: slot("company", "text", L("公司", "公司", "Company"), { max: 18 }),
  project: slot("project", "text", L("專案", "项目", "Project"), { max: 22 }),
  place: slot("place", "text", L("地點", "地点", "Place"), { max: 32 }),
  coords: slot("coords", "coords", L("經緯度", "经纬度", "Coordinates")),
  altitude: slot("altitude", "number", L("海拔（公尺）", "海拔（米）", "Altitude (m)")),
  weather: slot("weather", "text", L("天氣", "天气", "Weather"), { max: 8 }),
  temperature: slot("temperature", "number", L("氣溫（°C）", "气温（°C）", "Temperature (°C)")),
  note: slot("note", "lines", L("備註", "备注", "Note"), { max: 48 }),
  author: slot("author", "text", L("拍攝人", "拍摄人", "Taken by"), { max: 12 }),
  number: slot("number", "text", L("編號", "编号", "Number"), { max: 20 }),
  status: slot("status", "text", L("狀態", "状态", "Status"), { max: 6 }),
  lines: slot("lines", "list", L("自訂欄位", "自定义字段", "More fields"), {
    fields: [slot("label", "text", L("名稱", "名称", "Label"), { max: 6 }), slot("value", "text", L("內容", "内容", "Value"), { max: 30 })],
  }),
} as const;

const as = (s: Slot, label: LocalText, max?: number): Slot => ({ ...s, label, ...(max ? { max } : {}) });

const stamp = (id: StampId, name: LocalText, slots: readonly Slot[], sample: (lang: Lang) => StampFields): TemplateInfo => ({
  id,
  group: "stamp",
  name,
  aspect: 3 / 4,
  slots,
  sample: (lang) => ({ ...sample(lang) }),
});

const TIME = "2026-12-22T09:41:26";
const COORDS = { lat: 25.03396, lon: 121.56447 };

export const STAMP_TEMPLATES: readonly TemplateInfo[] = [
  stamp("stamp-site", L("工程記錄", "工程记录", "Site report"), [F.time, F.title, F.project, as(F.note, L("施工內容", "施工内容", "Work"), 24), F.place, F.weather, F.temperature, F.author, F.company, F.lines], (l) =>
    pick<StampFields>(
      l,
      { time: TIME, project: "河岸住宅二期", note: "三樓樓板鋼筋綁紮", place: "臨江路 88 號 A 棟", weather: "多雲", temperature: 21, author: "周正", company: "恆築營造" },
      { time: TIME, project: "河岸住宅二期", note: "三层楼板钢筋绑扎", place: "临江路 88 号 A 栋", weather: "多云", temperature: 21, author: "周正", company: "恒筑建设" },
      { time: TIME, project: "Riverside Homes, phase 2", note: "Level 3 slab: rebar in place", place: "88 Quay Road, block A", weather: "Cloudy", temperature: 21, author: "J. Zhou", company: "Hearth Construction" },
    ),
  ),
  stamp("stamp-attendance", L("考勤打卡", "考勤打卡", "Attendance"), [F.time, F.title, F.author, F.company, F.place, F.weather, F.temperature], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T08:52:07", author: "林予安", company: "青禾設計", place: "松林路 21 號 6 樓", weather: "晴", temperature: 23 },
      { time: "2026-12-22T08:52:07", author: "林予安", company: "青禾设计", place: "松林路 21 号 6 层", weather: "晴", temperature: 23 },
      { time: "2026-12-22T08:52:07", author: "Ian Lin", company: "Greenfield Design", place: "21 Pine Road, floor 6", weather: "Sunny", temperature: 23 },
    ),
  ),
  stamp("stamp-worklog", L("工作日誌", "工作日志", "Work log"), [F.time, F.title, as(F.project, L("事項", "事项", "Task")), as(F.note, L("進度", "进度", "Progress"), 40), F.place, F.author, F.lines], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T17:36:00", project: "門市陳列更新", note: "櫥窗完成，價籤明早補上", place: "青石街 18 號", author: "陳可" },
      { time: "2026-12-22T17:36:00", project: "门店陈列更新", note: "橱窗完成，价签明早补上", place: "青石街 18 号", author: "陈可" },
      { time: "2026-12-22T17:36:00", project: "New window display", note: "Window done, price tags tomorrow morning", place: "18 Bluestone Street", author: "K. Chen" },
    ),
  ),
  stamp("stamp-delivery", L("送貨簽收", "送货签收", "Delivery"), [F.time, F.title, as(F.number, L("單號", "单号", "Tracking no.")), F.place, F.status, F.note, F.author], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T14:18:00", number: "FS 2048 7731 09", place: "梧桐里 5 弄 12 號", status: "已送達", note: "放在一樓管理室", author: "配送員 047" },
      { time: "2026-12-22T14:18:00", number: "FS 2048 7731 09", place: "梧桐里 5 弄 12 号", status: "已送达", note: "放在一楼门卫室", author: "配送员 047" },
      { time: "2026-12-22T14:18:00", number: "FS 2048 7731 09", place: "12 Plane Tree Lane", status: "Delivered", note: "Left with the front desk", author: "Courier 047" },
    ),
  ),
  stamp("stamp-inspection", L("巡檢", "巡检", "Inspection"), [F.time, F.title, as(F.project, L("檢查項目", "检查项目", "Checked")), F.status, F.number, F.place, F.note, F.author, F.lines], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T10:05:00", project: "消防栓與滅火器", status: "合格", number: "B2-017", place: "地下二層 東側走道", note: "壓力正常，封條完好", author: "吳凱" },
      { time: "2026-12-22T10:05:00", project: "消火栓与灭火器", status: "合格", number: "B2-017", place: "地下二层 东侧走道", note: "压力正常，封条完好", author: "吴凯" },
      { time: "2026-12-22T10:05:00", project: "Hydrant and extinguisher", status: "Passed", number: "B2-017", place: "Basement 2, east corridor", note: "Pressure normal, seal intact", author: "K. Wu" },
    ),
  ),
  stamp("stamp-travel", L("旅行", "旅行", "Travel"), [F.time, F.title, F.place, F.weather, F.temperature, F.coords, F.altitude, F.note], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-10-03T06:12:00", title: "雲海日出", place: "松雪嶺", weather: "晴", temperature: 9, coords: { lat: 24.14322, lon: 121.27164 }, altitude: 3158, note: "凌晨四點出發，剛好趕上。" },
      { time: "2026-10-03T06:12:00", title: "云海日出", place: "松雪岭", weather: "晴", temperature: 9, coords: { lat: 30.13241, lon: 118.16572 }, altitude: 1860, note: "凌晨四点出发，刚好赶上。" },
      { time: "2026-10-03T06:12:00", title: "Above the clouds", place: "Snowpine Pass", weather: "Sunny", temperature: 9, coords: { lat: 46.55842, lon: 7.89223 }, altitude: 3158, note: "Left at four, arrived just in time." },
    ),
  ),
  stamp("stamp-food", L("美食", "美食", "Food"), [F.time, as(F.title, L("菜名", "菜名", "Dish"), 12), as(F.place, L("店名", "店名", "Restaurant"), 18), F.note, as(F.status, L("評分", "评分", "Rating"), 3)], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-20T12:30:00", title: "番茄牛腩麵", place: "巷口小館", note: "湯頭濃，麵要點寬的。", status: "4.8" },
      { time: "2026-12-20T12:30:00", title: "番茄牛腩面", place: "巷口小馆", note: "汤头浓，面要点宽的。", status: "4.8" },
      { time: "2026-12-20T12:30:00", title: "Tomato beef noodles", place: "Corner Kitchen", note: "Rich broth. Ask for the wide noodles.", status: "4.8" },
    ),
  ),
  stamp("stamp-minimal", L("簡約時間", "简约时间", "Minimal"), [F.time, F.place, F.weather, F.temperature], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T17:08:00", place: "河濱公園", weather: "晴", temperature: 24 },
      { time: "2026-12-22T17:08:00", place: "滨江公园", weather: "晴", temperature: 24 },
      { time: "2026-12-22T17:08:00", place: "Riverside Park", weather: "Sunny", temperature: 24 },
    ),
  ),
  stamp("stamp-film", L("膠片日期", "胶片日期", "Film date"), [F.time], () => ({ time: "2026-12-22T16:20:00" })),
  stamp("stamp-calendar", L("日曆", "日历", "Calendar"), [F.time, F.place, F.note], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T15:10:00", place: "舊城書店", note: "冬至，吃湯圓。" },
      { time: "2026-12-22T15:10:00", place: "旧城书店", note: "冬至，吃饺子。" },
      { time: "2026-12-22T15:10:00", place: "Old Town Books", note: "Shortest day of the year." },
    ),
  ),
  stamp("stamp-survey", L("房屋勘查", "房屋勘查", "Property survey"), [F.time, F.title, as(F.number, L("房號", "房号", "Unit")), as(F.project, L("位置", "位置", "Room")), as(F.note, L("狀況", "状况", "Condition"), 40), F.status, F.place, F.author, F.lines], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T11:24:00", number: "3 棟 1204", project: "主臥 · 北牆", note: "窗框下緣滲水，牆面起泡約 40 cm", status: "待修", place: "晴川花園", author: "王溪" },
      { time: "2026-12-22T11:24:00", number: "3 栋 1204", project: "主卧 · 北墙", note: "窗框下沿渗水，墙面起泡约 40 cm", status: "待修", place: "晴川花园", author: "王溪" },
      { time: "2026-12-22T11:24:00", number: "Unit 3-1204", project: "Main bedroom, north wall", note: "Leak under the window frame, paint blistered over 40 cm", status: "To repair", place: "Clearwater Court", author: "S. Wang" },
    ),
  ),
  stamp("stamp-care", L("照護記錄", "照护记录", "Care record"), [F.time, F.title, as(F.project, L("對象", "对象", "Person")), as(F.note, L("記錄", "记录", "Record"), 40), F.status, F.place, F.author, F.lines], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T08:30:00", project: "3 床 · 早晨", note: "體溫 36.6，血壓 126 / 78，早餐後服藥", status: "正常", place: "松柏日照中心", author: "照服員 小蘇" },
      { time: "2026-12-22T08:30:00", project: "3 床 · 早晨", note: "体温 36.6，血压 126 / 78，早餐后服药", status: "正常", place: "松柏养护中心", author: "护理员 小苏" },
      { time: "2026-12-22T08:30:00", project: "Bed 3, morning", note: "Temp. 36.6, BP 126 / 78, medication after breakfast", status: "Normal", place: "Evergreen Day Care", author: "Carer Sue" },
    ),
  ),
  stamp("stamp-coordinates", L("經緯度", "经纬度", "Coordinates"), [F.time, F.coords, F.altitude, F.place, F.note, F.author], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T13:47:52", coords: COORDS, altitude: 128, place: "東坡步道 2.4K 觀景台", author: "測量一組" },
      { time: "2026-12-22T13:47:52", coords: { lat: 31.23041, lon: 121.4737 }, altitude: 12, place: "东坡步道 2.4K 观景台", author: "测量一组" },
      { time: "2026-12-22T13:47:52", coords: { lat: 51.50074, lon: -0.12463 }, altitude: 28, place: "East Slope Trail, km 2.4 lookout", author: "Survey team 1" },
    ),
  ),
  stamp("stamp-frame", L("相框", "相框", "Frame"), [F.time, F.title, F.place, F.coords, as(F.author, L("署名", "署名", "Credit"))], (l) =>
    pick<StampFields>(
      l,
      { time: "2026-12-22T16:48:00", title: "冬日午後", place: "舊港碼頭", coords: { lat: 22.61952, lon: 120.28187 }, author: "攝影 亦晴" },
      { time: "2026-12-22T16:48:00", title: "冬日午后", place: "旧港码头", coords: { lat: 24.44579, lon: 118.08249 }, author: "摄影 亦晴" },
      { time: "2026-12-22T16:48:00", title: "Winter afternoon", place: "Old Harbour", coords: { lat: 55.67924, lon: 12.59193 }, author: "Photo by Clara" },
    ),
  ),
];
