// 从雷达网站读传奇装备的数据，所有查价窗口共用一份。
// 只在查价时才读（和原版读 poe.ninja 价格的做法一样），最多半小时读一次；
// 读不到就过 3 分钟再试，不会一直刷。读的是我们自己网站上的静态文件，不碰交易站。
import { shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { useLeagues } from "@/web/background/Leagues";
import { radarConfig, trimUrl } from "./config";
import {
  indexGear,
  type GearFile,
  type GearIndex,
  type StatusFile,
} from "./radar-data";

const FRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 3 * 60 * 1000;

export interface RadarSnapshot {
  site: string;
  league: string;
  /** null = 雷达没有统计这个赛季（比如标准模式、私人赛季） */
  index: GearIndex | null;
  /** 雷达最近一次采集的时间（秒） */
  latestTs: number | null;
}

export const useRadar = createGlobalState(() => {
  const leagues = useLeagues();
  const data = shallowRef<RadarSnapshot | null>(null);
  const error = shallowRef<string | null>(null);
  const loading = shallowRef(false);

  let loadedAt = 0;
  let failed: { key: string; at: number } | null = null;
  let running: { key: string; controller: AbortController } | null = null;

  function wanted() {
    const cfg = radarConfig();
    const site = trimUrl(cfg.siteUrl);
    const league = leagues.selectedId.value;
    return {
      enabled: cfg.enabled && Boolean(site) && Boolean(league),
      site,
      league: league ?? "",
      key: `${site}|${league ?? ""}`,
    };
  }

  async function load() {
    const { enabled, site, league, key } = wanted();
    if (!enabled) return;
    running?.controller.abort();
    const controller = new AbortController();
    running = { key, controller };
    loading.value = true;
    try {
      const status = await getJSON<StatusFile>(
        `${site}/data/status.json`,
        controller.signal,
      );
      const entry = status.leagues?.find((l) => l.league === league);
      if (!entry) {
        data.value = { site, league, index: null, latestTs: null };
      } else {
        const version = String(status.generated_at ?? entry.latest_ts ?? "");
        const gear = await getJSON<GearFile>(
          `${site}/data/${encodeURIComponent(entry.slug)}/gear.json?v=${encodeURIComponent(version)}`,
          controller.signal,
        );
        data.value = {
          site,
          league,
          index: indexGear(gear.items ?? []),
          latestTs: gear.latest_ts ?? entry.latest_ts ?? null,
        };
      }
      error.value = null;
      failed = null;
      loadedAt = Date.now();
    } catch (e) {
      if (controller.signal.aborted) return;
      error.value = describeError(e);
      failed = { key, at: Date.now() };
    } finally {
      if (running?.controller === controller) {
        running = null;
        loading.value = false;
      }
    }
  }

  /** 查价时调用：手上的数据不是这个赛季 / 这个网站的，或者超过半小时了，就重新读。 */
  function ensureFresh() {
    const { enabled, site, league, key } = wanted();
    if (!enabled) return;
    if (running?.key === key) return;
    const current = data.value;
    const upToDate =
      current != null &&
      current.site === site &&
      current.league === league &&
      Date.now() - loadedAt < FRESH_MS;
    if (upToDate) return;
    if (failed?.key === key && Date.now() - failed.at < RETRY_MS) return;
    load(); // load() 自己处理所有错误，不会抛出
  }

  return { data, error, loading, ensureFresh, reload: load };
});

async function getJSON<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-cache" });
  if (!res.ok) throw new Error(`雷达网站返回 ${res.status}`);
  return (await res.json()) as T;
}

function describeError(e: unknown): string {
  if (e instanceof TypeError) return "连不上雷达网站";
  if (e instanceof SyntaxError) return "雷达网站返回的不是数据";
  return (e as Error)?.message || String(e);
}
