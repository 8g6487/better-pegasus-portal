# Better Pegasus Portal（Tampermonkey 版）

Pegasus 後台（`shop.pegasus.hk`）的小工具，原本是 Chrome 擴充，現在打包成單一使用者腳本，可自動更新。

## 安裝

1. 先安裝 **Violentmonkey** 或 **Tampermonkey** 其中一個。
2. 點下面連結，管理器會跳出安裝/更新畫面：

> **https://raw.githubusercontent.com/8g6487/better-pegasus-portal/main/better-pegasus-portal.user.js**

3. 在管理器中確認「安裝」。

## 功能

| 功能 | 說明 |
| --- | --- |
| 硬件相容性提示 | CPU / 主機板插槽、DDR 世代、主機板與機箱尺寸、顯卡建議瓦數（含 BTF 背插提醒） |
| 關鍵字標籤 | 由商品品名自動抓出晶片組、容量、尺寸等關鍵字並標色 |
| GP / 低價計算 | 依「總額、附加費、總成本」即時算出 GP 與 99% / 98% 低價 |
| 地址欄加高 | 地址輸入框加高、可一鍵複製 |
| 快速印單 / 包裝單 | 在「單據 / 包裝單」旁加一顆按鈕，直接開啟列印頁（需自行設定 API 位址，見下） |
| 其他 | 負庫存高亮、付款狀態警告、常用按鈕放大等 |

## 5.4.1 修了什麼

- 補齊 **LGA1200** 晶片組（H410 / B460 / H470 / Z490 / H510 / B560 / Z590），並修好 H510 缺插槽資料的問題。
  以前 `i5-12400F + B560` 這種插槽不相容會**完全沒提示**。
- 火牛偵測：改從型號抓瓦數（`A850G`、`RM750e`、`NE850G`），並把「12VHPWR 600W 模組線」這類線材排除，避免誤判。
- 主機板判定優先於硬碟判定：`B760-F (4×M.2, 128GB)` 這類品名不再被當成硬碟，主機板檢查不會靜默失效。
- 顯卡瓦數表補上 **RTX 30 系、GTX 16 系、Intel Arc、RX 6000 系、RX 7600 XT**。
- 顯卡判定排除支撐架 / 水冷頭 / 散熱膏 / 背板等配件，避免假警告。
- 全部改成「查不到就說出來」：無法辨識晶片組、顯卡未收錄瓦數時會明確提示人工確認，不再靜默放過。
- 快速印單網址改為**按下當下**才組出，SPA 換單不會再指向上一張訂單。

## 快速印單 API 位址（選用）

公開版不含公司內部位址，所以預設**不會顯示**「快速印單 / 快速包裝單」兩顆按鈕。
要用的人請在 `shop.pegasus.hk` 頁面的 console 執行一次：

```js
localStorage.setItem("bpp-api-base", "https://你的印單服務網址")
```

重新整理後兩顆按鈕就會出現；要取消設定就 `localStorage.removeItem("bpp-api-base")`。

## 更新

腳本會依 `@updateURL` 自動檢查新版本。手動更新：重新點上面的 raw 連結，管理器會顯示「更新」。

發佈新版本（維護者）：改 `content.js` → 改 `manifest.json` 的 `version` → 執行 `build-userscript.ps1` → 上傳 `better-pegasus-portal.user.js`。

## 注意

- 這個 repo 只放 `better-pegasus-portal.user.js`（單檔，已包含全部程式碼）。
  本機的 `content.js` 原始碼、`.bak` 備份、`.claude/` 設定都**不在** repo 內。
- 腳本只在 `shop.pegasus.hk` 執行，不會送出任何資料到外部服務（除了你自行設定的印單 API）。
