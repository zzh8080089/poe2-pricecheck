<template>
  <div class="max-w-md p-2">
    <div class="mb-4">
      <ui-checkbox v-model="radar.enabled">在查价窗口显示雷达结论</ui-checkbox>
      <div class="text-gray-500 text-sm mt-1">
        查传奇装备时，在价格下面显示雷达对它的判断（供不应求、正在涨价、热门、在售堆积）和
        24 小时 / 3
        天的涨跌。数据最多半小时从雷达网站读一次，只在你查价的时候读。
      </div>
    </div>
    <div class="mb-4">
      <div class="mb-1">雷达网站地址</div>
      <input
        v-model.trim="radar.siteUrl"
        class="rounded bg-gray-900 px-1 block w-full font-sans"
        spellcheck="false"
      />
      <button
        class="text-gray-500 text-sm hover:text-gray-300"
        @click="resetSite"
      >
        恢复默认地址
      </button>
    </div>

    <div class="border-t border-gray-700 pt-3 mb-4">
      <div class="mb-1">DeepSeek API key（「问 AI」用）</div>
      <input
        v-model.trim="radar.aiKey"
        :type="showKey ? 'text' : 'password'"
        class="rounded bg-gray-900 px-1 block w-full font-sans"
        placeholder="sk-……"
        spellcheck="false"
        autocomplete="off"
      />
      <ui-checkbox v-model="showKey" class="mt-1">显示 key</ui-checkbox>
      <div class="text-gray-500 text-sm mt-1">
        到 platform.deepseek.com 注册、充值后创建一个 key 填在这里。key
        只存在这台电脑上查价器的设置文件里。
      </div>
    </div>
    <div class="mb-4">
      <div class="mb-1">模型</div>
      <input
        v-model.trim="radar.aiModel"
        class="rounded bg-gray-900 px-1 block w-full font-sans"
        spellcheck="false"
      />
      <div class="text-gray-500 text-sm mt-1">
        默认 deepseek-flash：快、便宜，问一次大约不到 1 分钱。
      </div>
    </div>
    <div class="mb-4">
      <div class="mb-1">接口地址（一般不用改）</div>
      <input
        v-model.trim="radar.aiBaseUrl"
        class="rounded bg-gray-900 px-1 block w-full font-sans"
        spellcheck="false"
      />
    </div>
    <div class="text-gray-500 text-sm border border-gray-700 rounded p-2">
      点「问
      AI」时，会把这件物品的文字、雷达数据和查价窗口已经查到的挂单价格发给上面的接口；
      不点就什么都不发。不会为了问 AI 额外查交易站。
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, shallowRef } from "vue";
import UiCheckbox from "@/web/ui/UiCheckbox.vue";
import { configProp } from "@/web/settings/utils.js";
import { ensureRadarConfig, RADAR_DEFAULTS } from "./config";

export default defineComponent({
  name: "雷达和 AI",
  components: { UiCheckbox },
  props: configProp(),
  setup(props) {
    const radar = ensureRadarConfig(props.config);
    const showKey = shallowRef(false);
    return {
      radar,
      showKey,
      resetSite() {
        radar.siteUrl = RADAR_DEFAULTS.siteUrl;
      },
    };
  },
});
</script>
