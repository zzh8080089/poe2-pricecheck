<template>
  <widget
    :config="config"
    move-handles="corners"
    :removable="false"
    :hideable="false"
    readonly
    v-slot="{ isMoving }"
  >
    <div
      ref="panel"
      :class="[
        $style.panel,
        watching && $style.watching,
        config.size && $style.sized,
      ]"
      :style="panelStyle"
    >
      <!-- 大肥鱼待在窗口旁边（窗口靠屏幕左边时换到右边）；浮窗在前面时点它会弹一下 -->
      <mascot-view
        v-if="mascotOn"
        :size="mascotSize"
        :class="[
          $style.sideMascot,
          mascotRight && $style.sideMascotRight,
          !watching && 'cursor-pointer',
        ]"
        :title="watching ? undefined : '点我一下；滚鼠标滚轮调大小'"
        @click="pokeMascot"
        @wheel="resizeFish"
      />
      <!-- 打游戏时（浮窗不在前面）：只显示对话，背景半透明，不挡鼠标 -->
      <div v-if="watching" :class="$style.watchHeader">
        <i class="fas fa-comment-dots"></i>
        <span>助手</span>
        <span v-if="busy" class="text-gray-400">正在回答…</span>
        <span
          v-if="watchAlive.length"
          class="text-gray-400 whitespace-nowrap"
          :title="watchTitle"
          >· 盯着 {{ watchAlive.length }} 条</span
        >
        <span class="flex-1"></span>
        <span v-if="assistantKey" class="text-gray-400"
          >{{ assistantKey }} 打字</span
        >
        <span v-if="toggleKey" class="text-gray-500"
          >· {{ toggleKey }} 收起</span
        >
      </div>
      <div
        v-else
        :class="$style.header"
        title="按住这一行可以拖动窗口"
        @mousedown="startMove"
      >
        <span class="font-bold text-gray-100">助手</span>
        <div :class="$style.toneGroup">
          <button
            :class="[$style.toneButton, tone === 'roast' && $style.toneOn]"
            @click="setTone('roast')"
          >
            吐槽
          </button>
          <button
            :class="[$style.toneButton, tone === 'plain' && $style.toneOn]"
            @click="setTone('plain')"
          >
            正经
          </button>
        </div>
        <span
          v-if="watchAlive.length"
          class="text-gray-400 text-sm whitespace-nowrap"
          :title="watchTitle"
          ><i class="fas fa-fish"></i> 盯着 {{ watchAlive.length }} 条</span
        >
        <span class="flex-1"></span>
        <span
          v-if="spentYuan > 0"
          class="text-gray-500 text-sm whitespace-nowrap"
          :title="usageTitle"
          >这次约 {{ fmtYuan(spentYuan) }}</span
        >
        <button
          :class="[$style.iconButton, pinned && $style.pinOn]"
          :title="
            pinned
              ? '完整版：回到游戏也一直显示这个窗口（点一下换成迷你版：只留大肥鱼和气泡）'
              : '迷你版：回到游戏只留大肥鱼和气泡（点一下换成完整版：这个窗口一直显示）'
          "
          @click="togglePin"
        >
          <i class="fas fa-thumbtack"></i>
        </button>
        <button
          :class="$style.iconButton"
          title="新对话（清空聊天记录）"
          :disabled="!turns.length && !busy"
          @click="reset"
        >
          <i class="fas fa-redo"></i>
        </button>
        <button
          :class="$style.iconButton"
          :title="toggleKey ? `收起（${toggleKey}）` : '收起'"
          @click="close"
        >
          <i class="fas fa-times"></i>
        </button>
      </div>

      <div ref="scroller" :class="$style.messages">
        <div v-if="summary" :class="$style.summary" :title="summary">
          <i class="fas fa-book-open"></i> 前面聊过：{{ summary }}
        </div>
        <div v-if="!turns.length" :class="$style.empty">
          <p>市场、装备、截图，都可以问我。</p>
          <ul v-if="!watching" class="mt-1 list-disc pl-5 text-gray-500">
            <li>查价窗口里点「发给助手」，就把那件装备连同挂单一起给我看</li>
            <li>
              想在市集里找东西，跟我说要什么条件，我准备好搜索，你点一下就打开
            </li>
            <li v-if="talkKey">
              在游戏里按住
              {{ talkKey }} 跟我说话，松开就发；只按一下也行，说完停一下就发
            </li>
            <li v-if="assistantKey">
              在游戏里按 {{ assistantKey }} 打开这个窗口打字，再按一次回到游戏
            </li>
            <li v-if="toggleKey && pinned">
              按 {{ toggleKey }} 显示或收起这个窗口
            </li>
            <li v-else-if="toggleKey">按 {{ toggleKey }} 收起或叫出大肥鱼</li>
            <li v-if="screenshotKey">
              按 {{ screenshotKey }} 截一张游戏画面给我（只截这一次）
            </li>
          </ul>
        </div>
        <div
          v-for="t of turns"
          :key="t.id"
          :class="t.role === 'user' ? $style.user : $style.bot"
        >
          <div v-if="t.note" :class="$style.via">
            <i class="fas fa-clock"></i> {{ t.note }}
          </div>
          <div v-if="t.via === '语音'" :class="$style.via">
            <i class="fas fa-microphone"></i> 用语音说的
          </div>
          <div v-else-if="t.via" :class="$style.via">
            <i class="fas fa-globe"></i> 在浏览器里说的
          </div>
          <div v-if="t.handoff" :class="$style.handoff">
            <i class="fas fa-box-open"></i> {{ t.handoff }}（{{
              t.handoffFrom || "查价器"
            }}发来的）
          </div>
          <img
            v-for="(src, i) of t.images"
            :key="i"
            :src="src"
            :class="$style.thumb"
            alt="截图"
          />
          <div v-if="t.tools?.length" :class="$style.tools">
            <span
              v-for="c of t.tools"
              :key="c.id"
              :class="[$style.toolChip, $style[CHIP_CLASS[c.state]]]"
              :title="c.errorText"
            >
              <i
                class="fas"
                :class="{
                  'fa-spinner fa-spin': c.state === 'running',
                  'fa-check': c.state === 'done',
                  'fa-exclamation-triangle': c.state === 'error',
                }"
              ></i>
              {{ c.label }}
            </span>
          </div>
          <div
            v-if="t.role === 'assistant' && (t.text || t.streaming)"
            :class="$style.md"
            @click="onTextClick"
            v-html="renderText(t.text, t.streaming)"
          ></div>
          <div v-else-if="t.text" :class="$style.text">{{ t.text }}</div>
          <template v-for="c of t.tools" :key="c.id">
            <tool-card
              v-if="c.card"
              :card="c.card"
              :radar-site="radarSite"
              @open="openUrl"
              @focus="focusListing"
            />
          </template>
          <tool-card
            v-for="(c, i) of t.cards ?? []"
            :key="`note-${i}`"
            :card="c"
            :radar-site="radarSite"
            @open="openUrl"
            @focus="focusListing"
          />
          <div v-if="t.stopped" class="text-gray-500 text-sm">（停下了）</div>
        </div>
      </div>

      <div v-if="error" :class="$style.error">{{ error }}</div>
      <div v-if="earText" :class="$style.ear">
        <i class="fas fa-microphone"></i> {{ earText }}
      </div>

      <div v-show="!watching" :class="$style.composer">
        <div
          v-if="pendingHandoff || pendingImages.length"
          :class="$style.pending"
        >
          <span v-if="pendingHandoff" :class="$style.pendingChip">
            <i class="fas fa-box-open"></i> {{ pendingHandoff.title }}
            <button title="不发这件" @click="pendingHandoff = null">
              <i class="fas fa-times"></i>
            </button>
          </span>
          <span
            v-for="(img, i) of pendingImages"
            :key="i"
            :class="$style.pendingChip"
          >
            <img :src="img.dataUrl" :class="$style.pendingThumb" alt="截图" />
            <button title="不发这张图" @click="removeImage(i)">
              <i class="fas fa-times"></i>
            </button>
          </span>
        </div>

        <div v-if="quick.length && !busy" :class="$style.quick">
          <button v-for="q of quick" :key="q" @click="sendQuick(q)">
            {{ q }}
          </button>
        </div>

        <div :class="$style.inputRow">
          <textarea
            ref="input"
            v-model="draft"
            rows="2"
            :disabled="isMoving"
            :placeholder="placeholder"
            @keydown.enter.exact="onEnter"
            @keydown="blockTalkKey"
          />
          <button v-if="busy" :class="$style.sendButton" @click="stop">
            停止
          </button>
          <button
            v-else
            :class="$style.sendButton"
            :disabled="!canSend"
            @click="submit"
          >
            发送
          </button>
        </div>
      </div>

      <!-- 拖这个角调整窗口大小 -->
      <div
        v-if="!watching"
        :class="$style.resizer"
        :style="resizerStyle"
        title="拖动调整窗口大小"
        @mousedown="startResize"
      ></div>
    </div>
  </widget>
</template>

<script lang="ts">
import {
  computed,
  defineComponent,
  inject,
  nextTick,
  onMounted,
  ref,
  watch,
  type PropType,
} from "vue";
import { useWindowSize } from "@vueuse/core";
import Widget from "@/web/overlay/Widget.vue";
import type { WidgetManager, WidgetSpec } from "@/web/overlay/interfaces";
import { AppConfig, saveConfig } from "@/web/Config";
import { ensureRadarConfig, radarConfig, trimUrl } from "@/web/radar/config";
import { fmtYuan } from "./cost";
import { dragAnchor, dragResize, resizeRule } from "./drag";
import { isAllowedLink, renderMarkdown } from "./markdown";
import { useAssistant } from "./session";
import { chatSummary } from "./memory";
import { codeOfTalkKey, talkKeyLabel } from "./talk-key";
import { useVoice } from "./voice";
import { useWatch } from "./watch";
import MascotView from "./MascotView.vue";
import ToolCard from "./ToolCard.vue";
import {
  assistantInstance,
  hideAssistant,
  pokeFish,
  resizeFish,
  returnToGame,
  type AssistantWidget,
} from "./assistant-host";

const CHIP_CLASS = {
  running: "chipRunning",
  done: "chipDone",
  error: "chipError",
} as const;

export default defineComponent({
  widget: {
    type: "assistant",
    instances: "single",
    trNameKey: "助手",
    initInstance: assistantInstance,
  } satisfies WidgetSpec,
  components: { Widget, ToolCard, MascotView },
  props: {
    config: {
      type: Object as PropType<AssistantWidget>,
      required: true,
    },
  },
  setup(props) {
    const wm = inject<WidgetManager>("wm")!;
    const s = useAssistant();
    const watcher = useWatch();
    const watchTitle = computed(() =>
      watcher.alive.value
        .map(
          (v) =>
            `${v.name || "盯的搜索"}：来了 ${v.hits} 件，值得看 ${v.picks} 件`,
        )
        .join("\n"),
    );
    const draft = ref("");
    const input = ref<HTMLTextAreaElement | null>(null);
    const scroller = ref<HTMLElement | null>(null);
    const panel = ref<HTMLElement | null>(null);

    const cfg = computed(() => radarConfig(AppConfig()));
    const hasKey = computed(() => Boolean(cfg.value.aiKey.trim()));
    const tone = computed(() => cfg.value.assistantTone);
    // 完整版：回到游戏里这个窗口也一直显示（迷你版只留大肥鱼和气泡）
    const pinned = computed(() => cfg.value.gameView === "full");
    // 浮窗不在前面（在打游戏）：窗口只是常驻显示，不能打字
    const watching = computed(() => !wm.active.value);

    function focusInput() {
      nextTick(() => input.value?.focus());
    }
    watch(s.focusTick, focusInput);
    onMounted(focusInput);

    // 发送失败：把玩家打的字放回输入框
    watch(s.restoreText, (text) => {
      if (text != null && !draft.value) draft.value = text;
    });

    // 有新内容、或者回到游戏时，滚到最新那句
    function scrollDown() {
      nextTick(() => {
        const el = scroller.value;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
    watch(() => {
      const last = s.turns.value[s.turns.value.length - 1];
      return [
        s.turns.value.length,
        last?.text.length,
        last?.tools?.length,
        watching.value,
      ];
    }, scrollDown);

    const canSend = computed(
      () =>
        hasKey.value &&
        !s.busy.value &&
        Boolean(
          draft.value.trim() ||
            s.pendingImages.value.length ||
            s.pendingHandoff.value,
        ),
    );

    const quick = computed(() => {
      if (!hasKey.value) return [];
      if (s.pendingHandoff.value) {
        return [
          "帮我定个卖价",
          "去市集比比价",
          "值不值得买？",
          "该不该囤？",
          "吐槽一下",
        ];
      }
      if (s.pendingImages.value.length) {
        return ["吐槽一下", "这是什么？", "值不值钱？"];
      }
      if (!s.turns.value.length) {
        return ["最近有什么异动？", "现在买什么？", "汇率怎么样？"];
      }
      return [];
    });

    const placeholder = computed(() => {
      if (!hasKey.value)
        return "先在设置的「雷达和 AI」里填上你的 DeepSeek key";
      return pinned.value && cfg.value.sendReturnsToGame
        ? "问点什么……（Enter 发送并回到游戏，Shift+Enter 换行）"
        : "问点什么……（Enter 发送，Shift+Enter 换行）";
    });

    /** 窗口常驻时，发完就回到游戏，回答在常驻的窗口里看。 */
    function afterSend() {
      if (pinned.value && cfg.value.sendReturnsToGame) returnToGame();
    }

    function submit() {
      if (!canSend.value) return;
      const text = draft.value;
      draft.value = "";
      s.send(text);
      afterSend();
    }

    function onEnter(e: KeyboardEvent) {
      // 用拼音输入法时，回车是在选字，不是发送
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      submit();
    }

    function sendQuick(q: string) {
      if (s.busy.value || !hasKey.value) return;
      draft.value = "";
      s.send(q);
      afterSend();
    }

    function setTone(t: "roast" | "plain") {
      if (tone.value === t) return;
      ensureRadarConfig(AppConfig()).assistantTone = t;
      saveConfig();
      s.retone();
    }

    function togglePin() {
      ensureRadarConfig(AppConfig()).gameView = pinned.value ? "mini" : "full";
      saveConfig();
    }

    // ------------------------------------------------ 语音

    const voice = useVoice();
    const earText = computed(() => {
      if (voice.ear.value === "listening") return "我在听……";
      if (voice.ear.value === "hearing") return "听写中……";
      if (voice.ear.value === "opening") return "打开麦克风……";
      return "";
    });
    /** 说话键是个打字的键（比如 `）：在输入框里按它不打出字来 */
    function blockTalkKey(e: KeyboardEvent) {
      const code = codeOfTalkKey(cfg.value.talkKey);
      if (code && e.code === code && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
      }
    }

    // ------------------------------------------------ 拖动位置、调整大小

    function startMove(e: MouseEvent) {
      if ((e.target as HTMLElement).closest("button")) return;
      dragAnchor(e, props.config.anchor, { onEnd: () => saveConfig() });
    }

    const rule = computed(() => resizeRule(props.config.anchor.pos));
    const resizerStyle = computed(() => {
      const r = rule.value;
      const diagonal = (r.x === "left") === (r.y === "top");
      return {
        [r.x]: "-3px",
        [r.y]: "-3px",
        cursor: diagonal ? "nwse-resize" : "nesw-resize",
      };
    });

    function startResize(e: MouseEvent) {
      const el = panel.value;
      if (!el) return;
      const box = el.getBoundingClientRect();
      dragResize(
        e,
        props.config.anchor.pos,
        { w: box.width, h: box.height },
        (size) => {
          props.config.size = size;
        },
        () => saveConfig(),
      );
    }

    // ------------------------------------------------ 大肥鱼

    const mascotOn = computed(() => cfg.value.mascot);
    const mascotSize = computed(() => cfg.value.mascotSize || 128);
    // 窗口左边离屏幕边太近，大肥鱼就待在窗口右边。
    // 浮窗的宽度要用会更新的那个：浮窗刚打开时可能还没铺满游戏画面，记死了会把大肥鱼放错边、跑出屏幕
    const { width: viewWidth } = useWindowSize();
    const mascotRight = computed(() => {
      const a = props.config.anchor;
      const w = props.config.size?.w ?? 448;
      const x = (a.x / 100) * viewWidth.value;
      const left = a.pos[1] === "l" ? x : a.pos[1] === "c" ? x - w / 2 : x - w;
      return left < mascotSize.value + 12;
    });
    function pokeMascot() {
      if (wm.active.value) pokeFish();
    }

    const panelStyle = computed(() => ({
      "width": props.config.size ? `${props.config.size.w}px` : undefined,
      "height": props.config.size ? `${props.config.size.h}px` : undefined,
      "--a": watching.value ? String(cfg.value.assistantOpacity) : "1",
    }));

    // ------------------------------------------------ 链接

    const radarSite = computed(() => trimUrl(cfg.value.siteUrl));
    const radarHost = computed(() => {
      try {
        return new URL(radarSite.value).hostname;
      } catch {
        return undefined;
      }
    });

    function renderText(text: string, streaming?: boolean) {
      return renderMarkdown(streaming ? `${text}▍` : text, {
        radarHost: radarHost.value,
      });
    }

    /** 只在玩家点了按钮或链接时打开浏览器（查价器把链接交给系统的默认浏览器）。 */
    function openUrl(url: string) {
      if (isAllowedLink(url, radarHost.value)) window.open(url);
    }

    // 回答里的链接：不在窗口里跳转，交给浏览器打开
    function onTextClick(e: MouseEvent) {
      const a = (e.target as HTMLElement | null)?.closest("a");
      if (!a) return;
      e.preventDefault();
      const href = a.getAttribute("href");
      if (href) openUrl(href);
    }

    const usageTitle = computed(() => {
      const u = s.usage.value;
      return `这次对话一共：发出 ${u.inputTokens} 个 token（其中 ${u.cacheReadTokens} 个命中缓存），回复 ${u.outputTokens} 个。按 DeepSeek 官网价格估算。`;
    });

    return {
      mascotOn,
      mascotSize,
      mascotRight,
      pokeMascot,
      resizeFish,
      draft,
      input,
      scroller,
      panel,
      hasKey,
      tone,
      pinned,
      watching,
      canSend,
      quick,
      placeholder,
      turns: s.turns,
      busy: s.busy,
      error: s.error,
      pendingImages: s.pendingImages,
      pendingHandoff: s.pendingHandoff,
      spentYuan: s.spentYuan,
      usageTitle,
      assistantKey: computed(() => cfg.value.assistantKey),
      toggleKey: computed(() => cfg.value.assistantToggleKey),
      talkKey: computed(() =>
        cfg.value.talkKey ? talkKeyLabel(cfg.value.talkKey) : null,
      ),
      earText,
      blockTalkKey,
      summary: computed(() => chatSummary()),
      screenshotKey: computed(() => cfg.value.screenshotKey),
      submit,
      onEnter,
      CHIP_CLASS,
      sendQuick,
      setTone,
      togglePin,
      close: hideAssistant,
      reset: s.reset,
      stop: s.stop,
      removeImage(i: number) {
        s.pendingImages.value = s.pendingImages.value.filter((_, j) => j !== i);
      },
      startMove,
      startResize,
      resizerStyle,
      panelStyle,
      renderText,
      onTextClick,
      openUrl,
      radarSite,
      fmtYuan,
      watchAlive: watcher.alive,
      watchTitle,
      focusListing: (ruleId: string, listingId: string) =>
        watcher.focusListing(ruleId, listingId),
    };
  },
});
</script>

<style lang="postcss" module>
.panel {
  @apply relative flex flex-col gap-2 p-2 rounded text-gray-200;
  /* 背景的不透明度：回到游戏后按设置变淡（--a 由窗口设置） */
  background: rgba(17, 24, 39, var(--a, 1));
  width: 28rem;
  max-height: 75vh;
}
.sized {
  max-height: none;
}
.watching {
  /* 打游戏时只看不点：去掉阴影和边框的干扰 */
  @apply gap-1;
}
.header {
  @apply flex items-center gap-2 cursor-move;
}
.sideMascot {
  position: absolute;
  top: 0;
  right: 100%;
  margin-right: 0.25rem;
}
.sideMascotRight {
  right: auto;
  left: 100%;
  margin-right: 0;
  margin-left: 0.25rem;
}
.watchHeader {
  @apply flex items-center gap-1.5 text-sm text-gray-300 whitespace-nowrap overflow-hidden;
}
.toneGroup {
  @apply flex rounded bg-gray-800 p-0.5;
}
.toneButton {
  @apply px-2 rounded text-gray-400 leading-normal;
}
.toneOn {
  @apply bg-gray-600 text-white;
}
.iconButton {
  @apply w-6 h-6 rounded text-gray-400 cursor-pointer;
  &:hover:enabled {
    @apply bg-gray-700 text-white;
  }
  &:disabled {
    @apply opacity-40;
  }
}
.pinOn {
  @apply text-yellow-300;
}
.messages {
  @apply flex flex-col gap-2 overflow-y-auto pr-1;
  min-height: 4rem;
  max-height: 52vh;
  flex: 1 1 auto;
}
.sized .messages {
  max-height: none;
  min-height: 0;
}
.empty {
  @apply text-gray-400 p-1;
}
.user {
  @apply self-end max-w-[85%] rounded px-2 py-1;
  background: rgba(55, 65, 81, var(--a, 1));
}
.bot {
  @apply self-start max-w-[95%] px-1;
}
.text {
  @apply whitespace-pre-wrap break-words leading-relaxed;
}
/* AI 的回答：第一行加粗的结论最显眼，要点是短列表，「> 」开头的吐槽像一句旁白 */
.md {
  @apply break-words leading-relaxed;
  & p {
    @apply my-1;
  }
  & > p:first-child {
    @apply mt-0;
  }
  & > p:first-child strong {
    @apply text-base text-yellow-300;
  }
  & strong {
    @apply text-white;
  }
  & ul,
  & ol {
    @apply my-1 pl-5;
  }
  & ul {
    @apply list-disc;
  }
  & ol {
    @apply list-decimal;
  }
  & li {
    @apply my-0.5;
  }
  & li::marker {
    @apply text-gray-500;
  }
  & blockquote {
    @apply my-1.5 rounded border-l-2 border-yellow-500 px-2 py-1 text-yellow-100 italic;
    background: rgba(31, 41, 55, var(--a, 1));
  }
  & blockquote p {
    @apply my-0;
  }
  & h1,
  & h2,
  & h3,
  & h4 {
    @apply font-bold text-white my-1;
  }
  & code {
    @apply rounded bg-gray-800 px-1 text-sm;
  }
  & table {
    @apply my-1 text-sm;
  }
  & th,
  & td {
    @apply border border-gray-700 px-1.5;
  }
  & a {
    @apply text-blue-400 underline;
  }
  & :global(.cur) {
    white-space: nowrap;
  }
  & :global(.cur img) {
    display: inline-block;
    width: 16px;
    height: 16px;
    vertical-align: -3px;
    margin-left: 2px;
  }
}
.ear {
  @apply text-sm text-yellow-300 px-1;
}
.summary {
  @apply text-sm text-gray-400 px-2 py-1 rounded bg-gray-800;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.via {
  @apply text-xs text-gray-500;
}
.handoff {
  @apply text-sm text-yellow-300 mb-1;
}
.thumb {
  @apply rounded mb-1 max-h-40 max-w-full;
}
.tools {
  @apply flex flex-wrap gap-1 mb-1;
}
.toolChip {
  @apply text-sm rounded px-1.5 text-gray-400;
  background: rgba(31, 41, 55, var(--a, 1));
}
.chipRunning {
  @apply text-gray-300;
}
.chipDone {
  @apply text-gray-500;
}
.chipError {
  @apply text-red-400;
}
.error {
  @apply text-sm text-red-400;
}
.composer {
  @apply flex flex-col gap-2;
}
.pending {
  @apply flex flex-wrap gap-2;
}
.pendingChip {
  @apply flex items-center gap-1 rounded bg-gray-800 px-1.5 py-0.5 text-sm text-yellow-300;
  & button {
    @apply text-gray-400;
  }
}
.pendingThumb {
  @apply h-10 rounded;
}
.quick {
  @apply flex flex-wrap gap-1;
  & button {
    @apply text-sm rounded border border-gray-700 px-2 py-0.5 text-gray-300;
    &:hover {
      @apply bg-gray-700 text-white;
    }
  }
}
.inputRow {
  @apply flex gap-2 items-end;
  & textarea {
    @apply flex-1 rounded bg-gray-800 text-white p-2 resize-none outline-none;
    @apply border border-transparent;
    max-height: 8rem;
    &:focus {
      @apply border-white/30;
    }
  }
}
.sendButton {
  @apply rounded bg-gray-700 px-3 py-1.5 text-white whitespace-nowrap;
  &:hover:enabled {
    @apply bg-gray-600;
  }
  &:disabled {
    @apply opacity-40;
  }
}
.resizer {
  position: absolute;
  width: 14px;
  height: 14px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.18);
  &:hover {
    background: rgba(255, 255, 255, 0.4);
  }
}
</style>
