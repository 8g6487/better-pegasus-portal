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
| 服務／優惠衝突 | 「Pegasus Basic / Premium（組裝・燒機）」與「【不含組裝服務】全套主機淨零件即減」不可同時使用 |
| 關鍵字標籤 | 由商品品名自動抓出晶片組、容量、尺寸等關鍵字並標色 |
| GP / 低價計算 | 依「總額、附加費、總成本」即時算出 GP 與 99% / 98% 低價 |
| 地址欄加高 | 地址輸入框加高、可一鍵複製 |
| 其他 | 負庫存高亮、付款狀態警告、常用按鈕放大等 |

## 更新

腳本會依 `@updateURL` 自動檢查新版本。手動更新：重新點上面的 raw 連結，管理器會顯示「更新」。

## 注意

- 這個 repo 只放 `better-pegasus-portal.user.js`（單檔，已包含全部程式碼）。
  本機的 `content.js` 原始碼、`.bak` 備份、`.claude/` 設定都**不在** repo 內。
- 腳本只在 `shop.pegasus.hk` 執行，不會連線到任何外部服務，也不會送出任何資料。
