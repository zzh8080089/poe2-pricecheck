<template>
  <widget
    :config="config"
    move-handles="center"
    :removable="false"
    :hideable="false"
    :inline-edit="false"
    readonly
  >
    <div
      :class="[$style.wrap, active && $style.draggable, flip && $style.flip]"
      :title="
        active
          ? '按住拖动可以挪位置；在大肥鱼身上滚鼠标滚轮调大小；点大肥鱼它会弹一下，点气泡打开助手'
          : undefined
      "
    >
      <mascot-view
        v-if="mascotOn"
        :size="mascotSize"
        @mousedown="onMascotDown"
        @wheel="onMascotWheel"
      />
      <div v-else :class="$style.avatar" @mousedown="onBubbleDown">
        <i class="fas fa-fish"></i>
      </div>
      <div
        v-if="hasWords"
        :class="[$style.bubble, active && $style.clickable]"
        :style="mascotOn ? { marginTop: `${bubbleTop}px` } : undefined"
        @mousedown="onBubbleDown"
      >
        <div
          v-for="l of lines"
          :key="l.id"
          :class="l.who === 'me' ? $style.me : $style.text"
        >
          <template v-if="l.who === 'me'">你：{{ l.text }}</template>
          <span v-else v-html="render(l.text)"></span>
        </div>
        <div v-if="status" :class="$style.status">
          <i v-if="listening" class="fas fa-microphone"></i>
          {{ status }}
        </div>
      </div>
      <button
        v-if="active && lines.length && !status"
        :class="$style.close"
        title="收起这几句"
        @mousedown.stop
        @click.stop="dismiss"
      >
        <i class="fas fa-times"></i>
      </button>
    </div>
  </widget>
</template>

<script lang="ts">
import { computed, defineComponent, inject, type PropType } from "vue";
import { saveConfig } from "@/web/Config";
import Widget from "@/web/overlay/Widget.vue";
import type { WidgetManager, WidgetSpec } from "@/web/overlay/interfaces";
import { radarConfig } from "@/web/radar/config";
import { useBubble } from "./bubble";
import { dragAnchor } from "./drag";
import MascotView from "./MascotView.vue";
import { renderInline } from "./markdown";
import { useAssistant } from "./session";
import { useVoice } from "./voice";
import {
  bubbleInstance,
  openAssistant,
  pokeFish,
  resizeFish,
  type AssistantWidget,
} from "./assistant-host";

export default defineComponent({
  widget: {
    type: "assistant-bubble",
    instances: "single",
    initInstance: bubbleInstance,
  } satisfies WidgetSpec,
  components: { Widget, MascotView },
  props: {
    config: {
      type: Object as PropType<AssistantWidget>,
      required: true,
    },
  },
  setup(props) {
    const wm = inject<WidgetManager>("wm")!;
    const bubble = useBubble();
    const s = useAssistant();
    const voice = useVoice();

    // 浮窗在前面时：按住拖动挪位置，没拖动就当成点击
    function drag(e: MouseEvent, onClick: () => void) {
      if (!wm.active.value) return;
      dragAnchor(e, props.config.anchor, {
        onEnd: () => saveConfig(),
        onClick,
      });
    }

    const listening = computed(() => voice.ear.value === "listening");
    // 正在听 / 听写 / 查的时候，在对话下面加一行
    const status = computed(() => {
      if (voice.ear.value === "opening") return "打开麦克风……";
      if (listening.value) return "我在听……";
      if (voice.ear.value === "hearing") return "听写中……";
      if (s.busy.value) return "在查，等我一下……";
      return "";
    });
    const mascotSize = computed(() => radarConfig().mascotSize || 128);
    const lines = computed(() =>
      radarConfig().bubble ? bubble.lines.value : [],
    );

    return {
      active: wm.active,
      // 挂在屏幕右边时气泡放在大肥鱼左边：挂件是按右边对齐的，这样气泡出来、收起时大肥鱼不挪位置
      flip: computed(() => props.config.anchor.pos[1] === "r"),
      // 点大肥鱼：弹一下；点气泡：打开助手
      onMascotDown: (e: MouseEvent) => drag(e, pokeFish),
      onBubbleDown: (e: MouseEvent) => drag(e, openAssistant),
      onMascotWheel: resizeFish,
      mascotOn: computed(() => radarConfig().mascot),
      mascotSize,
      // 气泡的顶在大肥鱼头顶往下一点（大肥鱼越大越往下）
      bubbleTop: computed(() => Math.round(mascotSize.value * 0.12)),
      lines,
      status,
      listening,
      hasWords: computed(() => lines.value.length > 0 || Boolean(status.value)),
      render: (text: string) => renderInline(text),
      dismiss: bubble.dismiss,
    };
  },
});
</script>

<style lang="postcss" module>
.wrap {
  @apply flex items-start gap-2;
  /* 锚在屏幕右边时，可用宽度会被算得很窄，所以按内容定宽，最宽 24rem */
  width: max-content;
  max-width: 24rem;
}
.avatar {
  @apply flex items-center justify-center rounded-full bg-blue-700 text-white shrink-0;
  width: 2.25rem;
  height: 2.25rem;
  font-size: 1.1rem;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
}
.bubble {
  @apply relative flex flex-col gap-1 rounded-lg bg-gray-900 text-gray-100 px-2.5 py-1.5 leading-snug;
  border: 1px solid rgba(255, 255, 255, 0.15);
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.6);
  max-width: 18rem;
  /* 小尾巴指向大肥鱼 */
  &::before {
    content: "";
    position: absolute;
    left: -6px;
    top: 0.75rem;
    border-width: 6px 6px 6px 0;
    border-style: solid;
    border-color: transparent rgba(255, 255, 255, 0.15) transparent transparent;
  }
}
.flip {
  flex-direction: row-reverse;
  & .bubble::before {
    left: auto;
    right: -6px;
    border-width: 6px 0 6px 6px;
    border-color: transparent transparent transparent rgba(255, 255, 255, 0.15);
  }
}
.draggable {
  @apply cursor-move;
}
.clickable:hover {
  @apply bg-gray-800;
}
.me {
  @apply text-gray-400 text-sm;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.status {
  @apply text-gray-400 text-sm;
}
.text {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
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
  & strong {
    @apply text-white;
  }
}
.close {
  @apply w-6 h-6 rounded text-gray-400 shrink-0;
  &:hover {
    @apply bg-gray-700 text-white;
  }
}
</style>
