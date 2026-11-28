// 流放2雷达助手（市集插件）：交易站页面上的部分。
// - 浮动聊天窗口（float.js）：和游戏里的助手是同一段对话。按住顶上那一行拖动，拖右下角调大小，「—」收起。
// - 每条搜索结果右边一个「问助手」按钮：把这一条的物品和价格交给大肥鱼。
// - 「让大肥鱼盯着」：把这个搜索切成交易站自己的实时搜索，新上架的挂单交给大肥鱼判断，值得看的它会提醒你。
// 只读你已经看到的页面文字（物品、词缀、价格，不读卖家），点了才发给本机的查价器；
// 不会替你搜索、翻页、刷新，不点交易站的任何按钮，也不请求交易站。
(() => {
  if (window.__radarAssistant) return;
  window.__radarAssistant = true;

  const ROW_SELECTOR = ".results .row[data-id], .resultset .row[data-id]";
  const MAX_ROW_TEXT = 1500;
  const MAX_PAGE_ROWS = 20;
  /** 实时搜索页面刚打开的这几秒里已经在的挂单不算新货 */
  const GRACE_MS = 6000;
  /** 新货攒多久交一次 */
  const FLUSH_MS = 1500;
  /** 每个搜索记住多少条见过的挂单（刷新页面也不会重复交） */
  const SEEN_KEEP = 300;
  // 交易站自己的按钮文字，读页面文字时去掉
  const BUTTON_TEXT =
    /^(travel to hideout|direct whisper|whisper|copy|前往藏身處|前往藏身处|私訊|私讯|直接私訊|直接私讯|密語|密语)$/i;
  // 读挂单文字时先藏起来的东西：我们自己的按钮，和别的插件（比如 PoeXD）加进结果里的标签、比价
  const NOT_LISTING_TEXT = '.radar-ask-btn, [class*="poexd"]';

  // ---------------------------------------------------------------- 跟后台说话

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: "插件刚更新过，刷新一下这个页面" });
          else resolve(res || { ok: false, error: "没有回应" });
        });
      } catch {
        resolve({ ok: false, error: "插件刚更新过，刷新一下这个页面" });
      }
    });
  }

  const store = globalThis.RadarFloat.store;

  // ---------------------------------------------------------------- 读页面

  /** 交易站地址：/trade2/search/poe2/<赛季>/<搜索编号>[/live] */
  function parseTradeUrl(href = location.href) {
    let u;
    try {
      u = new URL(href);
    } catch {
      return null;
    }
    const m = u.pathname.match(/^\/trade2\/search\/(?:poe2\/)?([^/]+)\/([A-Za-z0-9]+)(\/live)?\/?$/);
    if (!m) return null;
    const base = `${u.origin}/trade2/search/poe2/${m[1]}/${m[2]}`;
    return { league: decodeURIComponent(m[1]), searchId: m[2], live: !!m[3], searchUrl: base, liveUrl: `${base}/live` };
  }

  function league() {
    const m = location.pathname.match(/\/trade2\/(?:search|exchange)\/(?:poe2\/)?([^/]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }
  const withLeague = (text) => (league() ? `赛季：${league()}\n${text}` : text);
  const inLeague = (title) => (league() ? `${title}（${league()}）` : title);

  function pageRows() {
    return [...document.querySelectorAll(ROW_SELECTOR)];
  }

  /** 一个节点的文字：先藏起我们的按钮和别的插件加的东西（还有 hide 选中的），去掉交易站的按钮文字。 */
  function cleanText(node, hide) {
    if (!node) return "";
    const extra = [...node.querySelectorAll(hide ? `${NOT_LISTING_TEXT}, ${hide}` : NOT_LISTING_TEXT)];
    const before = extra.map((e) => e.style.display);
    extra.forEach((e) => (e.style.display = "none"));
    const raw = node.innerText || node.textContent || "";
    extra.forEach((e, i) => (e.style.display = before[i]));
    return raw
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l && !BUTTON_TEXT.test(l))
      .join("\n");
  }

  function rowTitle(row) {
    const lines = [...row.querySelectorAll(".item-popup__header-line, .itemName, .typeLine")]
      .map((e) => e.innerText.trim())
      .filter(Boolean);
    return [...new Set(lines)].slice(0, 2).join(" ");
  }

  /** 价格：页面上的文字，通货是图片时用图片的说明。 */
  function priceText(row) {
    const p = row.querySelector(".price") || row.querySelector('[data-field="price"]');
    if (!p) return "";
    let text = cleanText(p).replace(/\n/g, " ");
    for (const img of p.querySelectorAll("img[alt], img[title]")) {
      const name = img.getAttribute("title") || img.getAttribute("alt");
      if (name && !text.includes(name)) text += ` ${name}`;
    }
    return text.trim();
  }

  /**
   * 一条挂单：物品名、属性和词缀、价格、挂了多久。不读卖家（账号名、角色名、在不在线）。
   * 页面还没画好（没有物品文字）就返回 null，等下次再读。
   */
  function listingOf(row) {
    const id = row.dataset.id;
    const popup = row.querySelector(".middle .item-popup") || row.querySelector(".item-popup") || row.querySelector(".middle");
    if (!id || !popup) return null;
    const title = rowTitle(row);
    const body = cleanText(popup, ".item-popup__header, .item-popup__header-line");
    if (!title && !body) return null;
    const listed = cleanText(row.querySelector('[data-field="indexed"]'));
    return {
      id,
      title: title || body.split("\n")[0],
      text: body.length > MAX_ROW_TEXT ? `${body.slice(0, MAX_ROW_TEXT)}…` : body,
      price: priceText(row),
      listed,
    };
  }

  /** 交给大肥鱼的一条挂单（问助手、带上这一页用）。 */
  function listingText(row) {
    const l = listingOf(row);
    if (!l) return cleanText(row).slice(0, MAX_ROW_TEXT);
    return [l.title, l.text, l.price && `价格：${l.price}`, l.listed && `上架：${l.listed}`].filter(Boolean).join("\n");
  }

  function pageText() {
    return pageRows()
      .slice(0, MAX_PAGE_ROWS)
      .map((r, i) => `${i + 1}. ${listingText(r)}`)
      .join("\n\n");
  }

  // ---------------------------------------------------------------- 浮动窗口（float.js）

  const WATCH_CSS = `
    .wb { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: #cbd5e1; }
    .wb-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .wb-row > .wb-grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wb input, .wb textarea { width: 100%; background: #0b1220; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px;
      padding: 3px 6px; font: inherit; resize: none; box-sizing: border-box; }
    .wb button { border: 1px solid #4b5563; background: #374151; color: #fff; border-radius: 4px; padding: 1px 9px; cursor: pointer; font: inherit; }
    .wb button.wb-main { border-color: #2563eb; background: #1d4ed8; }
    .wb button.wb-main:hover { background: #2563eb; }
    .wb-on { color: #7fdc7f; font-weight: 700; }
    .wb-tip { color: #9ca3af; font-size: 11px; }
  `;

  const pageOption = document.createElement("label");
  pageOption.innerHTML = `<input type="checkbox"> 带上这一页的结果`;
  const pageCheckbox = pageOption.querySelector("input");

  const float = globalThis.RadarFloat.create({
    storeKey: "floatBox",
    css: WATCH_CSS,
    beforeSend(q) {
      if (!pageCheckbox.checked) return null;
      const text = pageText();
      if (!text) return null;
      return { kind: "page", title: inLeague("交易站这一页"), text: withLeague(text), question: q };
    },
    onChange(snap) {
      watchStats = new Map((snap.watches || []).map((w) => [w.ruleId, w]));
      renderBar();
    },
  });
  const chat = float.chat;

  const pageBtn = document.createElement("button");
  pageBtn.type = "button";
  pageBtn.textContent = "这页哪件最值？";
  pageBtn.addEventListener("click", () => {
    const text = pageText();
    if (!text) {
      chat.showError("这一页还没有搜索结果");
      return;
    }
    const n = Math.min(pageRows().length, MAX_PAGE_ROWS);
    chat.ask(
      {
        kind: "page",
        title: inLeague(`交易站这一页的 ${n} 条`),
        text: withLeague(text),
        question: "这一页里哪几件最值得买？说说理由，有明显标错价或者词缀很差的也指出来。",
      },
      `这一页的 ${n} 条结果`,
    );
  });
  chat.optionSlot.append(pageOption, pageBtn);

  // ---------------------------------------------------------------- 盯货：规则（玩家让大肥鱼盯着的搜索）

  /** 搜索编号 → { ruleId, name, note, league, searchId, url, createdAt } */
  let rules = {};
  /** 查价器那边的统计（来了几件、值得看几件） */
  let watchStats = new Map();
  let formOpen = false;
  let watch = null;

  const saveRules = () => store.set("watchRules", rules);

  function defaultName() {
    const input = document.querySelector(".search-panel .search-bar .search-left input");
    const v = input && input.value && input.value.trim();
    return v || `盯货 ${Object.keys(rules).length + 1}`;
  }

  function button(label, onClick, main) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (main) b.className = "wb-main";
    b.addEventListener("click", onClick);
    return b;
  }

  function span(text, cls) {
    const s = document.createElement("span");
    if (cls) s.className = cls;
    s.textContent = text;
    return s;
  }

  function row(...children) {
    const r = document.createElement("div");
    r.className = "wb-row";
    r.append(...children);
    return r;
  }

  function renderForm(info, rule) {
    const wb = document.createElement("div");
    wb.className = "wb";
    const name = document.createElement("input");
    name.maxLength = 40;
    name.value = rule?.name || defaultName();
    name.placeholder = "给这个搜索起个名字";
    const note = document.createElement("textarea");
    note.rows = 2;
    note.maxLength = 300;
    note.value = rule?.note || "";
    note.placeholder = "跟大肥鱼说要什么（可以不写），比如：2 个神圣石以内，生命越高越好";
    const start = button(
      rule && info.live ? "保存" : "开始盯",
      async () => {
        const r = {
          ruleId: `w-${info.searchId}`,
          name: name.value.trim() || defaultName(),
          note: note.value.trim(),
          league: info.league,
          searchId: info.searchId,
          url: info.liveUrl,
          createdAt: rule?.createdAt || Date.now(),
        };
        rules[info.searchId] = r;
        saveRules();
        formOpen = false;
        if (!info.live) {
          // 切成交易站自己的实时搜索（这一下是你点的）
          location.assign(info.liveUrl);
          return;
        }
        if (watch && watch.rule.searchId === info.searchId) {
          watch.rule = r;
          watch.port?.postMessage({ type: "rule", rule: r });
        } else {
          startWatching(r);
        }
        renderBar();
      },
      true,
    );
    const cancel = button("算了", () => {
      formOpen = false;
      renderBar();
    });
    wb.append(
      row(span("🐟 让大肥鱼盯着这个搜索", "wb-grow")),
      name,
      note,
      row(
        start,
        cancel,
        span(info.live ? "" : "会把这个页面切成交易站的实时搜索；没自动连上的话，点交易站的实时搜索按钮", "wb-tip"),
      ),
    );
    return wb;
  }

  function renderBar() {
    const slot = chat.barSlot;
    const info = parseTradeUrl();
    if (!info) {
      slot.replaceChildren();
      return;
    }
    const rule = rules[info.searchId];
    if (formOpen) {
      if (!slot.querySelector("textarea")) slot.replaceChildren(renderForm(info, rule));
      return;
    }
    const wb = document.createElement("div");
    wb.className = "wb";
    if (info.live && rule && watch) {
      const st = watchStats.get(rule.ruleId);
      const hits = st ? st.hits : watch.hits;
      const picks = st ? st.picks : 0;
      wb.append(
        row(
          span("🐟 正在盯", "wb-on"),
          span(`「${rule.name}」· 来了 ${hits} 件${picks ? ` · 值得看 ${picks} 件` : ""}`, "wb-grow"),
          button("改要求", () => {
            formOpen = true;
            renderBar();
          }),
          button("别盯了", () => {
            delete rules[info.searchId];
            saveRules();
            stopWatching();
            // 回到普通搜索（这一下是你点的）
            location.assign(info.searchUrl);
          }),
        ),
        span(
          rule.note ? `要求：${rule.note}` : "没写要求：大肥鱼按价格和词缀自己判断",
          "wb-tip",
        ),
        span("这个页面要一直开着。Edge 用户把交易站设成「永不睡眠」，不然页面睡着就盯不到了。", "wb-tip"),
      );
    } else if (info.live) {
      wb.append(
        row(
          span("这是实时搜索页面", "wb-grow"),
          button(
            "让大肥鱼盯着",
            () => {
              formOpen = true;
              renderBar();
            },
            true,
          ),
        ),
      );
    } else {
      wb.append(
        row(
          button(
            "🐟 让大肥鱼盯着这个搜索",
            () => {
              formOpen = true;
              renderBar();
            },
            true,
          ),
          span(rule ? "以前盯过，再点一次接着盯" : "新货来了它帮你看", "wb-tip"),
        ),
      );
    }
    slot.replaceChildren(wb);
  }

  // ---------------------------------------------------------------- 盯货：实时搜索页面上读新货

  function loadSeen(searchId) {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(`radarSeen:${searchId}`) || "[]"));
    } catch {
      return new Set();
    }
  }

  function saveSeen() {
    if (!watch) return;
    try {
      const ids = [...watch.seen].slice(-SEEN_KEEP);
      sessionStorage.setItem(`radarSeen:${watch.rule.searchId}`, JSON.stringify(ids));
    } catch {
      // 存不下就算了
    }
  }

  function connectWatch() {
    if (!watch) return;
    let port;
    try {
      port = chrome.runtime.connect({ name: "watch" });
    } catch {
      chat.showError("插件刚更新过，刷新一下这个页面");
      return;
    }
    watch.port = port;
    port.postMessage({ type: "rule", rule: watch.rule });
    port.onMessage.addListener((m) => {
      if (m.type === "highlight") highlight(m.listingId);
      else if (m.type === "sent" && !m.ok) chat.showError(`盯货：${m.error}`);
    });
    port.onDisconnect.addListener(() => {
      if (!watch || watch.port !== port) return;
      watch.port = null;
      // 后台被浏览器关掉了（一会儿不用就会）：重新连上，接着盯
      setTimeout(connectWatch, 1000);
    });
  }

  function startWatching(rule) {
    stopWatching();
    watch = {
      rule,
      port: null,
      startedAt: Date.now(),
      baseline: new Set(pageRows().map((r) => r.dataset.id)),
      seen: loadSeen(rule.searchId),
      queue: [],
      hits: 0,
    };
    connectWatch();
    renderBar();
  }

  function stopWatching() {
    if (!watch) return;
    const port = watch.port;
    watch = null;
    if (port) {
      try {
        port.postMessage({ type: "stop" });
        port.disconnect();
      } catch {
        // 已经断了
      }
    }
  }

  function scanNewRows() {
    if (!watch) return;
    const inGrace = Date.now() - watch.startedAt < GRACE_MS;
    let added = false;
    for (const r of pageRows()) {
      const id = r.dataset.id;
      if (!id || watch.baseline.has(id) || watch.seen.has(id)) continue;
      if (inGrace) {
        watch.baseline.add(id);
        continue;
      }
      const l = listingOf(r);
      if (!l) continue; // 还没画好，下次再读
      watch.seen.add(id);
      watch.queue.push(l);
      watch.hits++;
      added = true;
    }
    if (added) {
      saveSeen();
      renderBar();
    }
  }

  // 没来新货时也每隔一会儿说一声「还开着」，不然查价器会以为页面关了
  setInterval(() => {
    try {
      watch?.port?.postMessage({ type: "ping" });
    } catch {
      // 断了：会自己重连
    }
  }, 25_000);

  setInterval(() => {
    if (!watch) return;
    scanNewRows();
    if (watch.queue.length && watch.port) {
      try {
        watch.port.postMessage({ type: "hits", listings: watch.queue.splice(0, 30) });
      } catch {
        // 断了：下次重连后再交
      }
    }
  }, FLUSH_MS);

  function highlight(listingId) {
    const r = [...document.querySelectorAll(".row[data-id]")].find((x) => x.dataset.id === listingId);
    if (!r) {
      chat.showError("这条挂单已经不在页面上了（可能被新货顶下去，或者卖掉了）");
      return;
    }
    float.expand();
    r.scrollIntoView({ block: "center", behavior: "smooth" });
    r.classList.add("radar-flash");
    setTimeout(() => r.classList.remove("radar-flash"), 4000);
  }

  // ---------------------------------------------------------------- 每条结果的「问助手」

  function addButtons() {
    for (const r of pageRows()) {
      if (r.querySelector(".radar-ask-btn")) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "radar-ask-btn";
      btn.textContent = "问助手";
      btn.title = "把这条挂单交给大肥鱼（只发物品、词缀和价格，不发卖家）";
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const title = rowTitle(r) || "交易站上的挂单";
        float.expand();
        chat.ask(
          {
            kind: "listing",
            title,
            text: withLeague(listingText(r)),
            question: "这条挂单值不值？跟雷达的行情比一比，词缀算好还是差？",
          },
          title,
        );
      });
      const right = r.querySelector(".right");
      if (right) right.prepend(btn);
      else r.appendChild(btn);
    }
  }

  // ---------------------------------------------------------------- 页面变化

  let pending = false;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      addButtons();
      scanNewRows();
    });
  });

  // 交易站是单页网站：换搜索、切实时搜索时地址变了，页面不刷新
  let lastHref = "";
  function onRoute() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    const info = parseTradeUrl();
    formOpen = false;
    const rule = info && rules[info.searchId];
    if (info && info.live && rule) {
      if (!watch || watch.rule.searchId !== info.searchId) startWatching(rule);
    } else {
      stopWatching();
    }
    renderBar();
  }

  async function start() {
    rules = (await store.get("watchRules", {})) || {};
    await float.start();
    addButtons();
    observer.observe(document.body, { childList: true, subtree: true });
    onRoute();
    setInterval(onRoute, 1000);
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.watchRules) {
          rules = changes.watchRules.newValue || {};
          renderBar();
        }
      });
    } catch {
      // 插件刚更新过
    }
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
