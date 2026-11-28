// 助手查雷达网站用的读取函数：只读我们自己网站上的公开静态文件，不碰交易站。
// 同一个文件 15 分钟内只读一次（雷达 1～2 小时才更新一次，没必要每句话都重新下载）。
import { radarConfig, trimUrl } from "@/web/radar/config";
import type { StatusFile } from "@/web/radar/radar-data";
import { itemFile } from "./shape";

const TTL_MS = 15 * 60 * 1000;

/** 工具出错时给 AI 看的说明（AI 会照着告诉玩家）。 */
export class ToolError extends Error {}

interface CacheEntry {
  at: number;
  data: Promise<unknown>;
}
const cache = new Map<string, CacheEntry>();

/** 测试用。 */
export function clearRadarCache() {
  cache.clear();
}

async function fetchJSON<T>(url: string, signal?: AbortSignal): Promise<T> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data as Promise<T>;
  const data = (async () => {
    let res: Response;
    try {
      res = await fetch(url, { signal, cache: "no-cache" });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new ToolError("连不上雷达网站");
    }
    if (res.status === 404) throw new ToolError("雷达网站上没有这份数据");
    if (!res.ok) throw new ToolError(`雷达网站返回 ${res.status}`);
    try {
      return (await res.json()) as T;
    } catch {
      throw new ToolError("雷达网站返回的不是数据");
    }
  })();
  cache.set(url, { at: Date.now(), data });
  data.catch(() => {
    // 失败的结果不缓存，下次再试
    if (cache.get(url)?.data === data) cache.delete(url);
  });
  return data;
}

export interface RadarLeague {
  site: string;
  league: string;
  slug: string;
  version: string;
}

/** 查价器选的赛季 → 雷达网站上的文件夹。 */
export async function resolveLeague(
  league: string | undefined,
  signal?: AbortSignal,
): Promise<RadarLeague> {
  const cfg = radarConfig();
  const site = trimUrl(cfg.siteUrl);
  if (!site) throw new ToolError("设置里没有填雷达网站地址");
  if (!league) throw new ToolError("查价器还没选赛季");
  const status = await fetchJSON<StatusFile>(
    `${site}/data/status.json`,
    signal,
  );
  const entry = status.leagues?.find((l) => l.league === league);
  if (!entry) {
    const tracked = (status.leagues ?? []).map((l) => l.league).join("、");
    throw new ToolError(
      `雷达没有统计「${league}」这个赛季${tracked ? `（只统计了：${tracked}）` : ""}`,
    );
  }
  return {
    site,
    league,
    slug: entry.slug,
    version: String(status.generated_at ?? entry.latest_ts ?? ""),
  };
}

/** 读赛季文件夹里的一份文件，比如 market-24h.json、gear.json。 */
export function radarFile<T>(
  lg: RadarLeague,
  rel: string,
  signal?: AbortSignal,
): Promise<T> {
  const url = `${lg.site}/data/${encodeURIComponent(lg.slug)}/${rel}?v=${encodeURIComponent(lg.version)}`;
  return fetchJSON<T>(url, signal);
}

/** 单件物品的数据文件。 */
export function radarItem<T>(
  lg: RadarLeague,
  key: string,
  signal?: AbortSignal,
): Promise<T> {
  const path = itemFile(key).split("/").map(encodeURIComponent).join("/");
  return radarFile<T>(lg, `item/${path}.json`, signal);
}
