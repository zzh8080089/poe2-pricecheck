// 流放2雷达助手（市集插件）：雷达网站（www.poe2-radar.abrdns.com）上的部分。
// - 浮动聊天窗口（float.js）：和游戏里的助手、交易站上的窗口是同一段对话。第一次打开是左下角收起的小条，点一下展开。
// - 物品详情（右边滑出来的和单独的物品页）顶上加一个「🐟 问大肥鱼」：把正在看的这件交给大肥鱼。
// - 聊天窗口里「带上我正在看的」「问问正在看的」：把这件（或者这一页的前几行）带上一起问。
// 只读你已经看到的网页文字，点了才发给本机的查价器；不替你点网站上的任何东西。
(() => {
  if (window.__radarSite) return;
  window.__radarSite = true;

  const MAX_TEXT = 1500;
  const MAX_PAGE_TEXT = 2500;
  const MAX_ROWS = 20;
  const SITE_SUFFIX = /\s*·\s*PoE2 市场雷达\s*$/;
  // 读物品详情的文字时先藏起来的：按钮那一栏、图表、数据表（太长）、表单（加入囤货清单）
  const NOT_ITEM_TEXT = ".head-actions, .radar-fish-btn, svg, canvas, details.datatable, .seg, form, button, input, select, label";

  // ---------------------------------------------------------------- 读页面

  /** /item/<分类>/<名字> → 「分类/名字」（雷达里的 key，每一段单独转义过） */
  function keyFromPath(path) {
    if (!path || !path.startsWith("/item/")) return null;
    const key = path
      .slice("/item/".length)
      .replace(/\/+$/, "")
      .split("/")
      .map((seg) => {
        try {
          return decodeURIComponent(seg);
        } catch {
          return seg;
        }
      })
      .join("/");
    return key || null;
  }

  /** 一个节点的文字：先藏起不要的部分，每行去掉多余的空白。 */
  function cleanText(node, hide) {
    if (!node) return "";
    const extra = hide ? [...node.querySelectorAll(hide)] : [];
    const before = extra.map((e) => e.style.display);
    extra.forEach((e) => (e.style.display = "none"));
    const raw = node.innerText || node.textContent || "";
    extra.forEach((e, i) => (e.style.display = before[i]));
    return raw
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }

  const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);

  /** 物品详情所在的那一块：右边滑出来的（#drawer）优先，其次是单独的物品页 */
  function itemView() {
    const drawer = document.getElementById("drawer");
    if (drawer && !drawer.hidden && drawer.querySelector(".drawer-head")) return drawer;
    if (keyFromPath(location.pathname)) return document.querySelector("#main .item-page");
    return null;
  }

  /** 物品详情里的 key：滑出来的那个看「完整页面」链接，单独的物品页看地址 */
  function itemKey(view) {
    if (view.id === "drawer") {
      const a = view.querySelector('.head-actions a[href^="/item/"]');
      return a ? keyFromPath(new URL(a.href, location.origin).pathname) : null;
    }
    return keyFromPath(location.pathname);
  }

  function itemName(view) {
    const h = view.querySelector(".drawer-head h1, .drawer-head h2");
    return (h && h.innerText.trim()) || "雷达网站上的一件";
  }

  /** 正在看的一件：{ kind: "radar-item", title, text }，没在看就是 null */
  function lookingItem() {
    const view = itemView();
    if (!view) return null;
    const key = itemKey(view);
    const name = itemName(view);
    const body = cut(cleanText(view, NOT_ITEM_TEXT), MAX_TEXT);
    return {
      kind: "radar-item",
      title: name,
      text: [key && `雷达里的 key：${key}`, `网址：${location.href}`, body].filter(Boolean).join("\n"),
    };
  }

  function pageTitle() {
    return document.title.replace(SITE_SUFFIX, "").trim() || "雷达网站";
  }

  /** 正在看的这一页：前几行（带 key），没有行就是页面上的文字 */
  function lookingPage() {
    const main = document.getElementById("main");
    if (!main) return null;
    const rows = [...main.querySelectorAll("[data-key]")].filter((r) => r.offsetParent !== null).slice(0, MAX_ROWS);
    const hint = cleanText(document.getElementById("hint"));
    let body;
    if (rows.length) {
      body = rows
        .map((r, i) => {
          const line = (r.innerText || "")
            .split(/[\t\n]+/)
            .map((x) => x.replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .join(" · ");
          return `${i + 1}. ${cut(line, 300)}（key：${r.dataset.key}）`;
        })
        .join("\n");
    } else {
      body = cut(cleanText(main, "svg, canvas, button"), MAX_PAGE_TEXT);
    }
    if (!body) return null;
    return {
      kind: "radar-page",
      title: `雷达网站：${pageTitle()}`,
      text: [`网址：${location.href}`, hint && `这一页的说明：${hint}`, body].filter(Boolean).join("\n"),
    };
  }

  const looking = () => lookingItem() || lookingPage();

  const QUESTION = {
    "radar-item": "这件现在值不值得买或者卖？结合走势说说。",
    "radar-page": "这一页里哪几件最值得注意？为什么？",
  };

  // ---------------------------------------------------------------- 浮动窗口

  const lookOption = document.createElement("label");
  lookOption.innerHTML = `<input type="checkbox"> 带上我正在看的`;
  lookOption.title = "勾上以后，你打的话会带上正在看的这件（或者这一页的前几行）一起发";
  const lookCheckbox = lookOption.querySelector("input");

  const float = globalThis.RadarFloat.create({
    storeKey: "floatBoxSite",
    // 雷达网站上东西多：第一次打开时先收起成小条，不挡表格；放在左下角，不挡右边滑出来的物品详情
    collapsed: true,
    side: "left",
    placeholder: "跟大肥鱼说话…（勾上「带上我正在看的」，它就知道你在看哪件）",
    beforeSend(q) {
      if (!lookCheckbox.checked) return null;
      const l = looking();
      return l ? { ...l, question: q } : null;
    },
  });
  const chat = float.chat;

  /** 把正在看的交给大肥鱼（没写问题就用默认的问法） */
  function askAbout(l) {
    if (!l) {
      chat.showError("这一页上没读到东西");
      return;
    }
    float.expand();
    chat.ask({ ...l, question: QUESTION[l.kind] }, l.title);
  }

  const lookBtn = document.createElement("button");
  lookBtn.type = "button";
  lookBtn.addEventListener("click", () => askAbout(looking()));
  chat.optionSlot.append(lookOption, lookBtn);

  function updateLookButton() {
    const item = itemView();
    const label = item ? `问问这件：${itemName(item)}` : "这页有什么值得看？";
    if (lookBtn.textContent !== label) lookBtn.textContent = label;
  }

  // ---------------------------------------------------------------- 物品详情上的「问大肥鱼」

  function addFishButtons() {
    for (const actions of document.querySelectorAll("#drawer .drawer-head .head-actions, #main .item-page .drawer-head .head-actions")) {
      if (actions.querySelector(".radar-fish-btn")) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      // 用网站自己的按钮样式
      btn.className = "btn radar-fish-btn";
      btn.textContent = "🐟 问大肥鱼";
      btn.title = "把正在看的这件交给大肥鱼（游戏里的助手），回答在右下角的聊天窗口里";
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        askAbout(lookingItem());
      });
      actions.prepend(btn);
    }
  }

  // ---------------------------------------------------------------- 页面变化

  let pending = false;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      addFishButtons();
      updateLookButton();
    });
  });

  async function start() {
    await float.start();
    addFishButtons();
    updateLookButton();
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    // 网站是单页的：换页时地址变了，页面不刷新
    setInterval(updateLookButton, 1000);
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
