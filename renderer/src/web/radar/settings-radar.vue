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

    <div class="border-t border-gray-700 pt-3 mb-4">
      <div class="mb-1">助手的语气</div>
      <div class="flex gap-x-4">
        <ui-radio v-model="radar.assistantTone" value="roast">吐槽</ui-radio>
        <ui-radio v-model="radar.assistantTone" value="plain">正经</ui-radio>
      </div>
    </div>
    <div class="mb-4">
      <div class="mb-1">玩游戏时显示</div>
      <div class="flex gap-x-4">
        <ui-radio v-model="radar.gameView" value="mini"
          >迷你版：大肥鱼和气泡</ui-radio
        >
        <ui-radio v-model="radar.gameView" value="full"
          >完整版：聊天窗口</ui-radio
        >
      </div>
      <div class="text-gray-500 text-sm mt-1">
        <template v-if="radar.gameView === 'mini'">
          平时只有大肥鱼待在画面一角，它说的话在气泡里显示几秒就消失。按
          {{ radar.assistantKey || "「和助手说话」的快捷键" }}
          弹出完整的聊天窗口打字，再按一次回到游戏、窗口收起；按
          {{ radar.assistantToggleKey || "「显示 / 收起」的快捷键" }}
          可以先把大肥鱼收起来。
        </template>
        <template v-else>
          回到游戏里聊天窗口也一直显示，对话都能看到；打游戏时它不挡鼠标，点击都落在游戏里。
          想打字就按「和助手说话」的快捷键，打完按 Enter 或者 Esc
          回到游戏。窗口的标题栏可以拖动，角上可以拉大小（先按
          {{ overlayKey }} 或者助手的快捷键，让浮窗到前面来）。
        </template>
      </div>
      <template v-if="radar.gameView === 'full'">
        <ui-checkbox v-model="radar.sendReturnsToGame" class="mt-2"
          >发完消息自动回到游戏</ui-checkbox
        >
        <div class="flex items-center gap-x-4 mt-2">
          <span>回到游戏后窗口背景</span>
          <ui-radio v-model="radar.assistantOpacity" :value="1"
            >不透明</ui-radio
          >
          <ui-radio v-model="radar.assistantOpacity" :value="0.85"
            >半透明</ui-radio
          >
          <ui-radio v-model="radar.assistantOpacity" :value="0.6"
            >更透明</ui-radio
          >
        </div>
      </template>
    </div>
    <div class="mb-4">
      <ui-checkbox v-model="radar.bubble"
        >聊天窗口没在画面上时，大肥鱼说的话显示在气泡里</ui-checkbox
      >
      <div v-if="radar.bubble" class="flex gap-x-4 mt-1 ml-6">
        <ui-radio v-model="radar.bubbleSeconds" :value="8">8 秒消失</ui-radio>
        <ui-radio v-model="radar.bubbleSeconds" :value="15">15 秒消失</ui-radio>
        <ui-radio v-model="radar.bubbleSeconds" :value="30">30 秒消失</ui-radio>
        <ui-radio v-model="radar.bubbleSeconds" :value="0">一直显示</ui-radio>
      </div>
      <div class="text-gray-500 text-sm mt-1">
        气泡里只放每次回答最关键的那一句（第一句结论），长句会多留一会儿；你用语音说的话也会显示一下。
        浮窗在前面时，气泡可以按住拖到别处，点一下打开完整的聊天窗口。
      </div>
    </div>
    <div class="mb-4">
      <ui-checkbox v-model="radar.mascot">在游戏画面上显示大肥鱼</ui-checkbox>
      <div v-if="radar.mascot" class="flex items-center gap-x-2 mt-1 ml-6">
        <span>大小</span>
        <input
          v-model.number="radar.mascotSize"
          type="range"
          :min="mascotMin"
          :max="mascotMax"
          step="8"
          class="w-48"
        />
        <span class="text-gray-400 w-16">{{ radar.mascotSize }} 像素</span>
      </div>
      <div class="text-gray-500 text-sm mt-1">
        助手窗口开着时，大肥鱼待在窗口旁边；收起时，待在气泡那里。平时一动不动，只会眨眼；
        在查东西、说话、听你说话、盯货来了好东西时会换表情。浮窗在前面时可以点它（会像皮球一样弹一下，点太快会晕），
        在它身上滚鼠标滚轮也能调大小。打游戏时浮窗不接鼠标，点不到它。
      </div>
    </div>

    <div class="border-t border-gray-700 pt-3 mb-4">
      <div class="mb-1 font-bold">大肥鱼的声音</div>
      <ui-checkbox v-model="radar.readAloud"
        >念出每次回答里最关键的那一句</ui-checkbox
      >
      <ui-checkbox v-model="radar.voice" class="mt-1"
        >大肥鱼会说话（被点、盯到好货、没听清的时候说一句）</ui-checkbox
      >
      <div class="flex items-center gap-x-2 mt-2">
        <span>音量</span>
        <input
          v-model.number="radar.voiceVolume"
          type="range"
          min="0"
          max="1"
          step="0.05"
          class="w-48"
        />
        <span class="text-gray-400"
          >{{ Math.round(radar.voiceVolume * 100) }}%</span
        >
      </div>
      <div class="flex items-start gap-x-2 mt-2">
        <button
          class="px-2 py-0.5 rounded bg-gray-700 hover:bg-gray-600 shrink-0"
          :disabled="sayTest.busy"
          @click="testSay"
        >
          {{ sayTest.busy ? "在念…" : "念一句试试" }}
        </button>
        <span class="text-sm" :class="sayTest.tone">{{ sayTest.text }}</span>
      </div>
      <div class="text-gray-500 text-sm mt-1">
        只念一句结论，不念全文。声音在这台电脑上现念（第一次要等一两秒），用的是大肥鱼自己的固定声音，不联网。
      </div>
    </div>
    <div class="mb-4">
      <div class="mb-1">按住说话（语音输入）的键</div>
      <div class="flex items-center gap-x-2">
        <select
          :value="talkChoice"
          class="p-1 rounded bg-gray-700"
          @change="pickTalkKey(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="c of talkChoices" :key="c.key" :value="c.key">
            {{ c.label }}
          </option>
          <option value="custom">自己按一个键……</option>
          <option value="">不用语音输入</option>
        </select>
        <button
          v-if="talkChoice === 'custom'"
          class="px-2 py-1 rounded bg-gray-900 border border-gray-600 min-w-24"
          :class="capturing && 'border-yellow-400 text-yellow-300'"
          @click="startCapture"
          @keydown.prevent="onCaptureKey"
          @mousedown="onCaptureMouse"
          @contextmenu.prevent
        >
          {{ capturing ? "按下想用的键……" : talkLabel }}
        </button>
      </div>
      <div class="text-gray-500 text-sm mt-1">
        在游戏里按住这个键说话，松开就发；只按一下也行，说完停一下自动发。说短一点就好，比如「这件值多少」「最近什么在涨」。
        录音只在按键以后才开，在这台电脑上认成文字，不上传。这个键游戏也会收到，选一个游戏里没用到的（默认的
        ` 键在《流放之路2》里默认没有用到）。
      </div>
    </div>
    <div class="mb-4">
      <div>市集插件（浏览器里的大肥鱼）</div>
      <div class="ml-6 mt-1" :class="pluginToneClass">
        {{ pluginLine.text }}
      </div>
      <div class="text-gray-500 text-sm mt-1">
        插件在交易站和雷达网站上放一个聊天窗口（点浏览器工具栏上的插件图标，还能在侧边栏打开），和这里是同一段对话：
        在哪边说都行，回答两边都看得到。插件只连这台电脑上的查价器（端口
        41427），不连别的地方。
      </div>
    </div>
    <div class="mb-4">
      <div>盯货：实时搜索来了新货，攒一会儿再一起交给助手判断</div>
      <div class="flex gap-x-4 mt-1 ml-6">
        <ui-radio v-model="radar.watchReviewSeconds" :value="30"
          >30 秒</ui-radio
        >
        <ui-radio v-model="radar.watchReviewSeconds" :value="90"
          >1 分半</ui-radio
        >
        <ui-radio v-model="radar.watchReviewSeconds" :value="300"
          >5 分钟</ui-radio
        >
      </div>
      <div class="text-gray-500 text-sm mt-1">
        在交易站上点市集插件的「让大肥鱼盯着」，那个页面就变成交易站自己的实时搜索。新货来了插件交给助手，值得看的才提醒你。
        攒得越久越省钱，一次来很多件时会马上判断。
      </div>
    </div>
    <div class="border-t border-gray-700 pt-3 mb-4">
      <div class="flex items-center gap-x-4 mb-1">
        <span class="font-bold"
          >定时任务（{{ tasks.length }}/{{ maxTasks }}）</span
        >
        <ui-checkbox :model-value="paused" @update:model-value="setPaused"
          >全部暂停</ui-checkbox
        >
      </div>
      <div class="text-gray-500 text-sm mb-2">
        大肥鱼按时做的事：陪玩时看一眼游戏画面、定时看雷达、到点提醒。也可以直接跟它说，比如「每
        5
        分钟看看我打得怎么样」「每小时看一眼雷达」「半小时后提醒我去看拍卖」。在这里改是马上生效的。
      </div>
      <div class="flex items-center gap-x-2 text-sm mb-2">
        <span>今天花了 {{ spentText }} · 每天最多</span>
        <select
          class="rounded bg-gray-900 px-1"
          :value="budget"
          @change="setBudget(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="b of budgetChoices" :key="b.value" :value="b.value">
            {{ b.label }}
          </option>
        </select>
        <span class="text-gray-500">（只算看屏幕和看雷达，提醒不花钱）</span>
      </div>
      <div v-if="!tasks.length" class="text-gray-500 text-sm">
        还没有定时任务。
      </div>
      <div v-for="t of tasks" :key="t.id" class="py-1 border-b border-gray-800">
        <div class="flex items-center gap-x-2">
          <ui-checkbox
            :model-value="t.enabled"
            @update:model-value="(v: boolean) => toggleTask(t.id, v)"
            >{{ describeTask(t) }}</ui-checkbox
          >
          <span class="flex-1"></span>
          <button
            class="text-gray-400 hover:text-white text-sm shrink-0"
            @click="editTask(t)"
          >
            改
          </button>
          <button
            class="text-gray-400 hover:text-white text-sm shrink-0"
            :disabled="running != null"
            title="马上跑一次看看（不管时间和条件）"
            @click="tryTask(t.id)"
          >
            {{ running === t.id ? "在跑…" : "试一下" }}
          </button>
          <button
            class="text-gray-500 hover:text-red-400 shrink-0"
            title="删掉这个任务"
            @click="removeTask(t.id)"
          >
            <i class="fas fa-times"></i>
          </button>
        </div>
        <div class="text-gray-500 text-sm ml-6">
          {{ kindLabel[t.kind] }} · 交代：{{ t.note || "没写"
          }}{{ t.by === "fish" ? " · 大肥鱼替你建的" : "" }}
        </div>
        <div class="text-gray-500 text-sm ml-6">
          上次：{{ lastText(t) }} · 下次：{{ nextText(t) }}
        </div>
      </div>
      <div class="flex gap-x-2 mt-2">
        <button
          v-for="k of kinds"
          :key="k"
          class="px-2 rounded bg-gray-700 hover:bg-gray-600"
          :disabled="tasks.length >= maxTasks"
          @click="newTask(k)"
        >
          + {{ kindLabel[k] }}
        </button>
      </div>
      <div v-if="form" class="mt-2 p-2 border border-gray-700 rounded">
        <div class="font-bold mb-1">
          {{ form.id ? "改" : "加" }}：{{ kindLabel[form.kind] }}
        </div>
        <div v-if="form.kind === 'glance'" class="text-yellow-300 text-sm mb-2">
          每隔几分钟截一张游戏画面（只截游戏窗口，游戏不在最前面就不截），用低清晰度发给
          DeepSeek，大肥鱼有话才说一句；画面和上次差不多就不问
          AI。只是截图，不往游戏里按键、不点游戏； 但这是自动截图，GGG
          没说过这种做法一定没问题，开不开你自己决定。
        </div>
        <div class="flex items-center gap-x-2 mb-1">
          <span class="w-16 shrink-0">名字</span>
          <input
            v-model="form.name"
            class="rounded bg-gray-900 px-1 flex-1 font-sans"
            maxlength="20"
            :placeholder="kindLabel[form.kind]"
          />
        </div>
        <div class="flex items-center gap-x-2 mb-1">
          <span class="w-16 shrink-0">什么时候</span>
          <ui-radio v-model="form.whenType" value="every">每隔</ui-radio>
          <input
            v-model.number="form.minutes"
            type="number"
            class="rounded bg-gray-900 px-1 w-16"
            :min="minMinutes[form.kind]"
            max="1440"
            @focus="form.whenType = 'every'"
          />
          <span>分钟</span>
        </div>
        <div
          v-if="form.kind !== 'glance'"
          class="flex items-center gap-x-2 mb-1 ml-[4.5rem]"
        >
          <ui-radio v-model="form.whenType" value="daily">每天</ui-radio>
          <ui-radio v-model="form.whenType" value="once">只一次</ui-radio>
          <input
            v-model="form.time"
            type="time"
            class="rounded bg-gray-900 px-1"
            @focus="form.whenType === 'every' && (form.whenType = 'once')"
          />
        </div>
        <div class="flex items-center gap-x-4 mb-1 ml-[4.5rem]">
          <ui-checkbox
            :model-value="form.kind === 'glance' || form.onlyInGame"
            @update:model-value="(v: boolean) => form && (form.onlyInGame = v)"
            >只在玩游戏时</ui-checkbox
          >
          <ui-checkbox v-model="form.useHours">只在</ui-checkbox>
          <input
            v-model="form.from"
            type="time"
            class="rounded bg-gray-900 px-1"
            @focus="form.useHours = true"
          />
          <span>到</span>
          <input
            v-model="form.to"
            type="time"
            class="rounded bg-gray-900 px-1"
            @focus="form.useHours = true"
          />
        </div>
        <div class="flex items-start gap-x-2 mb-1">
          <span class="w-16 shrink-0">交代的话</span>
          <textarea
            v-model="form.note"
            rows="2"
            class="rounded bg-gray-900 px-1 flex-1 font-sans resize-none"
            maxlength="200"
            :placeholder="notePlaceholder[form.kind]"
          ></textarea>
        </div>
        <div class="flex items-center gap-x-4 mb-1 ml-[4.5rem]">
          <ui-checkbox v-model="form.speak"
            >说出来（大肥鱼念出那一句）</ui-checkbox
          >
        </div>
        <div class="text-gray-500 text-sm mb-2 ml-[4.5rem]">
          花钱：{{ formCost }}
        </div>
        <div class="flex gap-x-2 ml-[4.5rem]">
          <button
            class="px-2 rounded bg-gray-700 hover:bg-gray-600"
            @click="saveForm"
          >
            保存
          </button>
          <button class="px-2 rounded hover:bg-gray-700" @click="form = null">
            算了
          </button>
        </div>
        <div v-if="formError" class="text-red-400 text-sm mt-1">
          {{ formError }}
        </div>
      </div>
    </div>
    <div class="border-t border-gray-700 pt-3 mb-4">
      <div class="mb-1 font-bold">
        大肥鱼的记事本（{{ notes.length }}/{{ maxNotes }}）
      </div>
      <div class="text-gray-500 text-sm mb-2">
        大肥鱼自己记下的关于你的事，只记《流放之路2》相关的（你玩的
        BD、想要的装备、预算、在囤的东西……），
        每次跟它说话都会带上。在这里删、加都是马上生效的，只存在这台电脑上。
      </div>
      <div v-if="!notes.length" class="text-gray-500 text-sm">
        还没记任何事。跟大肥鱼聊聊你在玩的 BD、想要的装备，它会自己记下来。
      </div>
      <div
        v-for="n of notes"
        :key="n.id"
        class="flex items-start gap-x-2 py-0.5"
      >
        <span class="text-gray-500 w-8 shrink-0">#{{ n.id }}</span>
        <span class="flex-1">{{ n.text }}</span>
        <span class="text-gray-500 text-sm shrink-0">{{ noteDay(n.at) }}</span>
        <button
          class="text-gray-500 hover:text-red-400 shrink-0"
          title="删掉这条"
          @click="deleteNote(n.id)"
        >
          <i class="fas fa-times"></i>
        </button>
      </div>
      <div class="flex gap-x-2 mt-2">
        <input
          v-model.trim="newNote"
          class="rounded bg-gray-900 px-1 flex-1 font-sans"
          :maxlength="maxNoteChars"
          placeholder="自己加一条，比如：在玩游侠毒雨，主要缺抗性"
          @keydown.enter="addNote"
        />
        <button
          class="px-2 rounded bg-gray-700 hover:bg-gray-600"
          :disabled="!newNote"
          @click="addNote"
        >
          记下
        </button>
      </div>
      <div v-if="noteError" class="text-red-400 text-sm mt-1">
        {{ noteError }}
      </div>
      <button
        v-if="notes.length"
        class="text-gray-500 text-sm hover:text-red-400 mt-1"
        @click="clearNotes"
      >
        {{ confirmClear ? "再点一下，确认全部清空" : "全部清空" }}
      </button>
    </div>
    <div class="mb-4">
      <div class="mb-1">前面聊过的（摘要）</div>
      <div class="text-sm" :class="summary ? 'text-gray-300' : 'text-gray-500'">
        {{
          summary ||
          "还没有。聊到 8 轮以上，大肥鱼会把前面的对话压成一小段，重启查价器也接得上。"
        }}
      </div>
      <button
        v-if="summary"
        class="text-gray-500 text-sm hover:text-red-400 mt-1"
        @click="clearSummary"
      >
        清空摘要
      </button>
    </div>
    <div class="mb-4 flex flex-col gap-y-2">
      <div class="flex items-center gap-x-2">
        <hotkey-input v-model="radar.assistantKey" class="w-40" />
        <span>和助手说话：打开助手、光标放进输入框；再按一次回到游戏</span>
      </div>
      <div class="flex items-center gap-x-2">
        <hotkey-input v-model="radar.assistantToggleKey" class="w-40" />
        <span>显示 / 收起助手窗口（不打断游戏操作）</span>
      </div>
      <div class="flex items-center gap-x-2">
        <hotkey-input v-model="radar.screenshotKey" class="w-40" />
        <span>截一张游戏画面交给助手</span>
      </div>
      <div class="text-gray-500 text-sm">
        点输入框后按想用的组合键；按退格键是不用快捷键。快捷键只切换助手窗口，不会往游戏里按任何键。
        截图只在你按这个键、或者让大肥鱼「看看」时截一次（你自己加了定时任务「陪玩看屏幕」才会每隔几分钟截一次），
        只截游戏窗口，游戏不在最前面就不截，截的时候助手窗口不会被截进去；
        游戏要用「窗口化全屏」或窗口模式，独占全屏会截出黑屏。截图只能在 Windows
        上用。
      </div>
    </div>

    <div class="text-gray-500 text-sm border border-gray-700 rounded p-2">
      点「问
      AI」、「发给助手」或者在助手里发消息时，会把这件物品的文字、雷达数据、查价窗口已经查到的挂单，
      以及你发的截图和文字发给上面的接口；助手还会按需读雷达网站的公开数据。不点就什么都不发
      （你自己加的定时任务除外：陪玩看屏幕会发截图，看雷达会发雷达数据），也不会为了问
      AI 额外查交易站。
    </div>
  </div>
</template>

<script lang="ts">
import { computed, defineComponent, ref, shallowRef } from "vue";
import { useNow } from "@vueuse/core";
import {
  clearMemory,
  deleteMemory,
  chatSummary,
  MAX_NOTE_CHARS,
  MAX_NOTES,
  memoryNotes,
  saveMemory,
  setChatSummary,
} from "@/web/assistant/memory";
import {
  costNote,
  deleteTask,
  describeTask,
  fmtHHMM,
  KIND_LABEL,
  MAX_TASKS,
  MIN_MINUTES,
  nextRun,
  parseHours,
  saveTask,
  scheduleTasks,
  setScheduleBudget,
  setSchedulesPaused,
  setTaskEnabled,
  spentToday,
  useSchedule,
  type ScheduleKind,
  type ScheduleTask,
  type ScheduleWhen,
} from "@/web/assistant/schedule";
import { fmtYuan } from "@/web/assistant/cost";
import { useVoice, VOICE_NOT_INSTALLED } from "@/web/assistant/voice";
import {
  TALK_KEY_CHOICES,
  talkKeyFromCode,
  talkKeyFromMouse,
  talkKeyLabel,
} from "@/web/assistant/talk-key";
import UiCheckbox from "@/web/ui/UiCheckbox.vue";
import UiRadio from "@/web/ui/UiRadio.vue";
import HotkeyInput from "@/web/settings/HotkeyInput.vue";
import { configProp } from "@/web/settings/utils.js";
import {
  ensureRadarConfig,
  MASCOT_MAX,
  MASCOT_MIN,
  RADAR_DEFAULTS,
  radarConfig,
} from "./config";
import { bridgeStatusLine, useBridgeStatus } from "./bridge-status";

/** 设置页上编辑一个定时任务时的表单 */
interface TaskForm {
  id: number | null;
  kind: ScheduleKind;
  name: string;
  whenType: "every" | "daily" | "once";
  minutes: number;
  /** 每天几点 / 只一次的那个时间（HH:MM） */
  time: string;
  onlyInGame: boolean;
  useHours: boolean;
  from: string;
  to: string;
  note: string;
  speak: boolean;
}

const NOTE_PLACEHOLDER: Record<ScheduleKind, string> = {
  glance: "可以不写。比如：看到我掉好东西就夸，血少了提醒我",
  radar: "比如：我囤的东西有大涨大跌就告诉我",
  remind: "要提醒什么，比如：该去看拍卖了",
};

/** 「11月27日 23:00」 */
function shortTime(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${fmtHHMM(d.getHours() * 60 + d.getMinutes())}`;
}

const TONE_CLASS = {
  ok: "text-green-400",
  warn: "text-yellow-400",
  bad: "text-red-400",
  idle: "text-gray-400",
} as const;

export default defineComponent({
  name: "雷达和 AI",
  components: { UiCheckbox, UiRadio, HotkeyInput },
  props: configProp(),
  setup(props) {
    const radar = ensureRadarConfig(props.config);
    const showKey = shallowRef(false);

    // 说话键：下拉框里选，或者「自己按一个键」再按想用的键 / 鼠标侧键
    const custom = shallowRef(false);
    const capturing = shallowRef(false);
    const talkChoice = computed(() => {
      if (!radar.talkKey) return "";
      if (custom.value) return "custom";
      return TALK_KEY_CHOICES.some((c) => c.key === radar.talkKey)
        ? radar.talkKey
        : "custom";
    });
    function pickTalkKey(v: string) {
      custom.value = v === "custom";
      capturing.value = v === "custom";
      if (v !== "custom") radar.talkKey = v || null;
    }
    function onCaptureKey(e: KeyboardEvent) {
      if (!capturing.value) return;
      if (e.code === "Escape") {
        capturing.value = false;
        return;
      }
      const k = talkKeyFromCode(e.code);
      if (k) {
        radar.talkKey = k;
        capturing.value = false;
      }
    }
    function onCaptureMouse(e: MouseEvent) {
      if (!capturing.value) return;
      const k = talkKeyFromMouse(e.button);
      if (k) {
        e.preventDefault();
        radar.talkKey = k;
        capturing.value = false;
      }
    }

    // 市集插件连着没有
    const bridge = useBridgeStatus();
    const now = useNow({ interval: 10_000 });
    const pluginLine = computed(() =>
      bridgeStatusLine(bridge.value, now.value.getTime()),
    );

    // 定时任务：和记事本一样直接改现在用的设置，马上生效
    const schedule = useSchedule();
    const tasks = computed(() => scheduleTasks());
    const paused = computed(() => radarConfig().schedulesPaused);
    const budget = computed(() => radarConfig().scheduleBudgetYuan);
    const form = ref<TaskForm | null>(null);
    const formError = shallowRef("");

    function newTask(kind: ScheduleKind) {
      const soon = new Date(Date.now() + 30 * 60_000);
      form.value = {
        id: null,
        kind,
        name: "",
        whenType: kind === "remind" ? "once" : "every",
        minutes: kind === "glance" ? 5 : kind === "radar" ? 60 : 30,
        time: fmtHHMM(soon.getHours() * 60 + soon.getMinutes()),
        onlyInGame: kind === "glance",
        useHours: false,
        from: "20:00",
        to: "02:00",
        note: "",
        speak: true,
      };
      formError.value = "";
    }

    function editTask(t: ScheduleTask) {
      const w = t.when;
      const hours = parseHours(t.hours);
      const at =
        w.type === "once" ? new Date(w.at) : new Date(Date.now() + 30 * 60_000);
      form.value = {
        id: t.id,
        kind: t.kind,
        name: t.name,
        whenType: w.type,
        minutes: w.type === "every" ? w.minutes : MIN_MINUTES[t.kind],
        time:
          w.type === "daily"
            ? w.time
            : fmtHHMM(at.getHours() * 60 + at.getMinutes()),
        onlyInGame: t.onlyInGame,
        useHours: !!hours,
        from: hours ? fmtHHMM(hours.from) : "20:00",
        to: hours ? fmtHHMM(hours.to) : "02:00",
        note: t.note,
        speak: t.speak,
      };
      formError.value = "";
    }

    function formWhen(f: TaskForm): ScheduleWhen {
      if (f.whenType === "every") return { type: "every", minutes: f.minutes };
      if (f.whenType === "daily") return { type: "daily", time: f.time };
      return { type: "once", at: Date.now() };
    }

    function saveForm() {
      const f = form.value;
      if (!f) return;
      const r = saveTask(
        {
          id: f.id,
          kind: f.kind,
          name: f.name,
          every_minutes: f.whenType === "every" ? f.minutes : null,
          daily_at: f.whenType === "daily" ? f.time : null,
          once_at: f.whenType === "once" ? f.time : null,
          note: f.note,
          only_in_game: f.onlyInGame,
          hours: f.useHours ? `${f.from}-${f.to}` : "",
          speak: f.speak,
        },
        "player",
      );
      if (r.ok) {
        form.value = null;
        formError.value = "";
      } else {
        formError.value = r.error;
      }
    }

    // 记事本和摘要：直接改现在用的设置（不是设置页的副本），删、加马上生效
    // 「念一句试试」：玩家说没声音时，在这里看是念不出来（原因）还是念了但放不出声
    const sayTest = shallowRef({ busy: false, text: "", tone: "" });
    async function testSay() {
      sayTest.value = {
        busy: true,
        text: "第一次要先加载模型，可能要等十几秒……",
        tone: "text-gray-400",
      };
      const r = await useVoice().say("我是大肥鱼，听得到我说话吗？");
      if (!r) {
        sayTest.value = {
          busy: false,
          text: "被别的声音打断了，再试一次",
          tone: "text-gray-400",
        };
      } else if (r.ok) {
        sayTest.value = {
          busy: false,
          text: `念好了（等了 ${(r.ms / 1000).toFixed(1)} 秒）。没听到的话，看看上面的音量和 Windows 的声音输出设备`,
          tone: "text-green-400",
        };
      } else if (r.error.startsWith(VOICE_NOT_INSTALLED)) {
        sayTest.value = {
          busy: false,
          text: "没找到大肥鱼语音包：免安装版要把「大肥鱼语音包」文件夹放在 exe 旁边，再重新打开查价器",
          tone: "text-yellow-400",
        };
      } else {
        sayTest.value = {
          busy: false,
          text: `念不出来：${r.error}（设置左边的「調試」里有详细记录）`,
          tone: "text-red-400",
        };
      }
    }

    const newNote = shallowRef("");
    const noteError = shallowRef("");
    const confirmClear = shallowRef(false);
    function addNote() {
      if (!newNote.value) return;
      const r = saveMemory(newNote.value);
      noteError.value = r.ok ? "" : r.error;
      if (r.ok) newNote.value = "";
    }
    function clearNotes() {
      if (!confirmClear.value) {
        confirmClear.value = true;
        setTimeout(() => {
          confirmClear.value = false;
        }, 4000);
        return;
      }
      confirmClear.value = false;
      clearMemory();
    }

    return {
      radar,
      sayTest,
      testSay,
      showKey,
      tasks,
      paused,
      budget,
      form,
      formError,
      running: schedule.running,
      maxTasks: MAX_TASKS,
      minMinutes: MIN_MINUTES,
      kindLabel: KIND_LABEL,
      kinds: ["glance", "radar", "remind"] as ScheduleKind[],
      notePlaceholder: NOTE_PLACEHOLDER,
      budgetChoices: [
        { value: 0.2, label: "2 角" },
        { value: 0.5, label: "5 角" },
        { value: 1, label: "1 元" },
        { value: 2, label: "2 元" },
        { value: 0, label: "不限" },
      ],
      spentText: computed(() => fmtYuan(spentToday(now.value.getTime()))),
      formCost: computed(() =>
        form.value
          ? costNote({ kind: form.value.kind, when: formWhen(form.value) })
          : "",
      ),
      describeTask,
      newTask,
      editTask,
      saveForm,
      setPaused: (v: boolean) => setSchedulesPaused(v),
      setBudget: (v: string) => setScheduleBudget(Number(v)),
      toggleTask: (id: number, v: boolean) => setTaskEnabled(id, v),
      removeTask: (id: number) => {
        deleteTask(id);
        if (form.value?.id === id) form.value = null;
      },
      tryTask: (id: number) => {
        schedule.runNow(id).catch(() => {});
      },
      lastText: (t: ScheduleTask) =>
        t.lastRun
          ? `${shortTime(t.lastRun)} ${t.lastResult}`
          : t.lastResult || "还没跑过",
      nextText: (t: ScheduleTask) => {
        if (!t.enabled) return "关着";
        if (paused.value) return "全部暂停中";
        const next = nextRun(t);
        return next ? shortTime(Math.max(next, now.value.getTime())) : "不跑";
      },
      pluginLine,
      pluginToneClass: computed(() => TONE_CLASS[pluginLine.value.tone]),
      notes: computed(() => memoryNotes()),
      summary: computed(() => chatSummary()),
      maxNotes: MAX_NOTES,
      maxNoteChars: MAX_NOTE_CHARS,
      newNote,
      noteError,
      confirmClear,
      addNote,
      deleteNote: (id: number) => deleteMemory(id),
      clearNotes,
      clearSummary: () => setChatSummary(""),
      noteDay: (at: number) => {
        const d = new Date(at);
        return `${d.getMonth() + 1}月${d.getDate()}日`;
      },
      mascotMin: MASCOT_MIN,
      mascotMax: MASCOT_MAX,
      talkChoices: TALK_KEY_CHOICES,
      talkChoice,
      talkLabel: computed(() => talkKeyLabel(radar.talkKey)),
      capturing,
      pickTalkKey,
      startCapture() {
        capturing.value = true;
      },
      onCaptureKey,
      onCaptureMouse,
      overlayKey: computed(() => props.config.overlayKey),
      resetSite() {
        radar.siteUrl = RADAR_DEFAULTS.siteUrl;
      },
    };
  },
});
</script>
