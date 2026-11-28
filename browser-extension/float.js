// 流放2雷达助手：网页右下角的浮动聊天窗口（交易站和雷达网站共用）。
// 窗口放在 Shadow DOM 里，不受网页和别的插件的样式影响。按住顶上那一行拖动，拖右下角调大小，「—」收起成一个小条，
// 收起时回答来了小条上有红点。位置、大小、收没收起记在插件里（每个网站各记各的）。
// 聊天窗口本身在 chat.js；这里只管「浮在网页上」这件事。
(() => {
  if (globalThis.RadarFloat) return;

  const store = {
    async get(key, fallback) {
      try {
        const v = await chrome.storage.local.get(key);
        return v[key] ?? fallback;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        chrome.storage.local.set({ [key]: value }).catch(() => {});
      } catch {
        // 插件刚更新过
      }
    },
  };

  const FLOAT_CSS = `
    :host { all: initial; }
    .rf { position: fixed; z-index: 2147483000; display: flex; flex-direction: column; overflow: hidden;
      border: 1px solid #374151; border-radius: 8px; box-shadow: 0 6px 24px rgba(0,0,0,.55); background: #111827; }
    .rf-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .rf .rc-top { cursor: move; user-select: none; }
    .rf-resize { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize;
      background: linear-gradient(135deg, transparent 55%, #6b7280 55%, #6b7280 65%, transparent 65%, transparent 75%, #6b7280 75%, #6b7280 85%, transparent 85%); }
    .rf-pill { position: fixed; z-index: 2147483000; display: flex; align-items: center; gap: 6px; cursor: pointer;
      background: #1f2937; color: #e5e7eb; border: 1px solid #374151; border-radius: 16px; padding: 4px 12px;
      font: 13px system-ui, "Microsoft YaHei", sans-serif; box-shadow: 0 4px 14px rgba(0,0,0,.5); white-space: nowrap; }
    .rf-pill:hover { background: #374151; }
    .rf-pill-face { width: 26px; height: 26px; margin: -4px 0 -4px -4px; }
    .rf[hidden], .rf-pill[hidden], .rf-dot[hidden] { display: none !important; }
    .rf-dot { width: 8px; height: 8px; border-radius: 50%; background: #f87171; }
    .rf-pill-watch { color: #93c5fd; font-size: 12px; }
    .rf-pill-bad { color: #f0c36a; font-size: 12px; }
  `;

  const MIN_W = 300;
  const MIN_H = 260;

  /**
   * 做一个浮动聊天窗口（还没放进网页，start() 才放）。
   * opts.storeKey：位置记在插件里的哪个名字下；opts.css：再加的样式；opts.collapsed：第一次打开时是不是收起的；
   * opts.side：第一次打开时放在左下角（"left"）还是右下角（默认）；
   * opts.beforeSend / opts.placeholder：交给聊天窗口；opts.onChange(snapshot)：对话有变化时。
   * 返回 { chat, shadow, host, expand(), collapse(), isCollapsed(), start() }。
   */
  function create(opts = {}) {
    const storeKey = opts.storeKey || "floatBox";
    const host = document.createElement("div");
    host.id = "radar-chat-host";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${globalThis.RadarChat.CSS}${FLOAT_CSS}${opts.css || ""}</style>
      <div class="rf"><div class="rf-body"></div><div class="rf-resize" title="拖动调整大小"></div></div>
      <div class="rf-pill" hidden title="展开大肥鱼的聊天窗口"><img class="rf-pill-face" alt="" draggable="false">大肥鱼<span class="rf-dot" hidden></span><span class="rf-pill-watch"></span><span class="rf-pill-bad"></span></div>`;
    const frame = shadow.querySelector(".rf");
    const pill = shadow.querySelector(".rf-pill");
    const dot = shadow.querySelector(".rf-dot");
    const pillWatch = shadow.querySelector(".rf-pill-watch");
    const pillBad = shadow.querySelector(".rf-pill-bad");
    const pillFace = shadow.querySelector(".rf-pill-face");
    pillFace.src = globalThis.RadarChat.faceUrl("calm");
    pillFace.addEventListener("error", () => pillFace.remove());
    // 在窗口里打字时，别让网页的快捷键抢走按键
    for (const ev of ["keydown", "keyup", "keypress"]) host.addEventListener(ev, (e) => e.stopPropagation());

    const box = { x: 0, y: 0, w: 380, h: 540, collapsed: !!opts.collapsed, placed: false };
    let lastTurnId = 0;
    let collapsedAtTurn = 0;

    const chat = globalThis.RadarChat.mount(shadow.querySelector(".rf-body"), {
      mode: "float",
      placeholder: opts.placeholder,
      beforeSend: opts.beforeSend,
      onStatus(s) {
        // 收起时也看得出没连上
        pillBad.textContent = s.ok === false ? "没连上" : "";
      },
      onChange(snap) {
        const last = snap.turns?.at(-1);
        lastTurnId = last ? last.id : 0;
        const alive = (snap.watches || []).filter((w) => w.alive).length;
        pillWatch.textContent = alive ? `盯着 ${alive} 条` : "";
        if (pillFace.isConnected) {
          const src = globalThis.RadarChat.faceUrl(snap.mood || "calm");
          if (pillFace.getAttribute("src") !== src) pillFace.src = src;
        }
        dot.hidden = !box.collapsed || lastTurnId <= collapsedAtTurn;
        if (opts.onChange) opts.onChange(snap);
      },
    });

    const minBtn = document.createElement("button");
    minBtn.type = "button";
    minBtn.textContent = "—";
    minBtn.title = "收起（回答来了会有小红点）";
    chat.headSlot.append(minBtn);

    function clampBox() {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      box.w = Math.min(Math.max(box.w, MIN_W), Math.max(MIN_W, vw - 16));
      box.h = Math.min(Math.max(box.h, MIN_H), Math.max(MIN_H, vh - 16));
      if (!box.placed) {
        box.x = opts.side === "left" ? 16 : vw - box.w - 16;
        box.y = vh - box.h - 16;
        box.placed = true;
      }
      box.x = Math.min(Math.max(box.x, 0), Math.max(0, vw - box.w));
      box.y = Math.min(Math.max(box.y, 0), Math.max(0, vh - box.h));
    }

    function applyBox() {
      clampBox();
      Object.assign(frame.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
      frame.hidden = box.collapsed;
      frame.style.display = box.collapsed ? "none" : "";
      pill.hidden = !box.collapsed;
      if (box.collapsed) {
        // 收起时小条放在窗口原来的下角：窗口在左半边就是左下角，不然是右下角
        const onLeft = box.x + box.w / 2 < window.innerWidth / 2;
        Object.assign(pill.style, {
          left: onLeft ? `${Math.max(8, box.x)}px` : "",
          right: onLeft ? "" : `${Math.max(8, window.innerWidth - box.x - box.w)}px`,
          bottom: `${Math.max(8, window.innerHeight - box.y - box.h)}px`,
        });
      }
      dot.hidden = !box.collapsed || lastTurnId <= collapsedAtTurn;
    }

    const saveBox = () => store.set(storeKey, { ...box });

    function setCollapsed(v) {
      box.collapsed = v;
      if (v) collapsedAtTurn = lastTurnId;
      applyBox();
      saveBox();
      if (!v) {
        chat.focusInput();
        // 收起时来的回答：展开以后滚到最新的那条
        requestAnimationFrame(() => chat.scrollToEnd());
      }
    }
    minBtn.addEventListener("click", () => setCollapsed(true));
    pill.addEventListener("click", () => setCollapsed(false));

    function dragWith(e, onMove) {
      e.preventDefault();
      const sx = e.clientX;
      const sy = e.clientY;
      const start = { ...box };
      const move = (ev) => {
        onMove(ev.clientX - sx, ev.clientY - sy, start);
        applyBox();
      };
      const up = () => {
        window.removeEventListener("mousemove", move, true);
        window.removeEventListener("mouseup", up, true);
        saveBox();
      };
      window.addEventListener("mousemove", move, true);
      window.addEventListener("mouseup", up, true);
    }

    chat.el.querySelector(".rc-top").addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      dragWith(e, (dx, dy, s) => {
        box.x = s.x + dx;
        box.y = s.y + dy;
      });
    });
    shadow.querySelector(".rf-resize").addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      dragWith(e, (dx, dy, s) => {
        box.w = s.w + dx;
        box.h = s.h + dy;
      });
    });
    window.addEventListener("resize", applyBox);

    return {
      chat,
      shadow,
      host,
      store,
      expand: () => {
        if (box.collapsed) setCollapsed(false);
      },
      collapse: () => setCollapsed(true),
      isCollapsed: () => box.collapsed,
      /** 读出上次的位置，放进网页 */
      async start() {
        const saved = await store.get(storeKey, null);
        if (saved && typeof saved === "object") Object.assign(box, saved);
        document.body.appendChild(host);
        applyBox();
      },
    };
  }

  globalThis.RadarFloat = { create, store };
})();
