// 雷达版加的设置：雷达网站地址、DeepSeek 的 key 和模型。
// 和查价器其他设置存在同一个设置文件里（只在这台电脑上，不会上传）。
// 没有写进原版的设置升级流程：缺的项一律用下面的默认值补上，这样以后合并原版的更新不容易冲突。
import { AppConfig, type Config } from "@/web/Config";

export interface RadarConfig {
  /** 查价窗口里显示雷达结论 */
  enabled: boolean;
  /** 雷达网站地址（数据从 <地址>/data/... 读） */
  siteUrl: string;
  /** 玩家自己的 DeepSeek API key；空 = 不能「问 AI」 */
  aiKey: string;
  /** 模型名 */
  aiModel: string;
  /** 接口地址（OpenAI 格式，后面接 /chat/completions） */
  aiBaseUrl: string;
}

export const RADAR_DEFAULTS: Readonly<RadarConfig> = Object.freeze({
  enabled: true,
  siteUrl: "https://www.poe2-radar.abrdns.com",
  aiKey: "",
  aiModel: "deepseek-flash",
  aiBaseUrl: "https://api.deepseek.com",
});

/** 读设置（缺的项用默认值）。不改动设置本身，可以放心在 computed 里用。 */
export function radarConfig(config: Config = AppConfig()): RadarConfig {
  return { ...RADAR_DEFAULTS, ...(config.radar ?? {}) };
}

/** 设置页用：确保设置里有完整的 radar 这一项，然后直接改它的字段。 */
export function ensureRadarConfig(config: Config): RadarConfig {
  config.radar = { ...RADAR_DEFAULTS, ...(config.radar ?? {}) };
  return config.radar;
}

/** 去掉地址末尾的斜杠。 */
export function trimUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}
