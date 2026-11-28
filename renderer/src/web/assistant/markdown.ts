// 助手回答的显示：AI 按规定写简单的 Markdown（加粗的结论、「- 」开头的要点、「> 」开头的吐槽），这里转成 HTML。
// 用的是开源的 markdown-it（MIT）。AI 写的 HTML 标签不会生效，只会原样显示成文字；图片也不显示。
// 另外做三件事：
// - 「6000 神圣石」这样的价格换成数字加通货图标，和雷达网站一样（鼠标放上去显示中文名）；
// - 只有交易站、poe.ninja、poe2db、poe2wiki 和雷达网站的链接能点，长链接换成短名字；别的网址只显示成文字；
// - 挑出要显示在游戏画面气泡里的那一句（有吐槽就用吐槽，没有就用结论）。
import MarkdownIt, { type StateCore, type Token } from "markdown-it";

export interface RenderEnv {
  /** 雷达网站的域名（设置里可以改），它的链接也能点 */
  radarHost?: string;
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  typographer: false,
});
// 不显示图片；行首缩进不当代码块（中文回答里缩进多半只是排版）
md.disable(["image", "code"]);
md.linkify.set({ fuzzyEmail: false });

// ---------- 通货图标 ----------

const CURRENCY_ICON: Record<string, string> = {
  神圣石: "/images/divine.png",
  崇高石: "/images/exa.png",
  混沌石: "/images/chaos.png",
};
const CURRENCY_RE = /(\d[\d,]*(?:\.\d+)?)\s?个?\s?(神圣石|崇高石|混沌石)/g;

/** 数字加通货图标的 HTML（数字只含数字、逗号和小数点）。 */
export function currencyHtml(amount: string, name: string): string {
  const icon = CURRENCY_ICON[name];
  const n = md.utils.escapeHtml(amount);
  if (!icon) return `${n} ${md.utils.escapeHtml(name)}`;
  return `<span class="cur">${n}<img src="${icon}" alt="${name}" title="${name}"></span>`;
}

function splitCurrency(state: StateCore, t: Token): Token[] {
  const text = t.content;
  const out: Token[] = [];
  let last = 0;
  for (const m of text.matchAll(CURRENCY_RE)) {
    const i = m.index ?? 0;
    if (i > last) {
      const before = new state.Token("text", "", 0);
      before.content = text.slice(last, i);
      out.push(before);
    }
    const html = new state.Token("html_inline", "", 0);
    html.content = currencyHtml(m[1], m[2]);
    out.push(html);
    last = i + m[0].length;
  }
  if (!out.length) return [t];
  if (last < text.length) {
    const after = new state.Token("text", "", 0);
    after.content = text.slice(last);
    out.push(after);
  }
  return out;
}

function currencyRule(state: StateCore) {
  for (const block of state.tokens) {
    if (block.type !== "inline" || !block.children) continue;
    block.children = block.children.flatMap((t) =>
      t.type === "text" ? splitCurrency(state, t) : [t],
    );
  }
}

// ---------- 链接 ----------

const LINK_HOSTS = [
  "pathofexile.com",
  "pathofexile.tw",
  "poe.ninja",
  "poe2db.tw",
  "poe2wiki.net",
];

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:"
      ? u.hostname.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

function sameOrSub(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** 这个网址能不能点：只认几个游戏相关的网站和雷达网站。 */
export function isAllowedLink(url: string, radarHost?: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  if (radarHost && host === radarHost.toLowerCase()) return true;
  return LINK_HOSTS.some((d) => sameOrSub(host, d));
}

/** 长网址显示成短名字。 */
export function linkLabel(url: string, radarHost?: string): string {
  const host = hostOf(url) ?? url;
  const official =
    sameOrSub(host, "pathofexile.com") || sameOrSub(host, "pathofexile.tw");
  if (official && /\/trade2?\//.test(url)) {
    return "打开市集搜索";
  }
  if (radarHost && host === radarHost.toLowerCase()) return "打开雷达网站";
  return host.replace(/^www\./, "");
}

function linkRule(state: StateCore) {
  const env = state.env as RenderEnv;
  for (const block of state.tokens) {
    if (block.type !== "inline" || !block.children) continue;
    const kids = block.children;
    const out: Token[] = [];
    for (let i = 0; i < kids.length; i++) {
      const open = kids[i];
      if (open.type !== "link_open") {
        out.push(open);
        continue;
      }
      let close = i + 1;
      while (close < kids.length && kids[close].type !== "link_close") close++;
      const inner = kids.slice(i + 1, close);
      const auto = open.markup === "linkify" || open.info === "auto";
      let href = String(open.attrGet("href") ?? "");
      let rest = "";
      // 自动认出来的网址后面紧跟着中文时，中文不算网址（我们的网址都是英文字符）
      if (auto && inner.length === 1 && inner[0].type === "text") {
        const raw = inner[0].content;
        const cut = raw.search(/[^\u0021-\u007e]/);
        if (cut > 0) {
          rest = raw.slice(cut);
          href = state.md.normalizeLink(raw.slice(0, cut));
          inner[0].content = raw.slice(0, cut);
        }
      }
      if (isAllowedLink(href, env.radarHost)) {
        open.attrSet("href", href);
        open.attrSet("title", `在浏览器里打开 ${hostOf(href) ?? ""}`);
        if (auto && inner.length === 1 && inner[0].type === "text") {
          inner[0].content = linkLabel(href, env.radarHost);
        }
        out.push(open, ...inner);
        if (close < kids.length) out.push(kids[close]);
      } else {
        // 不认识的网站：只显示文字，不能点
        out.push(...inner);
      }
      if (rest) {
        const t = new state.Token("text", "", 0);
        t.content = rest;
        out.push(t);
      }
      i = close;
    }
    block.children = out;
  }
}

// 链接先处理（要用原来的网址文字），再换通货图标
md.core.ruler.push("radar_links", linkRule);
md.core.ruler.push("radar_currency", currencyRule);

// ---------- 对外 ----------

export function renderMarkdown(text: string, env: RenderEnv = {}): string {
  return md.render(text, { ...env });
}

export function renderInline(text: string, env: RenderEnv = {}): string {
  return md.renderInline(text, { ...env });
}

/**
 * 游戏画面气泡里显示（也是大肥鱼念出来）的一句：回答的第一句结论（加粗的那一行）。
 * 找不到加粗的就用「> 」开头的吐槽（以前版本的格式），再没有就用第一行。
 * 去掉 Markdown 记号，太长就截断。
 */
export function bubbleLine(text: string, max = 60): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const bold = lines.find((l) => /^\*\*[^*]/.test(l));
  const quote = [...lines].reverse().find((l) => l.startsWith(">"));
  let line = bold ?? (quote ? quote.replace(/^(>\s*)+/, "") : (lines[0] ?? ""));
  line = line
    .replace(/^([-*+]|\d+[.)、]|#+)\s+/, "")
    .replace(/\*\*|__|`/g, "")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * 回答还在一个字一个字地出来时：加粗的那句结论已经写完了（后面换了行）就返回它，处理得和 bubbleLine 一样；
 * 还没写完、或者没有加粗的那句，返回 null（没有加粗的就等整段回答写完，交给 bubbleLine）。
 * 用来一写完结论就出气泡、开始念，不用等后面几条要点。
 */
export function finishedKeyLine(text: string, max = 60): string | null {
  const end = text.lastIndexOf("\n");
  if (end < 0) return null;
  const bold = text
    .slice(0, end)
    .split("\n")
    .map((l) => l.trim())
    .find((l) => /^\*\*[^*]/.test(l));
  return bold ? bubbleLine(bold, max) : null;
}
