// 流放2雷达助手：聊天窗口。交易站、雷达网站页面上的浮动窗口和浏览器侧边栏用的是同一份。
// 对话只有一段，在查价器里（游戏里的助手窗口）。这里显示的是同一段对话，在这儿打的字也发到那段对话里，
// 两边都能看到回答。这个文件只管显示和输入，跟查价器说话的是后台（background.js）。
(() => {
  if (globalThis.RadarChat) return;

  // 回答里能点的链接只有这几个网站（和查价器里一样），别的只显示文字
  const LINK_HOSTS = ["pathofexile.com", "pathofexile.tw", "poe.ninja", "poe2db.tw", "poe2wiki.net"];
  const CURRENCY_RE = /(\d[\d,]*(?:\.\d+)?)\s?个?\s?(神圣石|崇高石)/g;
  const UNIT = {
    div: { name: "神圣石", icon: "img/divine.png" },
    ex: { name: "崇高石", icon: "img/exa.png" },
  };
  const MINUS = "−";

  // ------------------------------------------------------------ 小工具

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function iconUrl(path) {
    try {
      return chrome.runtime.getURL(path);
    } catch {
      return path;
    }
  }

  function isAllowedLink(url, radarSite) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    if (u.protocol !== "https:") return false;
    const host = u.hostname;
    if (radarSite) {
      try {
        if (host === new URL(radarSite).hostname) return true;
      } catch {
        // 雷达网站地址不对，不管它
      }
    }
    return LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  }

  function fmtAmount(x) {
    const a = Math.abs(x);
    if (a >= 100) return Math.round(x).toLocaleString("en-US");
    if (a >= 10) return x.toFixed(1).replace(/\.0$/, "");
    return x.toFixed(2).replace(/\.?0+$/, "");
  }

  function fmtPct(x) {
    if (x == null || !Number.isFinite(x)) return "—";
    const p = x * 100;
    const a = Math.abs(p);
    const s = a >= 1000 ? Math.round(a).toLocaleString("en-US") : a.toFixed(a >= 100 ? 0 : 1);
    return `${p >= 0.05 ? "+" : p <= -0.05 ? MINUS : ""}${s}%`;
  }

  function tone(x) {
    if (x == null || !Number.isFinite(x)) return "flat";
    return x >= 0.0005 ? "up" : x <= -0.0005 ? "down" : "flat";
  }

  function itemUrl(site, key) {
    return `${site}/item/${key.split("/").map(encodeURIComponent).join("/")}`;
  }

  // ------------------------------------------------------------ Markdown（只认几种写法，先转义，不会出现网页上的 HTML）

  function inline(raw, ctx) {
    const links = [];
    let s = raw.replace(
      /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,2000})\)|(https?:\/\/[!-~]+)/g,
      (m, text, url, bare) => {
        let href = url || bare;
        let label = text || bare;
        let tail = "";
        if (bare) {
          const cut = bare.replace(/[).,;:!?'"\]]+$/, "");
          tail = bare.slice(cut.length);
          href = cut;
          label = cut;
        }
        links.push({ href, label, ok: isAllowedLink(href, ctx.radarSite) });
        return `\u0000${links.length - 1}\u0000${tail}`;
      },
    );
    s = esc(s);
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/`([^`\n]+?)`/g, "<code>$1</code>");
    s = s.replace(CURRENCY_RE, (m, num, name) => {
      const u = name === "神圣石" ? UNIT.div : UNIT.ex;
      return `${num}<img class="rc-cur" src="${esc(iconUrl(u.icon))}" alt="${name}" title="${name}">`;
    });
    s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => {
      const l = links[Number(i)];
      return l.ok ? `<a href="#" data-href="${esc(l.href)}" title="${esc(l.href)}">${esc(l.label)}</a>` : esc(l.label);
    });
    return s;
  }

  function renderMarkdown(text, ctx) {
    const out = [];
    let list = null;
    const close = () => {
      if (list) out.push(`</${list}>`);
      list = null;
    };
    for (const line of String(text).split("\n")) {
      const t = line.trim();
      let m;
      if ((m = /^[-*•]\s+(.*)$/.exec(t))) {
        if (list !== "ul") {
          close();
          out.push("<ul>");
          list = "ul";
        }
        out.push(`<li>${inline(m[1], ctx)}</li>`);
        continue;
      }
      if ((m = /^\d+[.)、]\s+(.*)$/.exec(t))) {
        if (list !== "ol") {
          close();
          out.push("<ol>");
          list = "ol";
        }
        out.push(`<li>${inline(m[1], ctx)}</li>`);
        continue;
      }
      close();
      if (!t) continue;
      if (t.startsWith(">")) {
        out.push(`<p class="rc-quote">${inline(t.replace(/^(>\s?)+/, ""), ctx)}</p>`);
      } else if (/^#{1,6}\s/.test(t)) {
        out.push(`<p><strong>${inline(t.replace(/^#+\s*/, ""), ctx)}</strong></p>`);
      } else {
        out.push(`<p>${inline(t, ctx)}</p>`);
      }
    }
    close();
    return out.join("");
  }

  // ------------------------------------------------------------ 数据卡片（和游戏里的助手窗口一样的几种）

  function moneyEl(m) {
    const span = el("span", "rc-money");
    if (!m) return span;
    const u = UNIT[m.unit] || UNIT.ex;
    span.append(fmtAmount(m.amount));
    const img = el("img", "rc-cur");
    img.src = iconUrl(u.icon);
    img.alt = u.name;
    img.title = u.name;
    span.append(img);
    return span;
  }

  function pctEl(x, title) {
    const s = el("span", `rc-${tone(x)}`, fmtPct(x));
    if (title) s.title = title;
    return s;
  }

  function button(label, onClick, ghost) {
    const b = el("button", ghost ? "rc-btn rc-ghost" : "rc-btn", label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function timeEl(t) {
    if (!t) return el("span");
    return el("span", t.stale ? "rc-time rc-stale" : "rc-time", t.stale ? `${t.text}（旧数据）` : t.text);
  }

  function rowLine(r, ctx, pctLabel) {
    const line = el("div", "rc-line");
    const name = el("span", "rc-name", r.name);
    name.title = r.name;
    if (r.key && ctx.radarSite) {
      name.classList.add("rc-click");
      name.title = "在雷达网站上打开";
      name.addEventListener("click", () => ctx.open(itemUrl(ctx.radarSite, r.key)));
    }
    line.append(name);
    if (r.price) line.append(moneyEl(r.price));
    line.append(pctEl(r.pct, pctLabel));
    if (r.badge) line.append(el("span", `rc-pill rc-${r.tone || "none"}`, r.badge));
    return line;
  }

  function sparkSvg(series) {
    if (!series || series.length < 2) return null;
    const lo = Math.min(...series);
    const hi = Math.max(...series);
    const span = hi - lo || 1;
    const pts = series.map((v, i) => [2 + (i / (series.length - 1)) * 116, 25 - ((v - lo) / span) * 22]);
    const color = series[series.length - 1] >= series[0] ? "#e66767" : "#0ca30c";
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 120 28");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "rc-spark");
    const pl = document.createElementNS(NS, "polyline");
    pl.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
    pl.setAttribute("fill", "none");
    pl.setAttribute("stroke", color);
    pl.setAttribute("stroke-width", "2");
    pl.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(pl);
    return svg;
  }

  function renderCard(c, ctx) {
    const box = el("div", "rc-card");
    const head = el("div", "rc-head");
    box.append(head);
    if (c.kind === "trade") {
      head.append(el("span", "rc-title", `🔍 ${c.title}`));
      const ul = el("ul", "rc-cond");
      for (const l of c.lines || []) ul.append(el("li", "", l));
      const actions = el("div", "rc-actions");
      actions.append(button("打开市集 ↗", () => ctx.open(c.url)), el("span", "rc-muted", "打开交易站，由网页自己搜一次"));
      box.append(ul, actions);
    } else if (c.kind === "item") {
      const title = el("span", "rc-title", c.name);
      title.title = c.en;
      title.append(el("span", "rc-en", ` ${c.en}`));
      head.append(title);
      if (c.rating) head.append(el("span", "rc-pill rc-scarce", c.rating));
      const row = el("div", "rc-row");
      if (c.price) row.append(moneyEl(c.price));
      if (c.listings != null) row.append(el("span", "rc-muted", `在售 ${c.listings}`));
      const spark = sparkSvg(c.spark);
      if (spark) row.append(spark);
      const ch = el("div", "rc-row rc-muted");
      for (const [label, v] of [["24 小时", c.c24], ["3 天", c.c3d], ["7 天", c.c7d]]) {
        const s = el("span", "", `${label} `);
        s.append(pctEl(v));
        ch.append(s);
      }
      if (c.trend) ch.append(el("span", "", `走势：${c.trend}`));
      const actions = el("div", "rc-actions");
      if (c.tradeUrl) actions.append(button("在市集搜 ↗", () => ctx.open(c.tradeUrl)));
      if (ctx.radarSite && c.key) actions.append(button("雷达页 ↗", () => ctx.open(itemUrl(ctx.radarSite, c.key)), true));
      actions.append(timeEl(c.time));
      box.append(row, ch, actions);
    } else if (c.kind === "list") {
      head.append(el("span", "rc-title", c.title));
      head.append(el("span", "rc-muted", c.total > c.rows.length ? `前 ${c.rows.length} 件 / 共 ${c.total} 件` : `共 ${c.total} 件`));
      if (!c.rows.length) box.append(el("div", "rc-muted", "没有符合条件的"));
      for (const r of c.rows) box.append(rowLine(r, ctx, c.pctLabel));
      const foot = el("div", "rc-foot");
      foot.append(el("span", "", `涨跌是 ${c.pctLabel}，已扣掉汇率`), timeEl(c.time));
      box.append(foot);
    } else if (c.kind === "market") {
      head.append(el("span", "rc-title", "大盘 · 24 小时"), timeEl(c.time));
      const row = el("div", "rc-row");
      if (c.exPerDiv) {
        const rate = el("span", "");
        rate.append(moneyEl({ amount: 1, unit: "div" }), " = ", moneyEl({ amount: c.exPerDiv, unit: "ex" }), " ", pctEl(c.rate24));
        row.append(rate);
      }
      if (c.breadth) row.append(el("span", "rc-muted", `涨 ${c.breadth.up} · 跌 ${c.breadth.down} · 平 ${c.breadth.flat}`));
      box.append(row);
      const cols = el("div", "rc-cols");
      for (const [label, rows] of [["涨得最多", c.rising], ["跌得最多", c.falling]]) {
        const col = el("div", "");
        col.append(el("div", "rc-sub", label));
        for (const r of rows || []) {
          const line = el("div", "rc-line");
          line.append(el("span", "rc-name", r.name), pctEl(r.pct));
          col.append(line);
        }
        cols.append(col);
      }
      box.append(cols);
      if (c.buy && c.buy.length) box.append(el("div", "rc-foot", `值得买：${c.buy.map((r) => r.name).join("、")}`));
    } else if (c.kind === "watch") {
      head.append(el("span", "rc-title", `🐟 ${c.title}`), el("span", "rc-price", c.price));
      if (c.why) box.append(el("div", "rc-row", c.why));
      const actions = el("div", "rc-actions");
      actions.append(
        button("去看看", () => ctx.focus(c.ruleId, c.listingId)),
        el("span", "rc-muted", `盯的是「${c.rule}」${c.listed ? ` · ${c.listed}` : ""}`),
      );
      box.append(actions);
    } else {
      return null;
    }
    return box;
  }

  // ------------------------------------------------------------ 一条消息

  function renderTurn(t, ctx) {
    const box = el("div", t.role === "user" ? "rc-msg rc-user" : `rc-msg rc-bot${t.watch ? " rc-watchnote" : ""}`);
    if (t.role === "user") {
      const meta = [];
      if (t.via === "浏览器") meta.push("在浏览器里说的");
      else if (t.via === "语音") meta.push("在游戏里用语音说的");
      else meta.push("在游戏里说的");
      if (t.images) meta.push(`带了 ${t.images} 张截图`);
      box.append(el("div", "rc-meta", meta.join(" · ")));
      if (t.handoff) box.append(el("div", "rc-handoff", `📦 ${t.handoff}（${t.handoffFrom || "查价器"}发来的）`));
      if (t.text) box.append(el("div", "rc-text", t.text));
      return box;
    }
    if (t.tools && t.tools.length) {
      const chips = el("div", "rc-chips");
      for (const c of t.tools) {
        const chip = el("span", `rc-chip rc-chip-${c.state}`, `${c.state === "running" ? "⏳" : c.state === "done" ? "✓" : "⚠"} ${c.label}`);
        if (c.error) chip.title = c.error;
        chips.append(chip);
      }
      box.append(chips);
    }
    if (t.text || t.streaming) {
      const md = el("div", "rc-md");
      md.innerHTML = renderMarkdown(t.streaming ? `${t.text}▍` : t.text, ctx);
      box.append(md);
    }
    for (const c of t.cards || []) {
      const card = renderCard(c, ctx);
      if (card) box.append(card);
    }
    if (t.stopped) box.append(el("div", "rc-muted", "（停下了）"));
    return box;
  }

  // ------------------------------------------------------------ 整个窗口

  /**
   * 在 root 里放一个聊天窗口。
   * opts.mode：float（网页上的浮动窗口，见 float.js）或 panel（侧边栏）
   * opts.open(url)：打开链接；opts.onChange(snapshot)：对话有变化时；opts.onStatus(status)：连着没有变了时；
   * opts.placeholder：输入框提示；opts.beforeSend(question)：发之前要不要换成带网页内容的提问
   * 返回 { el, headSlot, barSlot, optionSlot, ask(payload, label), focusInput(), scrollToEnd() }
   */
  function mount(root, opts = {}) {
    const wrap = el("div", `rc rc-${opts.mode || "panel"}`);
    wrap.innerHTML = `
      <div class="rc-top">
        <img class="rc-mascot" alt="大肥鱼" title="点我一下" draggable="false">
        <span class="rc-name-title">大肥鱼</span>
        <span class="rc-watchchip" hidden></span>
        <span class="rc-status">正在连查价器…</span>
        <span class="rc-spacer"></span>
        <span class="rc-headslot"></span>
      </div>
      <div class="rc-offline" hidden><div class="rc-offline-title"></div><div class="rc-offline-hint"></div></div>
      <div class="rc-msgs"><div class="rc-empty"></div></div>
      <div class="rc-error" hidden></div>
      <div class="rc-barslot"></div>
      <div class="rc-compose">
        <div class="rc-inputrow">
          <textarea rows="2"></textarea>
          <button type="button" class="rc-send">发送</button>
        </div>
        <div class="rc-optionslot"></div>
      </div>`;
    root.append(wrap);
    const $ = (sel) => wrap.querySelector(sel);
    const msgs = $(".rc-msgs");
    const empty = $(".rc-empty");
    const statusEl = $(".rc-status");
    const offline = $(".rc-offline");
    const offlineTitle = $(".rc-offline-title");
    const offlineHint = $(".rc-offline-hint");
    const errorEl = $(".rc-error");
    const watchChip = $(".rc-watchchip");
    const input = $("textarea");
    const sendBtn = $(".rc-send");
    const face = mascot($(".rc-mascot"));
    input.placeholder = opts.placeholder || "跟大肥鱼说话…（Enter 发送，Shift+Enter 换行）";
    empty.innerHTML = `<p>这里和游戏里的助手窗口是<strong>同一段对话</strong>：在哪边说都行，回答两边都看得到。</p>
      <p class="rc-muted">市场、装备、挂单，都可以问。在交易站上还能点「让大肥鱼盯着」，新货来了它帮你看；在雷达网站上，物品详情里有「🐟 问大肥鱼」。</p>`;

    let snap = null;
    let localError = "";
    const cache = new Map(); // 消息编号 → { json, node }

    const ctx = {
      radarSite: "",
      open(url) {
        if (!isAllowedLink(url, ctx.radarSite)) return;
        if (opts.open) opts.open(url);
        else window.open(url, "_blank", "noopener");
      },
      focus(ruleId, listingId) {
        send({ type: "focus", ruleId, listingId }).then((r) => {
          if (!r.ok) showError(r.error || "那个实时搜索页面已经关了");
        });
      },
    };

    function send(msg) {
      return new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage(msg, (res) => {
            if (chrome.runtime.lastError) resolve({ ok: false, error: "插件刚更新过，刷新一下这个页面" });
            else resolve(res || { ok: false, error: "插件后台没有回应" });
          });
        } catch {
          resolve({ ok: false, error: "插件刚更新过，刷新一下这个页面" });
        }
      });
    }

    function showError(text) {
      localError = text || "";
      renderError();
    }

    function renderError() {
      const text = localError || (snap && snap.error) || "";
      errorEl.hidden = !text;
      errorEl.textContent = text;
    }

    /** 连着没有：顶上一行小字；连不上时消息上面再出一条醒目的，写清楚怎么办。 */
    function setStatus(s) {
      if (s.ok === false) face.setMood("sleepy");
      statusEl.textContent = s.text;
      statusEl.title = s.hint || s.text;
      statusEl.classList.toggle("rc-ok", s.ok === true);
      statusEl.classList.toggle("rc-bad", s.ok === false);
      offline.hidden = s.ok !== false;
      offlineTitle.textContent = s.ok === false ? `没连上：${s.text}` : "";
      offlineHint.textContent = s.ok === false ? s.hint || "" : "";
      if (opts.onStatus) opts.onStatus(s);
    }

    function nearBottom() {
      return msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 60;
    }

    function render() {
      if (!snap) return;
      ctx.radarSite = snap.radarSite || "";
      const stick = nearBottom();
      const seen = new Set();
      const nodes = [];
      for (const t of snap.turns || []) {
        const json = JSON.stringify(t);
        let c = cache.get(t.id);
        if (!c || c.json !== json) {
          c = { json, node: renderTurn(t, ctx) };
          cache.set(t.id, c);
        }
        seen.add(t.id);
        nodes.push(c.node);
      }
      for (const id of [...cache.keys()]) if (!seen.has(id)) cache.delete(id);
      empty.hidden = nodes.length > 0;
      msgs.replaceChildren(empty, ...nodes);
      if (stick) msgs.scrollTop = msgs.scrollHeight;

      const alive = (snap.watches || []).filter((w) => w.alive);
      watchChip.hidden = !alive.length;
      watchChip.textContent = `盯着 ${alive.length} 条`;
      watchChip.title = alive.map((w) => `${w.name || "盯的搜索"}：来了 ${w.hits} 件，值得看 ${w.picks} 件`).join("\n");

      face.setMood(snap.mood || "calm");
      sendBtn.textContent = snap.busy ? "停止" : "发送";
      sendBtn.classList.toggle("rc-stop", !!snap.busy);
      renderError();
      if (opts.onChange) opts.onChange(snap);
    }

    /** 发一句话（或者带上页面上的挂单）。 */
    async function ask(payload, label) {
      showError("");
      if (snap && snap.busy) {
        showError("大肥鱼正在回答上一句，等它说完再问");
        return false;
      }
      const r = await send({ type: "ask", ask: payload });
      if (!r.ok) {
        showError(r.error);
        return false;
      }
      if (label) setStatus({ ok: true, text: `已发给大肥鱼：${label}` });
      return true;
    }

    function submit() {
      if (snap && snap.busy) {
        send({ type: "stop" });
        return;
      }
      const q = input.value.trim();
      if (!q) return;
      const extra = opts.beforeSend ? opts.beforeSend(q) : null;
      input.value = "";
      ask(extra || { kind: "text", title: "", text: "", question: q }).then((ok) => {
        if (!ok && !input.value) input.value = q;
      });
    }

    sendBtn.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        submit();
      }
    });
    msgs.addEventListener("click", (e) => {
      const a = e.target.closest && e.target.closest("a[data-href]");
      if (!a) return;
      e.preventDefault();
      ctx.open(a.getAttribute("data-href"));
    });

    // 跟后台连着：后台有新的对话就推过来；后台被浏览器关掉（一会儿不用就会）就重新连
    let port = null;
    function connect() {
      try {
        port = chrome.runtime.connect({ name: "chat" });
      } catch {
        setStatus({ ok: false, text: "插件刚更新过，刷新一下这个页面" });
        return;
      }
      port.onMessage.addListener((m) => {
        if (m.type === "state") {
          snap = m.state;
          render();
        } else if (m.type === "status") {
          setStatus(m);
        }
      });
      port.onDisconnect.addListener(() => {
        port = null;
        setTimeout(connect, 1000);
      });
    }
    connect();
    setInterval(() => {
      try {
        if (port) port.postMessage({ type: "ping" });
      } catch {
        // 下次再连
      }
    }, 20_000);

    return {
      el: wrap,
      headSlot: $(".rc-headslot"),
      barSlot: $(".rc-barslot"),
      optionSlot: $(".rc-optionslot"),
      input,
      ask,
      showError,
      focusInput: () => input.focus(),
      /** 滚到最新的消息（窗口收起时滚不动，展开以后要再滚一次） */
      scrollToEnd: () => {
        msgs.scrollTop = msgs.scrollHeight;
      },
    };
  }

  // ------------------------------------------------------------ 大肥鱼
  // 图和游戏里的一样（img/mascot/），心情跟着游戏里的助手（快照里的 mood）。
  // 眨眼、说话动嘴在这边自己做；点它会像皮球一样弹一下，点太快会晕。

  const FACES = ["calm", "blink", "happy", "talk", "smug", "alert", "think", "sleepy", "sad", "dizzy", "squish", "sparkle"];
  const MOODS = new Set(FACES.filter((f) => f !== "blink" && f !== "squish"));
  // 窗口顶上地方小，比游戏里跳得低一点
  const BOING = [
    { transform: "translateY(0) scale(1, 1)" },
    { transform: "translateY(0) scale(1.18, 0.8)", offset: 0.14 },
    { transform: "translateY(-16%) scale(0.9, 1.12)", offset: 0.4 },
    { transform: "translateY(0) scale(1.12, 0.88)", offset: 0.62 },
    { transform: "translateY(-4%) scale(0.97, 1.04)", offset: 0.8 },
    { transform: "translateY(0) scale(1, 1)" },
  ];
  const HOP = [
    { transform: "translateY(0) scale(1, 1)" },
    { transform: "translateY(0) scale(1.08, 0.92)", offset: 0.18 },
    { transform: "translateY(-12%) scale(0.96, 1.05)", offset: 0.5 },
    { transform: "translateY(0) scale(1.05, 0.95)", offset: 0.78 },
    { transform: "translateY(0) scale(1, 1)" },
  ];

  function faceUrl(face) {
    return iconUrl(`img/mascot/${MOODS.has(face) || face === "blink" || face === "squish" ? face : "calm"}.webp`);
  }

  /** 让 img 显示大肥鱼。返回 { setMood }。 */
  function mascot(img) {
    let mood = "calm";
    let blink = false;
    let squish = false;
    let mouth = false;
    let dizzyUntil = 0;
    let happyUntil = 0;
    let pokes = [];
    let talkTimer = null;
    for (const f of FACES) new Image().src = faceUrl(f);

    function face() {
      const t = Date.now();
      if (squish) return "squish";
      if (t < dizzyUntil) return "dizzy";
      if (t < happyUntil) return "happy";
      if (mood === "talk") return mouth ? "talk" : "calm";
      if (mood === "calm" && blink) return "blink";
      return mood;
    }
    function draw() {
      const src = faceUrl(face());
      if (img.getAttribute("src") !== src) img.src = src;
    }
    function jump(kind) {
      if (typeof img.animate !== "function") return;
      const big = kind === "boing";
      img.animate(big ? BOING : HOP, { duration: big ? 650 : 480, easing: "cubic-bezier(0.3, 0.7, 0.4, 1)" });
    }
    (function blinkLater() {
      setTimeout(() => {
        if (face() === "calm" && !document.hidden) {
          blink = true;
          draw();
          setTimeout(() => {
            blink = false;
            draw();
          }, 150);
        }
        blinkLater();
      }, 3000 + Math.random() * 3500);
    })();

    img.addEventListener("click", () => {
      const t = Date.now();
      pokes = pokes.filter((p) => t - p < 3000);
      pokes.push(t);
      jump("boing");
      squish = true;
      draw();
      setTimeout(() => {
        squish = false;
        draw();
      }, 380);
      if (pokes.length >= 5) {
        pokes = [];
        dizzyUntil = t + 2500;
        happyUntil = 0;
        setTimeout(draw, 2510);
      } else if (t >= dizzyUntil) {
        happyUntil = t + 1500;
        setTimeout(draw, 1510);
      }
    });
    img.addEventListener("error", () => {
      // 万一图读不出来（比如网页不让插件放图），换成一条小鱼
      img.replaceWith(el("span", "rc-mascot-alt", "🐟"));
    });

    function setMood(m) {
      const next = MOODS.has(m) ? m : "calm";
      if (next === mood) return;
      mood = next;
      if (next === "talk" && !talkTimer) {
        talkTimer = setInterval(() => {
          mouth = !mouth;
          draw();
        }, 220);
      } else if (next !== "talk" && talkTimer) {
        clearInterval(talkTimer);
        talkTimer = null;
        mouth = false;
      }
      if (next === "happy" || next === "smug" || next === "sparkle") jump("hop");
      draw();
    }

    draw();
    return { setMood };
  }

  // ------------------------------------------------------------ 样式（浮动窗口放在 Shadow DOM 里，不受交易站和别的插件的样式影响）

  const CSS = `
  .rc { box-sizing: border-box; display: flex; flex-direction: column; height: 100%; min-height: 0;
    background: #111827; color: #e5e7eb; font: 13px/1.55 system-ui, "Microsoft YaHei", "PingFang SC", sans-serif; }
  .rc *, .rc *::before, .rc *::after { box-sizing: border-box; }
  .rc [hidden] { display: none !important; }
  .rc-top { display: flex; align-items: center; gap: 6px; padding: 11px 10px 4px; background: #1f2937; border-bottom: 1px solid #374151; white-space: nowrap; }
  .rc-mascot { width: 36px; height: 36px; flex: none; transform-origin: 50% 100%; cursor: pointer; user-select: none; -webkit-user-drag: none; }
  .rc-mascot-alt { font-size: 20px; }
  .rc-name-title { font-weight: 700; color: #fff; }
  .rc-status { color: #9ca3af; font-size: 12px; overflow: hidden; text-overflow: ellipsis; min-width: 0; cursor: default; }
  .rc-status.rc-ok { color: #7fdc7f; } .rc-status.rc-bad { color: #f0c36a; }
  .rc-watchchip { color: #93c5fd; font-size: 12px; cursor: default; }
  .rc-spacer { flex: 1; }
  .rc-headslot { display: flex; gap: 4px; }
  .rc-headslot button { background: none; border: 0; color: #9ca3af; cursor: pointer; font-size: 14px; padding: 0 4px; }
  .rc-headslot button:hover { color: #fff; }
  .rc-offline { background: #3b2f12; color: #fde68a; border-bottom: 1px solid #6b4e16; padding: 6px 10px; font-size: 12px; line-height: 1.5; }
  .rc-offline-title { font-weight: 700; }
  .rc-msgs { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }
  .rc-empty p { margin: 0 0 6px; }
  .rc-msg { max-width: 100%; }
  .rc-user { align-self: flex-end; max-width: 88%; background: #1e3a5f; border-radius: 8px; padding: 4px 8px; }
  .rc-meta { font-size: 11px; color: #9ca3af; }
  .rc-text { white-space: pre-wrap; word-break: break-word; }
  .rc-handoff { font-size: 12px; color: #fcd34d; }
  .rc-bot { align-self: stretch; }
  .rc-watchnote { border-left: 3px solid #60a5fa; padding-left: 8px; }
  .rc-md p { margin: 0 0 4px; } .rc-md ul, .rc-md ol { margin: 0 0 4px; padding-left: 18px; }
  .rc-md a { color: #93c5fd; } .rc-md code { background: #374151; padding: 0 3px; border-radius: 3px; }
  .rc-md strong { color: #fff; }
  .rc-quote { color: #fcd34d; font-style: italic; }
  .rc-cur { height: 1.15em; width: auto; vertical-align: -0.2em; margin: 0 1px; }
  .rc-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
  .rc-chip { font-size: 11px; border-radius: 9px; padding: 0 7px; background: #374151; color: #d1d5db; }
  .rc-chip-error { background: #5b2121; color: #fecaca; }
  .rc-card { border: 1px solid #374151; border-radius: 6px; background: #1f2937; padding: 6px 8px; margin: 4px 0; display: flex; flex-direction: column; gap: 3px; font-size: 12.5px; }
  .rc-head { display: flex; align-items: center; gap: 6px; }
  .rc-title { font-weight: 700; color: #f3f4f6; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rc-en { font-weight: 400; color: #6b7280; }
  .rc-price { color: #fcd34d; white-space: nowrap; }
  .rc-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
  .rc-line { display: flex; align-items: center; gap: 6px; }
  .rc-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rc-click { cursor: pointer; text-decoration: underline dotted; }
  .rc-money { white-space: nowrap; }
  .rc-up { color: #e66767; } .rc-down { color: #0ca30c; } .rc-flat { color: #9ca3af; }
  .rc-pill { font-size: 11px; border-radius: 8px; padding: 0 6px; background: #374151; white-space: nowrap; }
  .rc-scarce { background: #6b4e16; color: #fde68a; } .rc-rise { background: #6b1f1f; color: #fecaca; }
  .rc-hot { background: #1e3a8a; color: #bfdbfe; } .rc-glut { background: #14532d; color: #bbf7d0; }
  .rc-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .rc-sub { color: #9ca3af; font-size: 11px; }
  .rc-foot { display: flex; gap: 6px; color: #9ca3af; font-size: 11px; }
  .rc-foot > :first-child { flex: 1; }
  .rc-time { color: #6b7280; font-size: 11px; white-space: nowrap; } .rc-stale { color: #d9a03a; }
  .rc-muted { color: #9ca3af; }
  .rc-cond { margin: 0; padding-left: 18px; color: #d1d5db; }
  .rc-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .rc-actions .rc-muted { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
  .rc-btn { border: 1px solid #2563eb; background: #1d4ed8; color: #fff; border-radius: 4px; padding: 1px 9px; cursor: pointer; font: inherit; font-size: 12px; white-space: nowrap; }
  .rc-btn:hover { background: #2563eb; }
  .rc-ghost { background: transparent; border-color: #4b5563; color: #d1d5db; }
  .rc-spark { width: 90px; height: 22px; margin-left: auto; }
  .rc-error { color: #fca5a5; background: #3b1d1d; padding: 4px 10px; font-size: 12px; }
  .rc-barslot:empty { display: none; }
  .rc-barslot { padding: 6px 10px; border-top: 1px solid #374151; background: #172033; }
  .rc-compose { border-top: 1px solid #374151; padding: 6px 10px 8px; display: flex; flex-direction: column; gap: 4px; }
  .rc-inputrow { display: flex; gap: 6px; align-items: stretch; }
  .rc-inputrow textarea { flex: 1; resize: none; background: #0b1220; color: #f3f4f6; border: 1px solid #4b5563; border-radius: 4px; padding: 4px 6px; font: inherit; }
  .rc-send { border: 0; border-radius: 4px; padding: 0 12px; background: #2563eb; color: #fff; cursor: pointer; font: inherit; }
  .rc-send.rc-stop { background: #b91c1c; }
  .rc-optionslot:empty { display: none; }
  .rc-optionslot { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #cbd5e1; flex-wrap: wrap; }
  .rc-optionslot button { border: 1px solid #4b5563; background: #374151; color: #fff; border-radius: 4px; padding: 1px 8px; cursor: pointer; font: inherit; font-size: 12px; }
  `;

  globalThis.RadarChat = { mount, CSS, renderMarkdown, isAllowedLink, esc, el, faceUrl };
})();
