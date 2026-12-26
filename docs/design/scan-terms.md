# Scan terms (one glossary for web, tools site, iOS and Android)

The same feature has the same name everywhere. The texts lie in the apps: `m.filter.*` and `m.fix.*` on the phone,
`scan.filter.*` and `scan.fix.*` in the web app, `filters` and `fixes` on the tools site. This table is what they have to
agree on. The image library (`@freedomscan/imaging`) only knows ids (`FilterMode`, `AutoFixId`) and has no texts.
Other languages translate the English column.

## Looks, in the order they are offered

| id | zh-Hant | zh-Hans | en |
|---|---|---|---|
| `auto` | 自動 | 自动 | Auto |
| `original` | 原圖 | 原图 | Original |
| `clear` | 智慧高清 | 智能高清 | Smart HD |
| `brighten` | 增亮 | 增亮 | Brighten |
| `sharpen_strong` | 增強銳化 | 增强锐化 | Sharpen |
| `color` | 鮮明彩色 | 鲜明彩色 | Vivid color |
| `no_shadow` | 去陰影 | 去阴影 | No shadows |
| `no_watermark` | 去浮水印 | 去水印 | No watermark |
| `no_handwriting` | 去除手寫 | 去除手写 | No pen marks |
| `bw` | 黑白 | 黑白 | Black & white |
| `bw_stamp` | 黑白留印章 | 黑白留印章 | B&W + seals |
| `eco` | 省墨 | 省墨 | Ink saver |
| `grayscale` | 灰階 | 灰度 | Grayscale |
| `photocopy` | 影印效果 | 复印效果 | Photocopy |
| `whiteboard` | 白板 | 白板 | Whiteboard |
| `invert` | 反色 | 反色 | Invert |

`enhance` (增強, Enhance) and `lighten` (柔和, Soft) are looks of earlier versions. They are not offered; a page that has
one keeps it.

## One-tap fix

The button is 一鍵修復 / 一键修复 / One-tap fix. Phone and web app say what was done, the tools site what a switch does.

| id | zh-Hant | zh-Hans | en (done) | en (switch) |
|---|---|---|---|---|
| `fingers` | 去手指 | 去手指 | Fingers removed | |
| `corners` | 補齊圓角 | 补齐圆角 | Corners filled | |
| `edges` | 去黑邊 | 去黑边 | Dark edges removed | |
| `flat` | 拉平彎曲 | 拉平弯曲 | Bent paper flattened | |
| `shadows` | 去陰影 | 去阴影 | Shadows removed | Remove shadows |
| `lighting` | 補光 | 补光 | Brightened | Brighten |
| `color_cast` | 去色偏 | 去色偏 | Color cast removed | Remove color cast |
| `show_through` | 去透字 | 去透字 | Show-through removed | Remove show-through |
| `moire` | 去摩爾紋 | 去摩尔纹 | Moiré removed | Remove moiré |
| `grain` | 去雜訊 | 去噪点 | Grain removed | |
| `sharpen` | 銳化 | 锐化 | Sharpened | Sharpen |
| `specks` | 去污點 | 去污点 | Specks removed | Remove specks |

The first four are functions of their own in the library, not in `AUTO_FIXES`. `grain` has no switch: every look takes it off by itself.

## Adjust

| | zh-Hant | zh-Hans | en |
|---|---|---|---|
| sheet / section | 調整 | 调整 | Adjust |
| brightness | 亮度 | 亮度 | Brightness |
| contrast | 對比 | 对比度 | Contrast |
| sharpness | 清晰度 | 清晰度 | Sharpness |

## Modes and outputs

| | zh-Hant | zh-Hans | en |
|---|---|---|---|
| customs mode | 海關 | 海关 | Customs |
| true-size copy | 原大影印 | 原大复印 | True-size copy |
| carbon-copy form | 複寫聯 | 复写联 | Carbon copy |
| handwriting: remove all | 全部去除 | 全部去除 | Remove all |
| handwriting: keep red marking | 只去作答 | 只去作答 | Answers only |
| exam versions | 原卷 / 空白卷 | 原卷 / 空白卷 | Original / Blank |
| book spread | 書本跨頁 | 书本跨页 | Book spread |
