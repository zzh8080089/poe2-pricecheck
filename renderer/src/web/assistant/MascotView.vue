<template>
  <div :class="$style.mascot" :style="{ height: `${size}px` }">
    <img
      ref="img"
      :src="src"
      :class="$style.img"
      alt="大肥鱼"
      draggable="false"
    />
  </div>
</template>

<script lang="ts">
// 雷达版：显示「大肥鱼」。表情和动作由 mascot.ts 决定，这里只管显示和弹跳动画。
// 点它要做什么（弹一下、拖动挂件）由用它的地方决定。
import {
  computed,
  defineComponent,
  onMounted,
  onUnmounted,
  shallowRef,
  watch,
} from "vue";
import { FACES, faceUrl, useBigFaces, useMascot } from "./mascot";

// 被点：先按扁，弹起来拉长，落地再扁一下，晃两下停住（脚底不动）
const BOING: Keyframe[] = [
  { transform: "translateY(0) scale(1, 1)" },
  { transform: "translateY(0) scale(1.18, 0.8)", offset: 0.14 },
  { transform: "translateY(-30%) scale(0.9, 1.12)", offset: 0.4 },
  { transform: "translateY(0) scale(1.12, 0.88)", offset: 0.62 },
  { transform: "translateY(-7%) scale(0.97, 1.04)", offset: 0.8 },
  { transform: "translateY(0) scale(1, 1)" },
];
// 有事：小跳一下
const HOP: Keyframe[] = [
  { transform: "translateY(0) scale(1, 1)" },
  { transform: "translateY(0) scale(1.08, 0.92)", offset: 0.18 },
  { transform: "translateY(-14%) scale(0.96, 1.05)", offset: 0.5 },
  { transform: "translateY(0) scale(1.05, 0.95)", offset: 0.78 },
  { transform: "translateY(0) scale(1, 1)" },
];

// 用到的那套 12 张图先都读进来，换表情时不闪
const loaded = new Map<boolean, HTMLImageElement[]>();
function preload(big: boolean) {
  if (loaded.has(big) || typeof Image === "undefined") return;
  loaded.set(
    big,
    FACES.map((f) => {
      const im = new Image();
      im.src = faceUrl(f, big);
      return im;
    }),
  );
}

export default defineComponent({
  props: {
    /** 显示多高（像素） */
    size: { type: Number, default: 80 },
  },
  setup(props) {
    const m = useMascot();
    const img = shallowRef<HTMLImageElement | null>(null);
    // 调大了就换清楚一点的大图
    const big = computed(() =>
      useBigFaces(
        props.size,
        typeof window === "undefined" ? 1 : window.devicePixelRatio || 1,
      ),
    );
    watch(big, (b) => preload(b));

    watch(
      () => m.bounce.value.n,
      () => {
        const el = img.value;
        if (!el || typeof el.animate !== "function") return;
        const boing = m.bounce.value.kind === "boing";
        el.animate(boing ? BOING : HOP, {
          duration: boing ? 650 : 480,
          easing: "cubic-bezier(0.3, 0.7, 0.4, 1)",
        });
      },
    );

    onMounted(() => {
      preload(big.value);
      m.attach();
    });
    onUnmounted(m.detach);

    return { img, src: computed(() => faceUrl(m.face.value, big.value)) };
  },
});
</script>

<style lang="postcss" module>
.mascot {
  @apply shrink-0;
  aspect-ratio: 258 / 256;
}
.img {
  width: 100%;
  height: 100%;
  /* 弹跳时脚底不动 */
  transform-origin: 50% 100%;
  user-select: none;
  -webkit-user-drag: none;
}
</style>
