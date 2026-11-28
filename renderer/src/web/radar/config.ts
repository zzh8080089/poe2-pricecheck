// 雷达版加的设置：雷达网站地址、DeepSeek 的 key 和模型、助手的快捷键和语气。
// 和查价器其他设置存在同一个设置文件里（只在这台电脑上，不会上传）。
// 没有写进原版的设置升级流程：缺的项一律用默认值补上（见 defaults.ts），这样以后合并原版的更新不容易冲突。
import { AppConfig, type Config } from "@/web/Config";
import {
  upgradeRadarConfig,
  withRadarDefaults,
  type RadarConfig,
} from "./defaults";

export {
  RADAR_DEFAULTS,
  MASCOT_MAX,
  MASCOT_MIN,
  upgradeRadarConfig,
  type MemoryNote,
  type RadarConfig,
} from "./defaults";

/** 读设置（缺的项用默认值）。不改动设置本身，可以放心在 computed 里用。 */
export function radarConfig(config: Config = AppConfig()): RadarConfig {
  return withRadarDefaults(config.radar);
}

/** 设置页用：确保设置里有完整的 radar 这一项，然后直接改它的字段。 */
export function ensureRadarConfig(config: Config): RadarConfig {
  upgradeRadarConfig(config.radar);
  config.radar = withRadarDefaults(config.radar);
  return config.radar;
}

/** 去掉地址末尾的斜杠。 */
export function trimUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}
