// ==UserScript==
// @name         Better Pegasus Portal
// @namespace    better-pegasus-portal
// @version      5.4.11
// @description  Pegasus 後台小工具：硬件相容性提示、關鍵字標籤、GP 計算、地址欄加高、快速印單與常用操作捷徑。
// @author       better-pegasus-portal
// @match        https://shop.pegasus.hk/*
// @run-at       document-end
// @grant        none
// @updateURL    https://raw.githubusercontent.com/8g6487/better-pegasus-portal/main/better-pegasus-portal.user.js
// @downloadURL  https://raw.githubusercontent.com/8g6487/better-pegasus-portal/main/better-pegasus-portal.user.js
// ==/UserScript==

/*
 * 這個檔案由 build-userscript.ps1 自動產生，請不要直接改它：
 *   1. 改 content.js（或 manifest.json 的 version / name / description）
 *   2. 執行 build-userscript.ps1
 *   3. 把產生的 better-pegasus-portal.user.js 貼進管理器，或上傳到 GitHub 讓管理器自動更新
 *
 * 與擴充版本的差異：
 *   - 整份 content.js 被包進 IIFE，不會把函式 / 常數洩漏到頁面的 global（避免與官網腳本撞名）。
 *   - 擴充版是 run_at: document_end，這裡用 @run-at document-end，行為一致。
 *   - 沒有 chrome.* API 需求（本腳本原本就沒有用到），@grant none 即可。
 */
(function () {"use strict";


// ---------- 共用：右上角 Toast 通知 ----------

const MAX_TOASTS = 3;

function showPegasusToast(message) {
  let container = document.querySelector(".pegasus-toast-container");
  if (!container) {
    container = document.createElement("div");
    container.className = "pegasus-toast-container";
    container.style.position = "fixed";
    container.style.top = "12px";
    container.style.right = "12px";
    container.style.zIndex = "999999";
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "8px";
    document.body.appendChild(container);
  }

  // 連續點擊時避免 toast 堆到天邊
  while (container.children.length >= MAX_TOASTS) {
    container.firstElementChild.remove();
  }

  const toast = document.createElement("div");
  toast.className = "pegasus-toast";
  toast.textContent = message;
  toast.style.background = "rgba(0,0,0,0.85)";
  toast.style.color = "#fff";
  toast.style.padding = "8px 12px";
  toast.style.borderRadius = "4px";
  toast.style.fontSize = "13px";
  toast.style.boxShadow = "0 2px 6px rgba(0,0,0,0.3)";
  toast.style.maxWidth = "320px";
  toast.style.wordBreak = "break-all";
  toast.style.opacity = "1";
  toast.style.transition = "opacity 0.3s ease-out";

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => {
      toast.remove();
      if (!container.hasChildNodes()) {
        container.remove();
      }
    }, 300);
  }, 3000);
}

// 後台是 https，navigator.clipboard 通常可用；被權限擋住時退回 execCommand。
function legacyCopyText(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  return ok;
}

async function copyTextToClipboard(text, okMessage, failMessage) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
      } catch (clipboardError) {
        // 有 API 但被權限／使用者手勢擋住 → 還有一次機會
        if (!legacyCopyText(text)) throw clipboardError;
      }
    } else if (!legacyCopyText(text)) {
      throw new Error("execCommand copy failed");
    }
    showPegasusToast(okMessage);
  } catch (error) {
    showPegasusToast(failMessage);
  }
}

// ---------- 共用：位置更新排程（scroll / resize 以 rAF 合併，避免每個元素各自監聽） ----------

const POSITION_UPDATERS = new Set();
let positionUpdateRaf = null;

function schedulePositionUpdate() {
  if (positionUpdateRaf !== null) return;
  positionUpdateRaf = requestAnimationFrame(() => {
    positionUpdateRaf = null;
    POSITION_UPDATERS.forEach((fn) => {
      try {
        fn();
      } catch (error) {
        console.error("[BPP] position updater failed", error);
      }
    });
  });
}

function registerPositionUpdater(fn) {
  POSITION_UPDATERS.add(fn);
  return () => POSITION_UPDATERS.delete(fn);
}

window.addEventListener("scroll", schedulePositionUpdate, { passive: true });
window.addEventListener("resize", schedulePositionUpdate);

// ---------- 一般：高亮負數庫存 ----------

// 只有「庫存 : -1」這種「標籤就是庫存」的欄位才算；
// 「代理庫存」「落貨時庫存」「落單前庫存」等任何帶中文前綴的都不上色。
const STOCK_SEGMENT_SOURCE = "([^\\s:：|｜]{0,6})庫存\\s*[:：]\\s*(-?\\d+(?:\\.\\d+)?)";
const STOCK_OTHER_LABEL_RE = /(落貨時|落單前|代理)/;
const CJK_RE = /[\u3400-\u9fff]/;

function findNegativeStockMatch(text) {
  const re = new RegExp(STOCK_SEGMENT_SOURCE, "g");
  const source = String(text || "");
  let match;
  while ((match = re.exec(source))) {
    const label = (match[1] || "").trim();
    if (STOCK_OTHER_LABEL_RE.test(label)) continue;
    // 任何中文前綴（未來新增的「XXX庫存」也一樣）都不算「庫存」本欄
    if (CJK_RE.test(label)) continue;
    if (Number(match[2]) < 0) return match;
  }
  return null;
}

function highlightNegativeStock() {
  // 庫存補回正數後要把舊的高亮拿掉
  document.querySelectorAll("p.pegasus-highlighted").forEach((p) => {
    if (findNegativeStockMatch(p.textContent || "")) return;
    p.classList.remove("pegasus-highlighted");
    p.style.removeProperty("background");
    p.style.removeProperty("color");
    p.style.removeProperty("font-weight");
    p.style.removeProperty("font-size");
  });

  document.querySelectorAll("p:not(.pegasus-highlighted)").forEach((p) => {
    const text = p.textContent || "";
    if (!findNegativeStockMatch(text)) return;
    // 同一個元素裡混著「落單前庫存 / 落貨時庫存 / 代理庫存」時不上色，避免連它們一起標記
    if (STOCK_OTHER_LABEL_RE.test(text)) return;
    p.classList.add("pegasus-highlighted");
    p.style.setProperty("background", "orange", "important");
    p.style.setProperty("color", "red", "important");
    p.style.setProperty("font-weight", "bold", "important");
    p.style.setProperty("font-size", "120%", "important");
  });
}

// ---------- 負數庫存：「查詢貨期」按鈕（浮動於商品列左側，不影響表格結構） ----------

let leadTimeButtons = [];

function clearLeadTimeButtons() {
  leadTimeButtons.forEach(({ button }) => button.remove());
  leadTimeButtons = [];
}

function getLeadTimeButtonPosition(row) {
  const rect = row.getBoundingClientRect();
  return {
    left: rect.left + window.scrollX,
    top: rect.top + window.scrollY + rect.height / 2,
  };
}

function updateLeadTimeButtonPositions() {
  leadTimeButtons.forEach(({ row, button }) => {
    const { left, top } = getLeadTimeButtonPosition(row);
    button.style.left = `${left}px`;
    button.style.top = `${top}px`;
  });
}

registerPositionUpdater(updateLeadTimeButtonPositions);

function addLeadTimeButtons() {
  clearLeadTimeButtons();

  document.querySelectorAll(".product-list tr").forEach((tr) => {
    const negativeP = Array.from(tr.querySelectorAll("td.name p")).find((p) =>
      findNegativeStockMatch(p.textContent),
    );

    if (!negativeP) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pegasus-leadtime-btn";
    btn.textContent = "查詢貨期";
    btn.style.cssText = `
      position: absolute;
      transform: translate(calc(-100% - 8px), -50%);
      white-space: nowrap;
      font-size: 12px;
      line-height: 1.4;
      padding: 4px 8px;
      background: #3e5fff;
      color: #fff;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      z-index: 1000;
      box-shadow: 0 1px 3px rgba(0,0,0,0.3);
    `;

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();

      // 點擊當下才讀，避免使用者改過品名後仍複製舊值
      const nameInput = tr.querySelector("td.name .input input");
      const productName = nameInput ? nameInput.value.trim() : "";
      const skuP = tr.querySelector('td.name p[title="sku"]');
      const partNumber = skuP ? skuP.textContent.trim() : "";
      const orderNumber = getOrderId();

      // 訂單號在「付款建立」頁是沒有的；不要複製出「#null」
      const prefix = orderNumber ? `#${orderNumber}\n` : "";
      const text = `${prefix}${productName}\n貨號: ${partNumber}\n貨期?`;

      copyTextToClipboard(text, "已複製 Lead Time 查詢文字", "複製失敗，請手動複製");
    });

    const { left, top } = getLeadTimeButtonPosition(tr);
    btn.style.left = `${left}px`;
    btn.style.top = `${top}px`;

    document.body.appendChild(btn);
    leadTimeButtons.push({ row: tr, button: btn });
  });
}

// ---------- 關鍵字 overlay + 相容性檢查（以高亮關鍵字為基礎） ----------

let keywordOverlays = [];

function clearKeywordOverlays() {
  keywordOverlays.forEach(({ overlay }) => overlay.remove());
  keywordOverlays = [];
}

// 若輸入框旁有原生的 .input-tag（現貨/未scan/限砌機 等徽章），
// 讓我們自己的關鍵字標籤緊接在它右邊，避免疊在一起；
// 找不到時 fallback 回舊的固定偏移。
function getOverlayAnchor(input) {
  const rect = input.getBoundingClientRect();
  const wrapper = input.closest(".input") || input.parentElement;
  const tagEl = wrapper ? wrapper.querySelector(".input-tag") : null;

  if (tagEl) {
    // 用「最後一個徽章」的位置，而非整個 .input-tag 容器
    // （容器本身可能被撐到整行寬度，導致算出來的位置太靠右）。
    const badges = Array.from(tagEl.children);
    const lastBadge = badges[badges.length - 1] || tagEl;
    const badgeRect = lastBadge.getBoundingClientRect();
    if (badgeRect.width > 0) {
      return {
        left: badgeRect.right + window.scrollX + 6,
        top: badgeRect.top + window.scrollY,
      };
    }
  }

  return {
    left: rect.left + window.scrollX + 125,
    top: rect.top + window.scrollY - 25,
  };
}

function updateKeywordOverlayPositions() {
  keywordOverlays.forEach(({ input, overlay }) => {
    const { left, top } = getOverlayAnchor(input);
    overlay.style.left = `${left}px`;
    overlay.style.top = `${top}px`;
  });
}

registerPositionUpdater(updateKeywordOverlayPositions);

// ---------- 硬件相容性查表 ----------

const CHIPSET_META = {
  A520: { platform: "AMD", socket: "AM4", ram: ["DDR4"] },
  A620: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  B450: { platform: "AMD", socket: "AM4", ram: ["DDR4"] },
  B550: { platform: "AMD", socket: "AM4", ram: ["DDR4"] },
  X570: { platform: "AMD", socket: "AM4", ram: ["DDR4"] },

  B650: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  B650E: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  B840: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  B850: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  X670: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  X670E: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  X870: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },
  X870E: { platform: "AMD", socket: "AM5", ram: ["DDR5"] },

  // LGA1200（10 / 11 代 Core）
  H410: { platform: "Intel", socket: "LGA1200", ram: ["DDR4"] },
  B460: { platform: "Intel", socket: "LGA1200", ram: ["DDR4"] },
  H470: { platform: "Intel", socket: "LGA1200", ram: ["DDR4"] },
  Z490: { platform: "Intel", socket: "LGA1200", ram: ["DDR4"] },
  H510: { platform: "Intel", socket: "LGA1200", ram: ["DDR4"] },
  B560: { platform: "Intel", socket: "LGA1200", ram: ["DDR4"] },
  Z590: { platform: "Intel", socket: "LGA1200", ram: ["DDR4"] },

  H610: { platform: "Intel", socket: "LGA1700", ram: ["DDR4", "DDR5"] },
  H770: { platform: "Intel", socket: "LGA1700", ram: ["DDR4", "DDR5"] },
  B660: { platform: "Intel", socket: "LGA1700", ram: ["DDR4", "DDR5"] },
  B760: { platform: "Intel", socket: "LGA1700", ram: ["DDR4", "DDR5"] },
  Z690: { platform: "Intel", socket: "LGA1700", ram: ["DDR4", "DDR5"] },
  Z790: { platform: "Intel", socket: "LGA1700", ram: ["DDR4", "DDR5"] },

  H810: { platform: "Intel", socket: "LGA1851", ram: ["DDR5"] },
  B860: { platform: "Intel", socket: "LGA1851", ram: ["DDR5"] },
  Z890: { platform: "Intel", socket: "LGA1851", ram: ["DDR5"] },
};

// 由 CHIPSET_META 自動產生「是否為主機板晶片組型號」的比對式，
// 以後補晶片組只要動上面那張表，不會出現表與 regex 不同步的情況。
const CHIPSET_NAME_RE = new RegExp(
  `(?:${Object.keys(CHIPSET_META)
    .sort((a, b) => b.length - a.length)
    .join("|")})(?![0-9])`,
  "i",
);

const GPU_PSU_RULES = [
  { name: "RTX 5090", pattern: /RTX\s*5090/i, minPsu: 1000, highCpuMin: 1200 },
  { name: "RTX 5080", pattern: /RTX\s*5080/i, minPsu: 850, highCpuMin: 1000 },
  {
    name: "RTX 5070 Ti",
    pattern: /RTX\s*5070\s*TI/i,
    minPsu: 750,
    highCpuMin: 850,
  },
  {
    name: "RTX 5070",
    pattern: /RTX\s*5070(?!\s*TI)/i,
    minPsu: 650,
    highCpuMin: 850,
  },
  {
    name: "RTX 5060 Ti",
    pattern: /RTX\s*5060\s*TI/i,
    minPsu: 600,
    highCpuMin: 750,
  },
  {
    name: "RTX 5060",
    pattern: /RTX\s*5060(?!\s*TI)/i,
    minPsu: 550,
    highCpuMin: 650,
  },

  {
    name: "RTX 4090",
    pattern: /RTX\s*4090/i,
    minPsu: 1000,
    highCpuMin: 1200,
  },
  {
    name: "RTX 4080",
    pattern: /RTX\s*4080/i,
    minPsu: 850,
    highCpuMin: 1000,
  },
  {
    name: "RTX 4070 Ti",
    pattern: /RTX\s*4070\s*TI/i,
    minPsu: 750,
    highCpuMin: 850,
  },
  {
    name: "RTX 4070",
    pattern: /RTX\s*4070(?!\s*TI)/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RTX 4060 Ti",
    pattern: /RTX\s*4060\s*TI/i,
    minPsu: 600,
    highCpuMin: 700,
  },
  {
    name: "RTX 4060",
    pattern: /RTX\s*4060(?!\s*TI)/i,
    minPsu: 550,
    highCpuMin: 650,
  },

  {
    name: "RX 9070 XT",
    pattern: /RX\s*9070\s*XT/i,
    minPsu: 750,
    highCpuMin: 850,
  },
  {
    name: "RX 9070 GRE",
    pattern: /RX\s*9070\s*GRE/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RX 9070",
    pattern: /RX\s*9070(?!\s*(XT|GRE))/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RX 9060 XT 16GB",
    pattern: /RX\s*9060\s*XT.*16GB|16GB.*RX\s*9060\s*XT/i,
    minPsu: 550,
    highCpuMin: 650,
  },
  {
    name: "RX 9060 XT 8GB",
    pattern: /RX\s*9060\s*XT.*8GB|8GB.*RX\s*9060\s*XT/i,
    minPsu: 450,
    highCpuMin: 600,
  },
  {
    name: "RX 9060 XT",
    pattern: /RX\s*9060\s*XT/i,
    minPsu: 550,
    highCpuMin: 650,
  },
  {
    name: "RX 7900 XTX",
    pattern: /RX\s*7900\s*XTX/i,
    minPsu: 800,
    highCpuMin: 900,
  },
  {
    name: "RX 7900 XT",
    pattern: /RX\s*7900\s*XT(?!X)/i,
    minPsu: 750,
    highCpuMin: 850,
  },
  {
    name: "RX 7800 XT",
    pattern: /RX\s*7800\s*XT/i,
    minPsu: 700,
    highCpuMin: 800,
  },
  {
    name: "RX 7700 XT",
    pattern: /RX\s*7700\s*XT/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RX 7600 XT",
    pattern: /RX\s*7600\s*XT/i,
    minPsu: 600,
    highCpuMin: 700,
  },
  {
    name: "RX 7600",
    pattern: /RX\s*7600(?!\s*XT)/i,
    minPsu: 550,
    highCpuMin: 650,
  },

  // --- RTX 30 系列 ---
  {
    name: "RTX 3090 Ti",
    pattern: /RTX\s*3090\s*TI/i,
    minPsu: 1000,
    highCpuMin: 1200,
  },
  {
    name: "RTX 3090",
    pattern: /RTX\s*3090(?!\s*TI)/i,
    minPsu: 850,
    highCpuMin: 1000,
  },
  {
    name: "RTX 3080 Ti",
    pattern: /RTX\s*3080\s*TI/i,
    minPsu: 850,
    highCpuMin: 1000,
  },
  {
    name: "RTX 3080",
    pattern: /RTX\s*3080(?!\s*TI)/i,
    minPsu: 750,
    highCpuMin: 850,
  },
  {
    name: "RTX 3070 Ti",
    pattern: /RTX\s*3070\s*TI/i,
    minPsu: 750,
    highCpuMin: 850,
  },
  {
    name: "RTX 3070",
    pattern: /RTX\s*3070(?!\s*TI)/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RTX 3060 Ti",
    pattern: /RTX\s*3060\s*TI/i,
    minPsu: 600,
    highCpuMin: 700,
  },
  {
    name: "RTX 3060",
    pattern: /RTX\s*3060(?!\s*TI)/i,
    minPsu: 550,
    highCpuMin: 650,
  },
  {
    name: "RTX 3050",
    pattern: /RTX\s*3050/i,
    minPsu: 450,
    highCpuMin: 550,
  },

  // --- GTX 16 系列 ---
  {
    name: "GTX 1660 Ti / Super",
    pattern: /GTX\s*1660\s*(?:TI|SUPER)/i,
    minPsu: 450,
    highCpuMin: 550,
  },
  {
    name: "GTX 1660",
    pattern: /GTX\s*1660(?!\s*(?:TI|SUPER))/i,
    minPsu: 450,
    highCpuMin: 500,
  },
  {
    name: "GTX 1650",
    pattern: /GTX\s*1650/i,
    minPsu: 350,
    highCpuMin: 450,
  },

  // --- Intel Arc ---
  {
    name: "Arc A770",
    pattern: /ARC\s*A770/i,
    minPsu: 600,
    highCpuMin: 700,
  },
  {
    name: "Arc A750",
    pattern: /ARC\s*A750/i,
    minPsu: 600,
    highCpuMin: 700,
  },
  {
    name: "Arc A580",
    pattern: /ARC\s*A580/i,
    minPsu: 500,
    highCpuMin: 600,
  },
  {
    name: "Arc B580",
    pattern: /ARC\s*B580/i,
    minPsu: 600,
    highCpuMin: 700,
  },
  {
    name: "Arc B570",
    pattern: /ARC\s*B570/i,
    minPsu: 500,
    highCpuMin: 600,
  },

  // --- RX 6000 系列 ---
  {
    name: "RX 6950 XT",
    pattern: /RX\s*6950\s*XT/i,
    minPsu: 850,
    highCpuMin: 1000,
  },
  {
    name: "RX 6900 XT",
    pattern: /RX\s*6900\s*XT/i,
    minPsu: 850,
    highCpuMin: 1000,
  },
  {
    name: "RX 6800 XT",
    pattern: /RX\s*6800\s*XT/i,
    minPsu: 750,
    highCpuMin: 850,
  },
  {
    name: "RX 6800",
    pattern: /RX\s*6800(?!\s*XT)/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RX 6750 XT",
    pattern: /RX\s*6750\s*XT/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RX 6700 XT",
    pattern: /RX\s*6700\s*XT/i,
    minPsu: 650,
    highCpuMin: 750,
  },
  {
    name: "RX 6700",
    pattern: /RX\s*6700(?!\s*XT)/i,
    minPsu: 550,
    highCpuMin: 650,
  },
  {
    name: "RX 6650 XT",
    pattern: /RX\s*6650\s*XT/i,
    minPsu: 500,
    highCpuMin: 600,
  },
  {
    name: "RX 6600 XT",
    pattern: /RX\s*6600\s*XT/i,
    minPsu: 500,
    highCpuMin: 600,
  },
  {
    name: "RX 6600",
    pattern: /RX\s*6600(?!\s*XT)/i,
    minPsu: 450,
    highCpuMin: 550,
  },
  {
    name: "RX 6500 XT",
    pattern: /RX\s*6500\s*XT/i,
    minPsu: 400,
    highCpuMin: 500,
  },
];

// 輔助：判斷關鍵字是否為尺寸
// 先正規化（大小寫、空格、連字號），令 "M-ATX" / "m atx" / "MATX" 都得到同一結果。
function getSizeLevel(k) {
  const key = (k || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (key === "EATX") return 4;
  if (key === "ATX") return 3;
  if (key === "MATX" || key === "MICROATX") return 2;
  if (key === "ITX" || key === "MINIITX") return 1;
  return 0;
}

// 輔助：從關鍵字判斷平台
function getPlatformFromKeyword(k) {
  const key = (k || "").trim();
  if (key === "AMD" || key === "Intel") return key;
  const chipset = CHIPSET_META[key];
  return chipset ? chipset.platform : null;
}

function getChipsetInfoFromKeywords(keywords) {
  for (const keyword of keywords) {
    const key = (keyword || "").trim();
    if (CHIPSET_META[key]) {
      return { name: key, ...CHIPSET_META[key] };
    }
  }
  return null;
}

function getRamTypesFromKeywords(keywords) {
  const result = new Set();
  keywords.forEach((keyword) => {
    const key = (keyword || "").trim().toUpperCase();
    if (key === "DDR4" || key === "DDR5") {
      result.add(key);
    }
  });
  return [...result];
}

function isSystemProduct(raw) {
  const text = (raw || "").toLowerCase().replace(/\s+/g, " ").trim();

  const strongSignals = [
    "準系統",
    "barebone",
    "mini pc",
    "mini-pc",
    "迷你電腦",
    "筆記型電腦",
    "筆記電腦",
    "notebook",
    "laptop",
    "all-in-one pc",
    "一體式電腦",
    "桌上型電腦",
    "工作站",
  ];

  // 用 regex 而不是字串 includes：「wifi 6e」本身就包含「wifi 6」，
  // 用字串會被算成兩個訊號，任何寫了 WiFi 6E 的主機板都會被誤判成整機。
  // windows 11 / win11 也合成一條，避免「Windows 11 (Win11)」自己就湊滿 2 分。
  const mediumSignals = [
    /win(?:dows)?\s*11/i,
    /wi-?fi\s*6e?/i,
    /wi-?fi\s*-?\s*7/i,
    /連鍵鼠/,
    /連滑鼠鍵盤/,
    /\bsff\b/i,
    /\btower\b/i,
  ];

  if (strongSignals.some((k) => text.includes(k))) {
    return true;
  }

  const mediumHitCount = mediumSignals.filter((re) => re.test(text)).length;
  return mediumHitCount >= 2;
}

function parseCpuInfo(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return null;

  if (
    /Intel/i.test(text) &&
    /Core\s+Ultra/i.test(text) &&
    /\b2\d{2}[A-Z-]*\b/i.test(text)
  ) {
    return {
      platform: "Intel",
      socket: "LGA1851",
      ram: ["DDR5"],
      label: "Intel Core Ultra 200S",
      highEnd: /Core\s+Ultra\s+[79]/i.test(text),
    };
  }

  const intelMatch = text.match(
    /\b(?:Core\s+)?i([3579])[-\s]?(\d{4,5})[A-Z-]*\b/i,
  );
  if (intelMatch) {
    const generation = Math.floor(Number(intelMatch[2]) / 1000);
    if (generation >= 8 && generation <= 14) {
      return {
        platform: "Intel",
        socket: generation >= 12 ? "LGA1700" : generation >= 10 ? "LGA1200" : "LGA1151",
        ram: generation >= 12 ? ["DDR4", "DDR5"] : ["DDR4"],
        label:
          generation >= 12
            ? "Intel Core 12/13/14代"
            : `Intel Core ${generation}代`,
        // 用解析到的位數判斷，而不是回頭對整段字串用 \bi[79]\b
        // （「i714700K」這種無分隔寫法會抓不到）
        highEnd: intelMatch[1] === "7" || intelMatch[1] === "9",
      };
    }
  }

  const amdMatch = text.match(/\bRyzen\s+([3579])\s+([1-9])\d{3}[A-Z0-9-]*\b/i);
  if (amdMatch) {
    const seriesHead = amdMatch[2];
    const highEnd = /Ryzen\s+[79]\b/i.test(text) || /X3D/i.test(text);

    if (["7", "8", "9"].includes(seriesHead)) {
      return {
        platform: "AMD",
        socket: "AM5",
        ram: ["DDR5"],
        label: "AMD Ryzen 7000/8000/9000",
        highEnd,
      };
    }

    if (["1", "2", "3", "4", "5"].includes(seriesHead)) {
      return {
        platform: "AMD",
        socket: "AM4",
        ram: ["DDR4"],
        label: "AMD Ryzen 1000-5000",
        highEnd,
      };
    }
  }

  return null;
}

// 配件（支撐架 / 水冷頭 / 背板…）品名常含「RTX 4090」等字樣，
// 若當成顯卡就會產生「建議 1000W」的假警告，假警告一多真警告就被忽略。
const GPU_ACCESSORY_RE =
  /支撐架|支架|水冷頭|冷頭|散熱膏|散熱貼|背板|貼紙|bracket|backplate|water\s*block|thermal\s*paste|thermal\s*pad/i;

function isGpuAccessory(raw) {
  return GPU_ACCESSORY_RE.test((raw || "").replace(/\s+/g, " "));
}

// 官網品名常夾註冊商標符號（RTX™ 5060、GTX® 1660），會讓「型號緊接數字」的規則
// （/RTX\s*5060/）失配——明明收錄了這張卡卻被當成「未收錄」。比對前先把商標符號
// 換成空白，保留原本的單字邊界。
function stripTrademark(raw) {
  return String(raw || "")
    .replace(/[™®©℠]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseGpuInfo(raw) {
  const text = stripTrademark(raw);
  if (!text) return null;
  if (isGpuAccessory(text)) return null;

  for (const rule of GPU_PSU_RULES) {
    if (rule.pattern.test(text)) {
      return rule;
    }
  }

  return null;
}

// 火牛瓦數：先找「850W」這種寫法（取所有符合項的最大值，避免先寫 12VHPWR 600W
// 就誤抓 600），找不到再從型號猜（A850G / RM750e / NE850G）。
// 型號 fallback 只在 350–1500W 的常識區間內接受，避免把 RTX 5080 之類的數字當瓦數。
function parsePsuWattage(text) {
  const explicit = String(text || "").match(/\b(\d{3,4})\s*W\b/gi) || [];
  const explicitWatts = explicit
    .map((token) => Number((token.match(/\d{3,4}/) || [0])[0]))
    .filter((n) => n >= 100 && n <= 2000);
  if (explicitWatts.length > 0) return Math.max(...explicitWatts);

  const model = text.match(/(?:^|[^0-9])(\d{3,4})\s*(?:G|GM|GX|GE|E|X|P|I|TI)\b/i);
  if (model) {
    const watt = Number(model[1]);
    if (watt >= 350 && watt <= 1500) return watt;
  }

  return 0;
}

function parsePsuInfo(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return null;

  const wattage = parsePsuWattage(text);
  if (!wattage) return null;

  return {
    wattage,
    atx31: /ATX\s*3\.1/i.test(text),
    raw: text,
  };
}

function formatCompatibilityMessage(issueGroups) {
  const sections = [
    { key: "platform", title: "【平台 / CPU / 主機板】" },
    { key: "memory", title: "【記憶體】" },
    { key: "size", title: "【尺寸】" },
    { key: "psu", title: "【電源】" },
    { key: "service", title: "【服務 / 優惠】" },
    { key: "btf", title: "【背插主機板 / 機箱】" },
  ];

  return sections
    .filter(({ key }) => issueGroups[key] && issueGroups[key].length > 0)
    .map(({ key, title }) => {
      const lines = issueGroups[key].map((msg) => `- ${msg}`).join("\n");
      return `${title}\n${lines}`;
    })
    .join("\n\n");
}

function isStorageProduct(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;

  // 主機板標題經常寫 M.2 / PCIe 5.0，不能因此當成硬碟
  if (/主機板|motherboard/i.test(text)) return false;

  const strongSignals = [
    /\bSSD\b/i,
    /\bNVME\b/i,
    /固態/i,
    /硬碟/i,
    /\bHDD\b/i,
    /\bU\.2\b/i,
  ];
  if (strongSignals.some((re) => re.test(text))) return true;

  // 顯示卡／火牛／機箱／螢幕也會提到 PCIe、M.2，先排除
  if (
    isDisplayCardProduct(text) ||
    isPsuProduct(text) ||
    /機箱|case|chassis|顯示器|螢幕|monitor/i.test(text)
  ) {
    return false;
  }

  // 弱訊號：介面 + 容量同時出現（例如「M.2 2280 2TB」）
  const hasInterface =
    /\bM\.2\b|\b(?:2280|2230|2242|2260|22110)\b|\bPCIe\s*[345](?:\.0)?\b|\bGen[345]\b/i.test(
      text,
    );
  const hasCapacity = /\b\d+\s*(?:GB|TB)\b/i.test(text);
  return hasInterface && hasCapacity;
}

/* 電源「線材」不是火牛本體：英規電源線、電源延長線、12VHPWR 模組線… */
function isPsuCableOrAccessory(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  return /線材|cable|電源線|電源供應線|power\s*cord|延長線|轉接線|模組線|插頭|支撐|支架|貼紙/i.test(
    text,
  );
}

function isPsuProduct(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;

  // 線材與配件不是火牛本體（12VHPWR 600W 模組線、英規電源線、支撐架…）
  // 注意：不能只寫「線」（「附壓紋線」「扁線」都在描述火牛本體），要「線材 / 電源線 / 模組線」這種帶名詞的寫法。
  if (isPsuCableOrAccessory(text)) return false;

  // 電源本體一定有「火牛／PSU／80 PLUS」這類字眼；「電源」要排除「電源線」（上面已先擋）。
  // 「模組」單獨出現太寬鬆（模組線、模組化機箱都會中），不能當強訊號。
  const strongSignals =
    /火牛|\bPSU\b|\b80\s*PLUS\b|\bSFX(?:-L)?\b|\bATX\s*3\.1\b|金牌|銀牌|銅牌|白金牌|鉑金|鈦金|\bgold\b|\bplatinum\b|\bbronze\b|\btitanium\b/i;
  const hasWattageModel = parsePsuWattage(text) > 0;
  // 「電源」單獨出現要配瓦數才算（避免「電源線」「電源供應」等描述性字眼）
  const hasPowerWord = /電源/.test(text) && hasWattageModel;
  if (!strongSignals.test(text) && !hasPowerWord) return false;

  const excludeSignals = [
    /主機板/i,
    /機箱/i,
    /\bRTX\b/i,
    /\bGTX\b/i,
    /\bRX\s*\d{4}\b/i,
    /顯示卡/i,
    /顯示器/i,
    /螢幕/i,
    /monitor/i,
  ];

  if (excludeSignals.some((re) => re.test(text))) return false;

  // 沒有「850W」也要能從型號（A850G / RM750e）抓到瓦數
  return parsePsuWattage(text) > 0;
}

function isDisplayCardProduct(raw) {
  const text = stripTrademark(raw);
  if (!text) return false;

  const hasGpuAccessory = isGpuAccessory(text);
  if (hasGpuAccessory) return false;

  // 後台常把型號寫成「RTX5070Ti」「GTX1660」不帶空白，\bRTX\b 這種邊界抓不到，
  // 所以再用「去掉空白與連字號」的版本測一次。
  const compact = text.replace(/[\s-]+/g, "");

  return (
    /\bRTX\b/i.test(text) ||
    /\bGTX\b/i.test(text) ||
    /\bRX\s*\d{4}\b/i.test(text) ||
    /\bArc\s*[AB]\d{3}\b/i.test(text) ||
    /RTX\d{3,4}/i.test(compact) ||
    /GTX\d{3,4}/i.test(compact) ||
    /RX\d{4}/i.test(compact) ||
    /Arc[AB]\d{3}/i.test(compact) ||
    /顯示卡/i.test(text) ||
    /graphics?\s*card/i.test(text) ||
    /\bVGA\b/i.test(text)
  );
}

function isMotherboardProduct(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;

  const hasBoardWord = /主機板|motherboard/i.test(text);
  // 不用 \b...\b：B650M / B760M / B850M 等後綴很常見；型號清單由 CHIPSET_META 產生
  const hasChipsetWord = CHIPSET_NAME_RE.test(text);

  if (!hasBoardWord && !hasChipsetWord) return false;

  // 機箱 / 螢幕 / 路由器就算寫到「主機板」三個字也不是主機板本體
  // （例：「ASUS A21 M-ATX 機箱 (支援背插主機板)」）
  if (/機箱|chassis|\bcase\b|顯示器|螢幕|monitor|路由器|router/i.test(text)) return false;

  if (hasBoardWord) return true;

  // 只有晶片組型號時，排除其他同樣會寫到晶片組字眼的類別。
  // 注意：不要用 isStorageProduct 排除——主機板品名常寫 (4×M.2, 128GB)，
  // 那會讓「B760-F (4×M.2, 128GB)」被誤判成硬碟，主機板檢查就整段失效。
  return !(isDisplayCardProduct(text) || isPsuProduct(text));
}

function isBtfCase(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;

  if (isDisplayCardProduct(text)) return false;

  const hasCaseSignal = /機箱|case|chassis/i.test(text);
  const hasBtfSignal = /(?:\bBTF\b|背插)/i.test(text);

  return hasCaseSignal && hasBtfSignal;
}

// ========== BTF 偵測 helper ==========
function isBtfMotherboard(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return false;

  const hasBtfSignal = /(?:\bBTF\b|背插)/i.test(text);
  return isMotherboardProduct(text) && hasBtfSignal;
}

function fastCheckCompatibility(productRows) {
  const issueGroups = {
    platform: [],
    memory: [],
    size: [],
    psu: [],
    service: [],
    btf: [],
  };

  const HARD_GROUPS = new Set(["platform", "memory", "size", "service"]);
  const tagTones = new Map();

  const markKeywordTone = (group, keyword) => {
    const key = (keyword || "").trim();
    if (!key) return;
    const tone = HARD_GROUPS.has(group) ? "danger" : "warning";
    const existing = tagTones.get(key);
    if (!existing || (existing === "warning" && tone === "danger")) {
      tagTones.set(key, tone);
    }
  };

  const addIssue = (group, message, relatedKeywords = []) => {
    if (!group || !message) return;
    if (!issueGroups[group]) return;
    if (!issueGroups[group].includes(message)) {
      issueGroups[group].push(message);
    }
    relatedKeywords.forEach((k) => markKeywordTone(group, k));
  };

  const filteredRows = productRows.filter((row) => !isSystemProduct(row.raw));
  const keywordRows = filteredRows.map((row) => row.keywords || []);
  const allKeywords = keywordRows.flat();
  const uniqueKeywords = new Set(allKeywords.map((k) => (k || "").trim()));

  // --- 1. RAM 檢查 ---
  // 只從「非主機板」的行收集 RAM 類型：主機板品名本身常寫 DDR4/DDR5，
  // 混進來會令「DDR4 板 + DDR5 RAM」變成籠統的「同時出現兩種」。
  const ramTypesInOrder = new Set();
  filteredRows.forEach((row) => {
    if (isMotherboardProduct(row.raw)) return;
    getRamTypesFromKeywords(row.keywords || []).forEach((ramType) => {
      ramTypesInOrder.add(ramType);
    });
  });
  const orderRamTypes = [...ramTypesInOrder];

  if (orderRamTypes.length > 1) {
    addIssue("memory", "訂單內同時出現 DDR4 和 DDR5 記憶體", [
      "DDR4",
      "DDR5",
    ]);
  }

  // --- 2. 平台檢查 (AMD vs Intel) ---
  // 注意：「AMD」「Intel」是裸關鍵字，可能出現在非 CPU/主機板的配件品名中
  // （例如 Intel 晶片的 WiFi/藍牙接收器），因此只在該行確實是 CPU 或
  // 主機板產品時，才把裸的 AMD/Intel 字眼視為平台判斷依據；
  // 晶片組代號（B850 等）本身就只會出現在主機板品名，不受影響。
  const platforms = new Set();
  filteredRows.forEach((row) => {
    const rowKeywords = row.keywords || [];
    const isCpuRow = Boolean(parseCpuInfo(row.raw));
    const isMoboRow = isMotherboardProduct(row.raw);
    rowKeywords.forEach((k) => {
      const key = (k || "").trim();
      if ((key === "AMD" || key === "Intel") && !isCpuRow && !isMoboRow) {
        return;
      }
      const p = getPlatformFromKeyword(key);
      if (p) platforms.add(p);
    });
  });

  if (platforms.has("AMD") && platforms.has("Intel")) {
    addIssue("platform", "訂單內同時出現 AMD 和 Intel 平台", ["AMD", "Intel"]);
  }

  // --- 3. 服務與優惠衝突檢查 ---
  // 實際品名：
  //   「Pegasus Basic - 組裝電腦，五年免費自攜檢查」
  //   「Pegasus Premium - 完整燒機測試，首年上門收機檢查，五年免費自攜檢查」
  //   「【不含組裝服務】全套主機淨零件即減 $250 (最少 7 件)」
  // 舊版只比對寫死的「全套淨零件」關鍵字，抓不到「全套主機淨零件」，
  // 所以這條規則在真實訂單上從來沒觸發過；改成直接看產品名。
  const ASSEMBLY_SERVICE_RE = /pegasus\s*(?:basic|premium)/i;
  const NET_PARTS_PROMO_RE = /不含組裝服務|淨零件/i;

  const assemblyRows = filteredRows.filter((row) =>
    ASSEMBLY_SERVICE_RE.test(row.raw || ""),
  );
  const netPartsRows = filteredRows.filter((row) =>
    NET_PARTS_PROMO_RE.test(row.raw || ""),
  );

  if (assemblyRows.length > 0 && netPartsRows.length > 0) {
    const serviceNames = [];
    assemblyRows.forEach((row) => {
      const name = /pegasus\s*premium/i.test(row.raw)
        ? "Pegasus Premium"
        : "Pegasus Basic";
      if (!serviceNames.includes(name)) serviceNames.push(name);
    });

    addIssue(
      "service",
      `「${serviceNames.join(" / ")}（組裝／燒機服務）」與「不含組裝服務的淨零件優惠」不可同時使用，請二選一。`,
      [...serviceNames, "不含組裝服務"],
    );
  }

  // --- 4. 主機板與機箱尺寸檢查 ---
  let mbSize = 0;
  let mbName = "";
  let caseSize = 0;
  let caseName = "";

  filteredRows.forEach((row) => {
    const rowKeywords = row.keywords || [];
    const isMobo = isMotherboardProduct(row.raw);
    const isCase =
      /機箱|chassis|\bcase\b/i.test(row.raw) ||
      rowKeywords.some((k) => k === "機箱");

    let maxRowSize = 0;
    let sizeName = "";

    rowKeywords.forEach((k) => {
      const level = getSizeLevel(k);
      if (level > maxRowSize) {
        maxRowSize = level;
        sizeName = (k || "").trim();
      }
    });

    if (isMobo && maxRowSize > 0) {
      mbSize = maxRowSize;
      mbName = sizeName;
    }

    if (isCase && maxRowSize > 0) {
      caseSize = maxRowSize;
      caseName = sizeName;
    }
  });

  if (mbSize > 0 && caseSize > 0 && mbSize > caseSize) {
    addIssue("size", `主機板 ${mbName} 與機箱 ${caseName} 不相容`, [
      mbName,
      caseName,
    ]);
  }

  const cpuInfos = filteredRows
    .map((row) => parseCpuInfo(row.raw))
    .filter(Boolean);
  const gpuRows = filteredRows.filter((row) => isDisplayCardProduct(row.raw));
  const gpuInfos = gpuRows.map((row) => parseGpuInfo(row.raw)).filter(Boolean);
  const psuInfos = filteredRows
    .filter((row) => isPsuProduct(row.raw))
    .map((row) => parsePsuInfo(row.raw))
    .filter(Boolean)
    .sort((a, b) => b.wattage - a.wattage);

  // 品名像火牛但讀不到瓦數（例如只寫型號 TG-650S）→ 之後的提示要說清楚是哪種情況。
  // 電源線本身不算（英規電源線也含「電源」二字，但它不是火牛）。
  const psuLookalikes = filteredRows.filter(
    (row) =>
      /火牛|電源|\bPSU\b|\b80\s*PLUS\b/i.test(row.raw) &&
      !isPsuCableOrAccessory(row.raw) &&
      parsePsuWattage(row.raw) === 0,
  );

  const moboRows = filteredRows.filter((row) => isMotherboardProduct(row.raw));
  const moboInfos = moboRows
    .map((row) => ({
      raw: row.raw,
      chipset: getChipsetInfoFromKeywords(row.keywords || []),
      boardRamTypes: getRamTypesFromKeywords(row.keywords || []),
    }))
    .filter((row) => row.chipset);

  const cpuSockets = new Set(cpuInfos.map((info) => info.socket));
  if (cpuSockets.size > 1) {
    addIssue("platform", "訂單內偵測到多個不同 CPU 平台", [...platforms]);
  }

  const cpuInfo = cpuInfos[0] || null;
  // 多張顯卡時用「需求最高」那張，否則第二張 5090 會被第一張 3050 蓋掉
  const gpuInfo =
    gpuInfos.length > 0
      ? gpuInfos.reduce((best, next) => (next.minPsu > best.minPsu ? next : best))
      : null;
  const psuInfo = psuInfos[0] || null;

  if (cpuInfo) {
    moboInfos.forEach(({ chipset, boardRamTypes }) => {
      if (
        chipset.socket &&
        cpuInfo.socket &&
        chipset.socket !== cpuInfo.socket
      ) {
        addIssue(
          "platform",
          `CPU ${cpuInfo.socket} 與主機板 ${chipset.name} 不相容`,
          [chipset.name],
        );
      }

      if (
        boardRamTypes.length > 0 &&
        boardRamTypes.some((ramType) => !cpuInfo.ram.includes(ramType))
      ) {
        addIssue(
          "memory",
          `CPU ${cpuInfo.socket} 僅支援 ${cpuInfo.ram.join("/")}，但主機板標示為 ${boardRamTypes.join("/")}`,
          boardRamTypes,
        );
      }
    });

    if (
      orderRamTypes.length > 0 &&
      orderRamTypes.some((ramType) => !cpuInfo.ram.includes(ramType))
    ) {
      addIssue(
        "memory",
        `CPU ${cpuInfo.socket} 僅支援 ${cpuInfo.ram.join("/")}，但訂單內 RAM 為 ${orderRamTypes.join("/")}`,
        orderRamTypes,
      );
    }
  }

  moboInfos.forEach(({ chipset, boardRamTypes }) => {
    // 主機板標示的規格 vs 訂單內的 RAM（B760M DDR4 板 + DDR5 記憶體這種）
    if (
      boardRamTypes.length > 0 &&
      orderRamTypes.length > 0 &&
      !boardRamTypes.some((ramType) => orderRamTypes.includes(ramType))
    ) {
      addIssue(
        "memory",
        `主機板標示為 ${boardRamTypes.join("/")}，但訂單內 RAM 為 ${orderRamTypes.join("/")}，兩者不相容`,
        [...boardRamTypes, ...orderRamTypes],
      );
    }

    if (
      chipset.ram &&
      boardRamTypes.length > 0 &&
      boardRamTypes.some((ramType) => !chipset.ram.includes(ramType))
    ) {
      addIssue(
        "memory",
        `主機板 ${chipset.name} 僅支援 ${chipset.ram.join("/")}，但品名標示為 ${boardRamTypes.join("/")}`,
        [chipset.name, ...boardRamTypes],
      );
    }

    if (
      chipset.ram &&
      orderRamTypes.length > 0 &&
      orderRamTypes.some((ramType) => !chipset.ram.includes(ramType))
    ) {
      addIssue(
        "memory",
        `主機板 ${chipset.name} 僅支援 ${chipset.ram.join("/")}，但訂單內 RAM 為 ${orderRamTypes.join("/")}`,
        [chipset.name, ...orderRamTypes],
      );
    }
  });

  if (gpuInfo && psuInfo) {
    if (psuInfo.wattage < gpuInfo.minPsu) {
      addIssue(
        "psu",
        `${gpuInfo.name} 建議至少 ${gpuInfo.minPsu}W，但訂單電源為 ${psuInfo.wattage}W`,
        [gpuInfo.name],
      );
    } else if (
      cpuInfo &&
      cpuInfo.highEnd &&
      psuInfo.wattage < gpuInfo.highCpuMin
    ) {
      addIssue(
        "psu",
        `${gpuInfo.name} 搭配高階 CPU 建議至少 ${gpuInfo.highCpuMin}W，但訂單電源為 ${psuInfo.wattage}W`,
        [gpuInfo.name],
      );
    }
  } else if (gpuInfo && !psuInfo) {
    // 有顯卡但抓不到火牛瓦數（沒這行、或品名沒有瓦數）→ 明說，不要靜默放過
    const lookalike = psuLookalikes[0];
    addIssue(
      "psu",
      lookalike
        ? `偵測到顯卡 ${gpuInfo.name}；訂單有疑似火牛「${String(lookalike.raw).slice(0, 40)}」但品名讀不到瓦數，請補上瓦數（例如 650W）或人工確認（建議至少 ${gpuInfo.minPsu}W）。`
        : `偵測到顯卡 ${gpuInfo.name}，但找不到可辨識瓦數的火牛，請人工確認電源是否足夠（建議至少 ${gpuInfo.minPsu}W）。`,
      [gpuInfo.name],
    );
  }

  // --- 4.1 檢查不到就必須說出來（靜默通過比誤報更危險） ---
  if (moboRows.length > moboInfos.length) {
    const unknown = moboRows.find(
      (row) => !moboInfos.some((info) => info.raw === row.raw),
    );
    addIssue(
      "platform",
      `偵測到主機板，但無法辨識晶片組型號${unknown ? `（${String(unknown.raw).slice(0, 40)}）` : ""}，請人工確認 CPU 插槽是否相容。`,
      [],
    );
  }

  if (gpuRows.length > 0 && gpuInfos.length === 0) {
    addIssue(
      "psu",
      `偵測到顯卡（${String(gpuRows[0].raw).slice(0, 40)}），但未收錄其建議瓦數，請人工確認電源是否足夠。`,
      [],
    );
  }

  // --- 5. BTF 軟提醒 ---
  const hasBtfMobo = filteredRows.some((row) => isBtfMotherboard(row.raw));
  const hasExplicitBtfCase = filteredRows.some((row) => isBtfCase(row.raw));

  if (hasBtfMobo && !hasExplicitBtfCase) {
    addIssue(
      "btf",
      "偵測到背插 / BTF 主機板；因機箱品名未明確標示 BTF / 背插，請再確認機箱是否支援背插。",
      ["BTF", "背插"],
    );
  } else if (hasBtfMobo && hasExplicitBtfCase) {
    addIssue(
      "btf",
      "偵測到背插 / BTF 主機板與背插 / BTF 機箱，仍建議再次確認實際型號、開孔位置與走線空間。",
      ["BTF", "背插"],
    );
  }

  // 硬性問題（平台／記憶體／尺寸／服務）用紅色，只提醒（電源／背插）用黃色。
  // 這裡算一次，呼叫端直接用 result.tone，不必自己再判斷一次。
  const isHardIssue = Object.keys(issueGroups).some(
    (group) => HARD_GROUPS.has(group) && issueGroups[group].length > 0,
  );
  const hasAnyIssue = Object.values(issueGroups).some((arr) => arr.length > 0);

  return {
    ok: !hasAnyIssue,
    message: hasAnyIssue ? formatCompatibilityMessage(issueGroups) : "",
    groups: issueGroups,
    tagTones,
    tone: isHardIssue ? "danger" : "warning",
  };
}

// ---------- 共用：右上角 30 秒常駐警告框 ----------

const warningBoxState = new Map();

function showTimedWarningBox(className, message, tone, top) {
  let state = warningBoxState.get(className);
  if (!state) {
    state = { lastMessage: "", timeout: null, hideTimer: null };
    warningBoxState.set(className, state);
  }

  let box = document.querySelector(`.${className}`);

  if (!message) {
    if (state.timeout) {
      clearTimeout(state.timeout);
      state.timeout = null;
    }
    if (state.hideTimer) {
      clearTimeout(state.hideTimer);
      state.hideTimer = null;
    }
    if (box) {
      box.style.opacity = "0";
      state.hideTimer = setTimeout(() => {
        if (box) box.style.display = "none";
        state.hideTimer = null;
      }, 500);
    }
    state.lastMessage = "";
    return;
  }

  const key = `${window.location.pathname}::${tone}::${message}`;
  if (state.lastMessage === key) {
    // 同一則訊息不重繪，但位置上層（相容性警告）可能剛出現／消失，
    // 所以每次都要把 top 校正回來，否則會一直被壓在下層。
    if (box) box.style.top = `${top}px`;
    return;
  }
  state.lastMessage = key;

  if (!box) {
    box = document.createElement("div");
    box.className = className;
    box.style.cssText = `
      position: fixed;
      right: 12px;
      width: 360px;
      max-width: calc(100vw - 24px);
      max-height: 70vh;
      overflow-y: auto;
      padding: 12px 16px;
      border-radius: 4px;
      font-weight: bold;
      font-size: 14px;
      line-height: 1.5;
      z-index: 9999999;
      box-shadow: 0 4px 6px rgba(0,0,0,0.3);
      transition: opacity 0.5s ease-out;
      white-space: pre-line;
    `;
    document.body.appendChild(box);
  }

  box.style.top = `${top}px`;

  if (tone === "warning") {
    box.style.backgroundColor = "#ffe58f";
    box.style.color = "#614700";
    box.style.border = "1px solid #d4b106";
  } else {
    box.style.backgroundColor = "#ff4d4f";
    box.style.color = "#ffffff";
    box.style.border = "none";
  }

  box.textContent = message;
  box.style.display = "block";

  requestAnimationFrame(() => {
    box.style.opacity = "1";
  });

  if (state.timeout) clearTimeout(state.timeout);
  if (state.hideTimer) {
    clearTimeout(state.hideTimer);
    state.hideTimer = null;
  }

  state.timeout = setTimeout(() => {
    box.style.opacity = "0";
    state.hideTimer = setTimeout(() => {
      // 只隱藏仍然是同一則訊息的那個框，避免舊 timer 關掉新警告
      if (state.lastMessage === key && box) {
        box.style.display = "none";
      }
      state.hideTimer = null;
    }, 500);
  }, 30000);
}

// ---------- 兼容性專用 30 秒常駐警告 ----------

function showCompatibilityWarning30s(message, tone = "danger") {
  showTimedWarningBox(
    "pegasus-compat-warning",
    message ? `⚠️ 【兼容性警告】\n${message}` : "",
    tone,
    12,
  );
}

// ---------- 關鍵字比對（模組層只建立一次 regex，避免每次 init 重掃） ----------

const KEYWORD_DEFS = [
  "AMD",
  "Intel",

  ...Object.keys(CHIPSET_META),

  // 顯示卡關鍵字直接由瓦數表產生，表裡加一張卡標籤就會跟著出現（不再手抄）。
  ...GPU_PSU_RULES.map((rule) => rule.name.split("/")[0].trim()),

  "E-ATX",
  "ATX 3.1",
  "ATX",
  "M-ATX",
  "MATX",
  "Micro-ATX",
  "MicroATX",
  "ITX",
  "Mini-ITX",

  "DDR4",
  "DDR5",
  "主機板",
  "機箱",
  "火牛",
  "Pegasus Basic",
  "Pegasus Premium",
  "全套淨零件",
  // 後台優惠品名寫的是「【不含組裝服務】全套主機淨零件即減 $250 (最少 7 件)」，
  // 「全套淨零件」這種縮寫抓不到它，所以要另外收「不含組裝服務」與「淨零件」。
  "不含組裝服務",
  "淨零件",
  "SFX",
  "SFX-L",

  "BTF",
  "背插",
  "背插主機板",
];

const KEYWORD_ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;

// 晶片組代號允許後綴字母（B650M），但不吃掉下一個數字；其餘關鍵字容忍任意空白
// 與大小寫（RTX5070Ti / rtx 5070 ti 都能命中）。
const KEYWORD_MATCHERS = KEYWORD_DEFS.map((rawKeyword) => {
  const key = rawKeyword.trim();
  if (/^[A-Z]\d{3}[A-Z]?$/.test(key)) {
    return { key, re: new RegExp(key + "(?!\\d)", "i") };
  }
  const pattern = key
    .replace(KEYWORD_ESCAPE_RE, "\\$&")
    .replace(/\s+/g, "\\s*");
  return { key, re: new RegExp(pattern, "i") };
});

// 只遮掉「AMD / Intel」這種平台字眼，不要連後面的 Radeon RX / 型號一起遮，
// 否則顯示卡關鍵字會消失。
function maskNonProductBrands(rawValue) {
  return (rawValue || "")
    .replace(/\bAMD(?=\s*(?:Radeon|FreeSync|EXPO))/gi, "___")
    .replace(/\bIntel(?=\s*XMP)/gi, "___");
}

function extractKeywordsForProduct(rawValue) {
  const cleanValue = stripTrademark(maskNonProductBrands(rawValue));

  const tempMatches = KEYWORD_MATCHERS.filter(({ re }) =>
    re.test(cleanValue),
  ).map(({ key }) => key);

  // 短的關鍵字若被長的包含就丟掉（RTX 5070 之於 RTX 5070 Ti）。
  // 尺寸代號例外：機箱寫「ATX / M-ATX / ITX」是「都支援」，若把 ATX 丟掉就會
  // 誤報 ATX 主機板裝不進這個機箱。但「M-ATX 機箱」裡的 ATX 只是字串的一部分
  // （前面是連字號），所以還要求它在原文裡是獨立出現的。
  const SIZE_KEY_RE =
    /^(?:E-ATX|ATX|M-ATX|MATX|Micro-ATX|MicroATX|ITX|Mini-ITX)$/i;
  const isStandaloneSize = (key) => {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^A-Za-z-])${escaped}(?![A-Za-z-])`, "i").test(
      cleanValue,
    );
  };
  const matches = tempMatches.filter(
    (key) =>
      !tempMatches.some((other) => other !== key && other.includes(key)) ||
      (SIZE_KEY_RE.test((key || "").trim()) && isStandaloneSize(key)),
  );

  let normalizedMatches = matches;

  const storageProduct = isStorageProduct(rawValue) && !isMotherboardProduct(rawValue);
  const psuProduct = isPsuProduct(rawValue);
  const gpuProduct = isDisplayCardProduct(rawValue);

  if (storageProduct) {
    normalizedMatches = normalizedMatches.filter((k) => {
      const key = (k || "").trim();
      return !CHIPSET_META[key] && key !== "主機板";
    });
  }

  if (psuProduct) {
    const hasSpecificPsuTag = normalizedMatches.some((k) =>
      ["SFX", "SFX-L", "ATX 3.1"].includes((k || "").trim()),
    );

    if (hasSpecificPsuTag) {
      normalizedMatches = normalizedMatches.filter(
        (k) => (k || "").trim() !== "ATX",
      );
    }
  }

  if (gpuProduct) {
    normalizedMatches = normalizedMatches.filter(
      (k) => !["BTF", "背插", "背插主機板"].includes((k || "").trim()),
    );
  }

  // 尺寸關鍵字有包含關係（M-ATX / E-ATX 也含 "ATX"）已由上面的 includes
  // 過濾處理掉，這裡不必再補一次。

  return [
    ...new Set(normalizedMatches.map((k) => (k || "").trim()).filter(Boolean)),
  ];
}

// 利用「已高亮的關鍵字」做兼容性檢查；每次呼叫都重新掃描
function highlightKeywords() {
  clearKeywordOverlays();

  const inputs = document.querySelectorAll(".product-list td.name .input input");
  const productRows = [];
  const rowsWithInputs = [];

  inputs.forEach((input) => {
    const rawValue = input.value || "";
    const normalizedMatches = extractKeywordsForProduct(rawValue);

    productRows.push({
      raw: rawValue,
      keywords: normalizedMatches,
    });

    if (normalizedMatches.length > 0) {
      rowsWithInputs.push({ input, keywords: normalizedMatches });
    }
  });

  let tagTones = new Map();

  if (productRows.length === 0) {
    // SPA 換頁或尚未有產品行時，清掉上一頁殘留的警告
    showCompatibilityWarning30s("");
  } else {
    const result = fastCheckCompatibility(productRows);
    tagTones = result.tagTones || new Map();

    if (result && !result.ok) {
      showCompatibilityWarning30s(result.message, result.tone);
    } else {
      showCompatibilityWarning30s("");
    }
  }

  const TAG_STYLES = {
    neutral:
      "background:#3c3f44; color:#f0f0f0; padding:2px 8px; border-radius:10px; font-size:12px; font-weight:600; line-height:1.4; display:inline-block;",
    warning:
      "background:#fff1b8; color:#7c5800; border:1px solid #d4b106; padding:2px 8px; border-radius:10px; font-size:12px; font-weight:700; line-height:1.4; display:inline-block;",
    danger:
      "background:#ff4d4f; color:#ffffff; padding:2px 8px; border-radius:10px; font-size:12px; font-weight:700; line-height:1.4; display:inline-block;",
  };

  rowsWithInputs.forEach(({ input, keywords: rowKeywords }) => {
    const { left, top } = getOverlayAnchor(input);
    const overlay = document.createElement("div");
    overlay.className = "highlight-overlay";
    overlay.style.position = "absolute";
    overlay.style.left = `${left}px`;
    overlay.style.top = `${top}px`;
    overlay.style.zIndex = "1000";
    overlay.style.pointerEvents = "none";
    overlay.style.display = "flex";
    overlay.style.gap = "4px";
    overlay.style.rowGap = "4px";
    overlay.style.flexWrap = "wrap";
    overlay.style.alignItems = "center";
    overlay.style.maxWidth = "420px";

    overlay.innerHTML = rowKeywords
      .map((k) => {
        const tone = tagTones.get(k) || "neutral";
        const prefix = tone === "danger" ? "⚠ " : "";
        return `<span style="${TAG_STYLES[tone]}">${prefix}${k}</span>`;
      })
      .join(" ");

    document.body.appendChild(overlay);
    keywordOverlays.push({ input, overlay });
  });
}

// ---------- 付款紀錄：「未完成」次數過多警告 ----------

function showPaymentStatusWarning(count) {
  const compatBox = document.querySelector(".pegasus-compat-warning");
  let topOffset = 12;
  if (compatBox && compatBox.style.display !== "none") {
    const rect = compatBox.getBoundingClientRect();
    if (rect.bottom > 0) topOffset = rect.bottom + 8;
  }

  showTimedWarningBox(
    "pegasus-payment-warning",
    count >= 2 ? `⚠️ 【付款警告】此訂單有 ${count} 筆「未完成」付款紀錄` : "",
    "danger",
    topOffset,
  );
}

function countUnfinishedPayments() {
  const statusCells = Array.from(
    document.querySelectorAll('td[data-cell="狀態"]'),
  );
  if (statusCells.length === 0) return 0;

  const countIn = (cells) =>
    cells.reduce(
      (count, cell) =>
        cell.textContent.trim() === "未完成" ? count + 1 : count,
      0,
    );

  const tableInfos = new Map();

  statusCells.forEach((cell) => {
    const table = cell.closest("table");
    if (!table) return;

    let info = tableInfos.get(table);
    if (!info) {
      info = { table, cells: [] };
      tableInfos.set(table, info);
    }
    info.cells.push(cell);
  });

  const isPaymentTable = (table) => {
    const caption = table.caption ? table.caption.textContent : "";
    const headers = Array.from(table.querySelectorAll("th"))
      .map((th) => th.textContent)
      .join(" ");

    // 標題通常是表格前一個 h1-h6，或所在卡片的第一個標題
    let headingText = "";
    let node = table.previousElementSibling;
    while (node && !headingText) {
      if (/^H[1-6]$/.test(node.tagName)) headingText = node.textContent;
      node = node.previousElementSibling;
    }

    if (!headingText) {
      const section = table.closest("section, .card, .panel, .box");
      const heading = section
        ? section.querySelector("h1,h2,h3,h4,h5,h6")
        : null;
      headingText = heading ? heading.textContent : "";
    }

    return /付款|payment|交易|paid/i.test(
      `${caption} ${headers} ${headingText}`,
    );
  };

  const paymentTables = [...tableInfos.values()].filter((info) =>
    isPaymentTable(info.table),
  );

  if (paymentTables.length > 0) {
    return paymentTables.reduce(
      (total, info) => total + countIn(info.cells),
      0,
    );
  }

  // 找不到明確的付款表格時退回舊行為（只計有「狀態」欄的表格）
  return countIn(statusCells);
}

function checkUnfinishedPayments() {
  showPaymentStatusWarning(countUnfinishedPayments());
}

// ---------- 調整輸入框寬度 ----------

// 只索引這幾個標籤，避免每次 init 掃全頁 div/span/label 的 textContent
const INPUT_LABELS = new Set([
  "運費",
  "手續費",
  "雜費",
  "附加費",
  "總額",
  "產品成本",
  "總成本[產品成本及其他訂單費用]",
  "GP",
]);

let labelInputCache = new Map();
let labelIndexBuildTime = 0;

// 只讀元素「自己的」文字節點；用 el.textContent 會把整個祖先 div 的
// 渲染文字都算進來，令任何 div 都似標籤。
function getOwnText(el) {
  let text = "";
  el.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue;
  });
  return text.trim();
}

function buildLabelInputIndex() {
  const index = new Map();

  const assign = (text, input) => {
    const normalized = (text || "").trim();
    if (!normalized || !INPUT_LABELS.has(normalized) || index.has(normalized)) {
      return;
    }
    index.set(normalized, input);
  };

  // 以每個數字輸入框為中心，往上／往左找它的標籤。
  // 這樣可以覆蓋 <label> 包裹、label for=、<span>標籤</span><input>、
  // 以及「標籤與 input 文字同層」等常見後台表單結構。
  document.querySelectorAll('input[type="number"]').forEach((input) => {
    const wrapping = input.closest("label");
    if (wrapping) assign(getOwnText(wrapping), input);

    if (input.id && typeof CSS !== "undefined" && CSS.escape) {
      const forLabel = document.querySelector(
        `label[for="${CSS.escape(input.id)}"]`,
      );
      if (forLabel) assign(getOwnText(forLabel), input);
    }

    let node = input;
    for (let depth = 0; node && depth < 5; depth++) {
      assign(getOwnText(node), input);
      // 標籤文字可能包在巢狀元素內：比對整個子樹文字（input 本身沒有文字）
      assign(node.textContent, input);

      const parent = node.parentElement;
      if (!parent) break;
      assign(getOwnText(parent), input);
      assign(parent.textContent, input);

      // 前面的兄弟節點：<div class="label">總額</div> <input>
      let sibling = node.previousElementSibling;
      for (let hop = 0; sibling && hop < 4; hop++) {
        if (!sibling.querySelector("input")) assign(sibling.textContent, input);
        sibling = sibling.previousElementSibling;
      }

      node = parent;
    }
  });

  // 補漏：純文字標籤（span / label / th / td）與 input 同一個容器。
  document.querySelectorAll("span, label, th, td").forEach((el) => {
    const text = (el.textContent || "").trim();
    if (!INPUT_LABELS.has(text) || index.has(text)) return;

    const container = el.closest("div") || el.parentElement;
    const input = container
      ? container.querySelector('input[type="number"]')
      : null;
    if (input) index.set(text, input);
  });

  labelInputCache = index;
  labelIndexBuildTime = Date.now();
}

function findInputByExactLabel(labelText) {
  const cached = labelInputCache.get(labelText);
  if (cached && cached.isConnected) return cached;

  // 快取過期（SPA 換頁）：重建索引，但 500ms 內只重建一次
  if (Date.now() - labelIndexBuildTime > 500) {
    buildLabelInputIndex();
  }

  const input = labelInputCache.get(labelText);
  return input && input.isConnected ? input : null;
}

// 真實後台的 GP 欄位是 <div>GP<input type="text"></div>：input 不是 number，
// 所以根本不會被 buildLabelInputIndex() 收進索引，findInputByExactLabel("GP") 永遠 null。
// 這裡補一條專用 finder：找「父層自己的文字剛好是 GP」的 input（不限 type）。
function findGPInput() {
  const viaIndex = findInputByExactLabel("GP");
  if (viaIndex) return viaIndex;

  const inputs = document.querySelectorAll("input");
  for (const input of inputs) {
    const parent = input.parentElement;
    if (!parent) continue;

    let ownText = "";
    parent.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) ownText += node.nodeValue;
    });
    if (ownText.trim() === "GP") return input;
  }
  return null;
}

function adjustInputWidths() {
  buildLabelInputIndex();
  INPUT_LABELS.forEach((label) => {
    const input = findInputByExactLabel(label);
    if (input && !input.dataset.widthAdjusted) {
      input.style.width = "120px";
      input.dataset.widthAdjusted = "true";
    }
  });
}

// ---------- GP 顯示（含 2 秒後再檢查 + toast 提示） ----------

function getGPInputs() {
  const total = findInputByExactLabel("總額");
  const fee = findInputByExactLabel("附加費");
  const cost = findInputByExactLabel("總成本[產品成本及其他訂單費用]");
  return { total, fee, cost };
}

let activeGP = null;

function teardownGP() {
  if (!activeGP) return;

  if (activeGP.unregisterPosition) activeGP.unregisterPosition();
  if (activeGP.onInput) {
    document.removeEventListener("input", activeGP.onInput, true);
  }
  if (activeGP.container) activeGP.container.remove();
  activeGP = null;
}

function getNumericValue(input) {
  return parseFloat((input.value || "").replace(/,/g, "")) || 0;
}

function initGPWithInputs(total, fee, cost) {
  // 同一組輸入就沿用舊的標籤（每次 mutation 都重建會閃爍，也會重複註冊位置更新）
  if (
    activeGP &&
    activeGP.total === total &&
    activeGP.fee === fee &&
    activeGP.cost === cost &&
    activeGP.container &&
    activeGP.container.isConnected
  ) {
    activeGP.updatePosition();
    activeGP.updateValues();
    return;
  }

  teardownGP();

  const gpContainer = document.createElement("div");
  gpContainer.className = "gp-display";
  // 跟著版面排（不浮在頁面上）：插在 GP 欄位後面，寬度不夠就自然換行，
  // 不會再壓住「總額 / 附加費」那些輸入框。
  gpContainer.style.position = "static";
  gpContainer.style.display = "inline-flex";
  gpContainer.style.alignItems = "center";
  gpContainer.style.alignSelf = "center";
  gpContainer.style.flex = "0 0 auto";
  gpContainer.style.maxWidth = "100%";
  gpContainer.style.marginLeft = "2px";
  gpContainer.style.whiteSpace = "nowrap";
  gpContainer.style.fontWeight = "600";
  gpContainer.style.fontSize = "12px";
  gpContainer.style.lineHeight = "1.6";
  gpContainer.style.background = "#f9f9f9";
  gpContainer.style.padding = "2px 6px";
  gpContainer.style.borderRadius = "4px";
  gpContainer.style.boxShadow = "0 0 3px rgba(0,0,0,0.15)";
  gpContainer.innerHTML =
    'GP：<span class="gp-value">0.0</span> ｜1% low：<span class="gp-low1">0.0</span> ｜2% low：<span class="gp-low2">0.0</span>';

  const gpInput = findGPInput();

  // 掛在 GP 欄位（label+input 那個 div）後面；找不到 GP 欄位就退而掛在總額欄位後面。
  function updatePosition() {
    const anchor = gpInput && gpInput.isConnected ? gpInput : total;
    if (!anchor || !anchor.isConnected) return;

    const field = anchor.closest("div") || anchor;
    if (gpContainer.previousElementSibling !== field) {
      field.insertAdjacentElement("afterend", gpContainer);
    }
  }

  function updateValues() {
    const totalVal = getNumericValue(total);
    const feeVal = getNumericValue(fee);
    const costVal = getNumericValue(cost);

    // GP = 總額 - 附加費 - 總成本；1% / 2% low 用同一條基準線，
    // 否則三個數字看似同一組公式但實際不一致。
    const gp = totalVal - feeVal - costVal;
    const low1 = totalVal * 0.99 - feeVal - costVal;
    const low2 = totalVal * 0.98 - feeVal - costVal;

    const apply = (selector, value) => {
      const span = gpContainer.querySelector(selector);
      if (!span) return;
      span.textContent = value.toFixed(1);
      span.style.color = value >= 0 ? "green" : "red";
    };

    apply(".gp-value", gp);
    apply(".gp-low1", low1);
    apply(".gp-low2", low2);
  }

  const onInput = (event) => {
    if (!activeGP) return;
    if (
      event.target === total ||
      event.target === fee ||
      event.target === cost
    ) {
      updateValues();
    }
  };
  document.addEventListener("input", onInput, true);

  activeGP = {
    total,
    fee,
    cost,
    container: gpContainer,
    updateValues,
    updatePosition,
    onInput,
    unregisterPosition: registerPositionUpdater(updatePosition),
  };

  updatePosition();
  updateValues();
}

let gpRetryTimer = null;
let gpRetryCount = 0;

function setupGP() {
  const inputs = getGPInputs();

  if (inputs.total && inputs.fee && inputs.cost) {
    gpRetryCount = 0;
    if (gpRetryTimer) {
      clearTimeout(gpRetryTimer);
      gpRetryTimer = null;
    }
    initGPWithInputs(inputs.total, inputs.fee, inputs.cost);
    return;
  }

  // 頁面較慢渲染：保留同一支重試 timer，不要每次 init 都重置它
  // （頁面頻繁 mutation 時，重置會令重試永遠等不到）。
  if (gpRetryTimer || gpRetryCount >= 3) return;
  gpRetryCount += 1;

  gpRetryTimer = setTimeout(() => {
    gpRetryTimer = null;
    setupGP();
  }, 2000);
}

// ---------- 將訂單詳情頁標題顏色改成 #9400d3 ----------

function colorOrderHeaderTitle() {
  const headerRoot = document.querySelector("div.header-title");
  if (!headerRoot) return;
  const title = Array.from(headerRoot.querySelectorAll("h2")).find((h) =>
    /^訂單\s*[:：]\s*#/.test(h.textContent.trim()),
  );
  if (!title) return;
  title.style.color = "#9400d3";
}


// ---------- 運輸按鈕：「運輸」收合在包裝單右邊（選單向上顯示） ----------

const TRANSPORT_NAMES = ["shipany上門", "GogoX", "SF", "執貨", "倉出貨加單"];

let transportMenuState = null;

function teardownTransportMenu() {
  const state = transportMenuState;
  if (!state) return;
  transportMenuState = null;

  if (state.unregisterPosition) state.unregisterPosition();
  if (state.onDocumentClick) {
    document.removeEventListener("click", state.onDocumentClick);
  }
  if (state.menu) state.menu.remove();
  if (state.moreBtn) state.moreBtn.remove();

  // 還原被我們藏起來的站方按鈕
  state.hiddenButtons.forEach((btn) => {
    btn.style.display = "";
  });
}

function setupTransportMoreMenu() {
  if (!isOrderDetailUrl()) return;

  const footer = document.querySelector("footer");
  if (!footer) return;

  const buttons = Array.from(footer.querySelectorAll("button"));

  if (transportMenuState) {
    // 框架重繪了 footer 就重建；否則保持現狀，避免每次 mutation 都閃一下。
    // 但若站方換掉了運輸按鈕（例如訂單更新後重繪），舊的 clone 會指向已移除的
    // 節點，click 變成 no-op，所以按鈕對不上時也要重建。
    const currentTransport = buttons.filter((b) =>
      TRANSPORT_NAMES.includes(b.textContent.trim()),
    );
    const hidden = transportMenuState.hiddenButtons || [];
    const stillValid =
      transportMenuState.moreBtn &&
      transportMenuState.moreBtn.isConnected &&
      hidden.length === currentTransport.length &&
      hidden.every((btn, index) => btn === currentTransport[index]);

    if (stillValid) return;
    teardownTransportMenu();
  }
  const packingBtn = buttons.find((b) => b.textContent.trim() === "包裝單");
  if (!packingBtn) return;

  const transportBtns = buttons.filter((b) =>
    TRANSPORT_NAMES.includes(b.textContent.trim()),
  );
  if (transportBtns.length === 0) return;

  const sampleTransport = transportBtns[0];

  const moreBtn = document.createElement("button");
  moreBtn.type = "button";
  moreBtn.className = `${sampleTransport.className} transport-more-btn`.trim();
  moreBtn.style.cssText = sampleTransport.style.cssText;
  moreBtn.style.marginLeft = "8px";
  moreBtn.textContent = "運輸";

  const menu = document.createElement("div");
  menu.className = "transport-more-menu";
  menu.style.position = "fixed";
  menu.style.background = "#fff";
  menu.style.border = "1px solid #ccc";
  menu.style.borderRadius = "4px";
  menu.style.boxShadow = "0 2px 6px rgba(0,0,0,0.2)";
  menu.style.padding = "4px";
  menu.style.display = "none";
  menu.style.zIndex = "10000";
  menu.style.minWidth = "120px";

  const hiddenButtons = [];

  // 不搬動站方節點（會破壞框架 diff）：原地隱藏，選單內放 clone，
  // click 時再呼叫原按鈕，站方 handler 照常執行。
  transportBtns.forEach((original) => {
    original.style.display = "none";
    hiddenButtons.push(original);

    const clone = document.createElement("button");
    clone.type = "button";
    clone.className = original.className;
    clone.innerHTML = original.innerHTML;
    clone.style.display = "block";
    clone.style.width = "100%";
    clone.style.margin = "2px 0";
    clone.addEventListener("click", () => {
      original.click();
    });
    menu.appendChild(clone);
  });

  function updateMenuPosition() {
    const rect = moreBtn.getBoundingClientRect();
    if (menu.style.display === "none") menu.style.display = "block";
    const menuHeight = menu.offsetHeight || 160;
    menu.style.left = `${rect.left}px`;
    menu.style.top = `${rect.top - menuHeight - 4}px`;
  }

  moreBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (menu.style.display === "none") {
      updateMenuPosition();
    } else {
      menu.style.display = "none";
    }
  });

  const onDocumentClick = () => {
    if (menu.style.display === "block") menu.style.display = "none";
  };
  document.addEventListener("click", onDocumentClick);

  const unregisterPosition = registerPositionUpdater(() => {
    if (menu.style.display === "block") updateMenuPosition();
  });

  packingBtn.insertAdjacentElement("afterend", moreBtn);
  document.body.appendChild(menu);

  transportMenuState = {
    menu,
    moreBtn,
    onDocumentClick,
    unregisterPosition,
    hiddenButtons,
  };
}

// ---------- 付款方式：常用按鈕（下拉選單仍保留作為其他選項） ----------

// value 是舊版後台用的值；aliases 是實際選項文字（中英都放），後台改字也接得住。
const QUICK_PAYMENT_METHODS = [
  { value: "CASH", label: "CASH", aliases: ["門市現金", "現金"] },
  { value: "BANK_IN", label: "Bank In", aliases: ["本地銀行轉帳", "銀行轉帳"] },
  { value: "CREDIT_CARD", label: "Credit Card", aliases: ["信用卡"] },
  { value: "HSBC_PAYME", label: "PayMe", aliases: ["HSBC PayMe", "PayMe HK"] },
  { value: "WECHAT_PAY", label: "WeChat Pay", aliases: ["WeChat Pay HK", "WeChat Pay"] },
  { value: "ALIPAY_HK", label: "Alipay HK", aliases: ["AliPay HK", "Alipay HK"] },
  { value: "OCTOPUS", label: "八達通", aliases: ["OCTOPUS"] },
];

// 正式後台的付款方式 select 是 id="paymentMethod"（camelCase），
// 舊版寫的是 "payment-method"，兩種都接，再不行就用選項內容認。
function findPaymentSelect() {
  const direct = document.querySelector(
    "#paymentMethod, select#payment-method, select[name='paymentMethod'], select[name='payment-method']"
  );
  if (direct) return direct;
  return (
    Array.from(document.querySelectorAll("select")).find((el) =>
      Array.from(el.options).some(
        (o) =>
          /^(CASH|BANK_IN|CREDIT_CARD|ALIPAY_HK|WECHAT_PAY|OCTOPUS|HSBC_PAYME)$/i.test(o.value) ||
          /信用卡|Alipay|WeChat|PayMe|八達通|銀行轉帳/i.test(o.textContent || "")
      )
    ) || null
  );
}

// 選項的 value 可能隨後台版本改動：先比 value，再比選項文字（含中英別名）。
function findPaymentOption(select, { value, label, aliases }) {
  const opts = Array.from(select.options);
  const norm = (s) => String(s || "").trim().toLowerCase();
  const byValue = opts.find((o) => o.value === value);
  if (byValue) return byValue;

  const wanted = [label].concat(aliases || []).map(norm).filter(Boolean);
  const texts = opts.map((o) => ({ o, t: norm(o.textContent) }));

  const exact = texts.find(({ t }) => wanted.includes(t));
  if (exact) return exact.o;

  const partial = texts.find(({ t }) => wanted.some((w) => t.includes(w)));
  return partial ? partial.o : null;
}

function addPaymentMethodQuickButtons() {
  // 只掛在付款頁；訂單頁的「付款方式」欄保持原樣
  if (!isPaymentPageUrl()) {
    const stale = document.querySelector(".bpp-payment-quick-buttons");
    if (stale) stale.remove();
    return;
  }

  const select = findPaymentSelect();
  if (!select) return;

  // 守衛看的是「按鈕列還在不在」，而不是 select 上的旗標：
  // 框架若把按鈕列砍掉但留下 select，旗標會讓按鈕永遠回不來。
  const prev = select.previousElementSibling;
  if (prev && prev.classList.contains("bpp-payment-quick-buttons")) return;
  const staleRow = document.querySelector(".bpp-payment-quick-buttons");
  if (staleRow) staleRow.remove();

  const row = document.createElement("div");
  row.className = "bpp-payment-quick-buttons";
  row.style.display = "flex";
  row.style.flexWrap = "wrap";
  row.style.gap = "6px";
  row.style.margin = "6px 0";

  function refreshActiveState() {
    Array.from(row.children).forEach((btn) => {
      const isActive = btn.dataset.value === select.value;
      btn.style.background = isActive ? "#1a73e8" : "#f1f1f1";
      btn.style.color = isActive ? "#fff" : "#333";
    });
  }

  QUICK_PAYMENT_METHODS.forEach((method) => {
    const option = findPaymentOption(select, method);
    if (!option || option.disabled) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = method.label;
    btn.dataset.value = option.value;
    btn.style.padding = "6px 12px";
    btn.style.border = "1px solid #ccc";
    btn.style.borderRadius = "4px";
    btn.style.cursor = "pointer";
    btn.style.fontSize = "13px";

    btn.addEventListener("click", () => {
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      select.dispatchEvent(new Event("input", { bubbles: true }));
      refreshActiveState();
    });

    row.appendChild(btn);
  });

  if (!row.children.length) return;

  select.insertAdjacentElement("beforebegin", row);
  select.addEventListener("change", refreshActiveState);
  refreshActiveState();
}

// ---------- 地址旁：複製「訂單號 + 區域/地區/分區/地址」 ----------

function addAddressCopyButton() {
  const addressInput = document.querySelector("#address");
  if (!addressInput) return;

  // 用局部作用域守衛，避免別的訂單卡片殘留的按鈕阻擋
  const parent = addressInput.parentElement;
  if (!parent || parent.querySelector(".pegasus-copy-address-btn")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn pegasus-copy-address-btn";
  btn.textContent = "複製地址";
  btn.style.marginLeft = "8px";

  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    const orderNumber = getOrderId() || "";
    const area = document.querySelector("#area")?.value || "";
    const district = document.querySelector("#district")?.value || "";
    const subdistrict = document.querySelector("#subdistrict")?.value || "";
    const address = addressInput.value || "";

    const text = `${orderNumber}\n${[area, district, subdistrict, address]
      .filter(Boolean)
      .join(" ")}`;

    copyTextToClipboard(text, "已複製地址", "複製失敗，請手動複製");
  });

  addressInput.insertAdjacentElement("afterend", btn);
}

// ---------- 地址欄加高：單行 input 看不完整，換成可換行的 textarea ----------

let addressTextarea = null;
let addressInputRef = null;

function setNativeInputValue(input, value) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  if (descriptor && descriptor.set) {
    descriptor.set.call(input, value);
  } else {
    input.value = value;
  }
  // React 只監聽 input 事件，這裡要同步回框架的 state
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function syncAddressFromInput() {
  if (!addressTextarea || !addressInputRef) return;
  if (document.activeElement === addressTextarea) return;
  if (addressTextarea.value === addressInputRef.value) return;
  addressTextarea.value = addressInputRef.value;
}

function expandAddressField() {
  const input = document.querySelector("#address");
  if (!input) return;

  // 有些頁面本來就是 textarea，只要加高
  if (input.tagName === "TEXTAREA") {
    input.style.minHeight = "72px";
    input.style.height = "auto";
    return;
  }

  // 同一支 input 而且 textarea 仍在：只需要維持狀態
  if (
    addressInputRef === input &&
    addressTextarea &&
    addressTextarea.isConnected
  ) {
    if (input.style.display !== "none") input.style.display = "none";
    syncAddressFromInput();
    return;
  }

  // 站方重繪過表單：清掉舊的再重建
  if (addressTextarea) addressTextarea.remove();
  if (addressInputRef) addressInputRef.style.display = "";

  addressInputRef = input;

  const textarea = document.createElement("textarea");
  textarea.className = "bpp-address-textarea";
  textarea.rows = 3;
  textarea.value = input.value;
  textarea.setAttribute("aria-label", "地址");
  textarea.style.cssText = [
    "display:block",
    "width:100%",
    "min-height:72px",
    "box-sizing:border-box",
    "margin:4px 0 0",
    "padding:6px 8px",
    "font:inherit",
    "line-height:1.45",
    "resize:vertical",
  ].join(";");

  textarea.addEventListener("input", () => {
    setNativeInputValue(input, textarea.value);
  });
  textarea.addEventListener("focus", syncAddressFromInput);

  if (!input.dataset.bppAddressSync) {
    input.dataset.bppAddressSync = "true";
    input.addEventListener("input", syncAddressFromInput);
  }

  input.style.display = "none";
  input.insertAdjacentElement("afterend", textarea);

  addressTextarea = textarea;
}

// ========== 初始化所有功能 ==========

function runStep(name, fn) {
  try {
    fn();
  } catch (error) {
    console.error(`[BPP] ${name} failed`, error);
  }
}

function initModules() {
  runStep("highlightNegativeStock", highlightNegativeStock);
  runStep("addLeadTimeButtons", addLeadTimeButtons);
  runStep("highlightKeywords", highlightKeywords);
  runStep("checkUnfinishedPayments", checkUnfinishedPayments);
  runStep("adjustInputWidths", adjustInputWidths);
  if (isOrderDetailUrl()) runStep("setupGP", setupGP);
  runStep("colorOrderHeaderTitle", colorOrderHeaderTitle);
  runStep("setupTransportMoreMenu", setupTransportMoreMenu);
  if (isPaymentPageUrl()) runStep("addPaymentMethodQuickButtons", addPaymentMethodQuickButtons);
  runStep("addAddressCopyButton", addAddressCopyButton);
  runStep("expandAddressField", expandAddressField);
}

// 離開訂單頁 / 付款頁時，把注入的 UI 與 listener 全部收回
function cleanupInjectedUI() {
  teardownGP();
  if (gpRetryTimer) {
    clearTimeout(gpRetryTimer);
    gpRetryTimer = null;
  }
  gpRetryCount = 0;
  teardownTransportMenu();
  clearLeadTimeButtons();
  clearKeywordOverlays();

  document
    .querySelectorAll(
      ".pegasus-compat-warning, .pegasus-payment-warning, .bpp-payment-quick-buttons, .pegasus-copy-address-btn, .bpp-address-textarea",
    )
    .forEach((el) => el.remove());

  if (addressInputRef) {
    addressInputRef.style.display = "";
    addressInputRef = null;
  }
  addressTextarea = null;

  document.querySelectorAll(".pegasus-highlighted").forEach((el) => {
    el.classList.remove("pegasus-highlighted");
    el.style.removeProperty("background");
    el.style.removeProperty("color");
    el.style.removeProperty("font-weight");
    el.style.removeProperty("font-size");
  });

  document.querySelectorAll("[data-width-adjusted]").forEach((el) => {
    delete el.dataset.widthAdjusted;
  });

  warningBoxState.forEach((state) => {
    if (state.timeout) clearTimeout(state.timeout);
    if (state.hideTimer) clearTimeout(state.hideTimer);
  });
  warningBoxState.clear();

  labelInputCache = new Map();
  labelIndexBuildTime = 0;
}

// ========== URL 檢查 + init 排程 ==========

function getOrderId() {
  const match = window.location.pathname.match(/^\/portal\/orders\/(\d+)/);
  return match ? match[1] : null;
}

function isOrderDetailUrl() {
  return /^\/portal\/orders\/\d+\/?$/.test(window.location.pathname);
}

function shouldRunOnThisUrl() {
  return (
    isOrderDetailUrl() ||
    /^\/portal\/payments\/create\/?$/.test(window.location.pathname)
  );
}

// 常用付款方式按鈕只在「付款」頁面出現（訂單頁的付款方式欄不加）
function isPaymentPageUrl() {
  return /^\/portal\/payments\//.test(window.location.pathname);
}

// 我們自己建立的節點也不應觸發 observer 重跑（否則會無限迴圈）
function isOurNode(node) {
  if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;

  const classes = ["pegasus-", "bpp-", "transport-more-btn", "transport-more-menu", "highlight-overlay", "gp-display"];
  return classes.some(
    (cls) =>
      node.classList.contains(cls) ||
      Array.from(node.classList).some((name) => name.startsWith(cls)),
  );
}

let initScheduled = false;
let initTimer = null;
let initRunning = false;

function scheduleInit() {
  if (initScheduled) return;
  initScheduled = true;
  initTimer = setTimeout(() => {
    initScheduled = false;
    initTimer = null;
    runInit();
  }, 250);
}

function runInit() {
  if (initRunning) return;
  initRunning = true;

  observer.disconnect();
  try {
    if (shouldRunOnThisUrl()) {
      initModules();
    } else {
      cleanupInjectedUI();
    }
  } finally {
    initRunning = false;
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

// 監聽 DOM 變化，確保頁面更新後重新掃描
const observer = new MutationObserver((mutations) => {
  const relevant = mutations.some((mutation) => {
    if (mutation.type !== "childList") return false;
    return [...mutation.addedNodes, ...mutation.removedNodes].some(
      (node) => node.nodeType === Node.ELEMENT_NODE && !isOurNode(node),
    );
  });

  if (relevant) scheduleInit();
});

observer.observe(document.body, { childList: true, subtree: true });
runInit();

// 產品名是 <input> 的 value：改字／貼上新名稱不會產生 childList 變動，
// 只靠上面的 observer 會讓相容性警告停在舊結果（例如剛把火牛換成 750W 卻還在報找不到）。
document.addEventListener(
  "input",
  (ev) => {
    const el = ev.target;
    if (!el || !el.closest) return;
    if (!el.closest(".product-list")) return;
    scheduleInit();
  },
  true,
);})();