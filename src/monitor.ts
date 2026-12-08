import { apiBus } from './apiBus';
import {
  DEFAULT_FOLLOW_CHECK_TTL_MS,
  DEFAULT_MONITOR_CHECK_LIMIT,
  FLAG_BLOCK_COMMENT,
  FLAG_BLOCK_VIDEO,
  FLAG_MONITOR,
  FLAG_WHITELIST,
  MONITOR_MAX_PAGES,
} from './constants';
import {
  collectUidsOfLinks,
  extractUID,
  findAllUserLinks,
  findCommentContainer,
  findVideoContainer,
} from './dom';
import { loggers } from './logger';
import { getUidFlags, refreshPageCache } from './pageCache';
import { sessionState, state } from './state';
import { addUid, loadFollowCache, saveFollowCheck } from './storage';
import { batchQuery } from './db';

interface FollowingItem {
  mid: number | string;
}

interface FollowingPage {
  code: number;
  message?: string;
  data?: {
    total?: number;
    list?: FollowingItem[];
  };
}

/** 关注列表检查记录（内存缓存，来自 IndexedDB）：uid → checkedAt */
let _followChecks = new Map<string, number>();
let _followCacheLoaded = false;
/** 防并发：正在检查的 UID */
let _checkingSet = new Set<string>();
let _monitorRunning = false;
let _monitorPending = false;

/** 从 IndexedDB 加载关注检查记录（仅一次，失败则本轮内存态运行） */
async function ensureFollowCacheLoaded(): Promise<void> {
  if (_followCacheLoaded) return;
  _followCacheLoaded = true;
  try {
    _followChecks = await loadFollowCache();
    loggers.monitor.debug(`已加载 ${_followChecks.size} 条关注检查记录`);
  } catch (err) {
    loggers.monitor.warn('加载关注检查记录失败，本次会话不持久化去重', err);
  }
}

/**
 * Monitor 自动化：检查页面用户是否关注了监控对象。
 * 如果是 → 自动屏蔽该页面用户。独立运行，不阻塞其他模块。
 *
 * 每轮最多检查 DEFAULT_MONITOR_CHECK_LIMIT 个用户，剩余用户在下一轮继续；
 * 同一用户在 TTL（默认 24h）内不重复查询（记录持久化到 IndexedDB，跨会话有效）。
 */
export async function processMonitor(): Promise<void> {
  if (state.uninstalled) return;
  // 锁：如果已经在运行，标记 pending 后跳过
  if (_monitorRunning) {
    _monitorPending = true;
    return;
  }
  _monitorRunning = true;
  _monitorPending = false;
  try {
    await ensureFollowCacheLoaded();
    // 一次扫描：收集链接 → 提取 UID → 刷新缓存（DB 不可用时终止本轮，避免无效 API 调用）
    const links = findAllUserLinks(document);
    const pageUids = collectUidsOfLinks(links);
    try {
      await refreshPageCache(pageUids);
    } catch (err) {
      loggers.core.error('IndexedDB 不可用，监控已跳过本轮', err);
      return;
    }
    const now = Date.now();
    // 2. 筛选待查 UID：排除白名单、已屏蔽、TTL 内已查过、正在查
    const candidates: string[] = [];
    for (const uid of pageUids) {
      const checkedAt = _followChecks.get(uid) ?? 0;
      if (now - checkedAt < DEFAULT_FOLLOW_CHECK_TTL_MS) continue;
      if (_checkingSet.has(uid)) continue;
      const flags = getUidFlags(uid);
      if (flags & FLAG_WHITELIST) continue;
      if (flags & FLAG_BLOCK_COMMENT || flags & FLAG_BLOCK_VIDEO) continue;
      candidates.push(uid);
    }
    if (candidates.length === 0) return;
    // 3. 本轮流检查：超出上限的留到下一轮（finally 中触发续跑）
    const toCheck = candidates.slice(0, DEFAULT_MONITOR_CHECK_LIMIT);
    if (candidates.length > toCheck.length) {
      _monitorPending = true;
    }
    loggers.monitor.info(`开始检查 ${toCheck.length} 个用户（剩余 ${candidates.length - toCheck.length}）`);
    sessionState.monitorChecks.checked += toCheck.length;
    let hitCount = 0;
    let errorCount = 0;
    for (const uid of toCheck) {
      // 记录检查时间（在 API 调用前，与旧版"查过即不再查"语义一致）
      _followChecks.set(uid, now);
      saveFollowCheck(uid, now);
      _checkingSet.add(uid);
      try {
        // 第一页：获取总关注数
        const page1 = (await apiBus.fetch(
          `https://api.bilibili.com/x/relation/followings?vmid=${uid}&pn=1&ps=50&order=desc`,
          { credentials: 'include' },
        )) as FollowingPage;
        // 关注列表不公开或 API 异常
        if (page1.code !== 0 || !page1.data || !page1.data.list) {
          loggers.monitor.debug(`uid=${uid} API 异常 code=${page1.code}，跳过`);
          errorCount++;
          _checkingSet.delete(uid);
          continue;
        }
        const total = page1.data.total || 0;
        const totalPages = Math.min(MONITOR_MAX_PAGES, Math.ceil(total / 50));
        // 收集所有页关注的 UID
        const allFollowingUids = page1.data.list.map((item) => String(item.mid));
        // 翻页（从第二页开始）
        for (let pn = 2; pn <= totalPages; pn++) {
          loggers.monitor.debug(`uid=${uid} 第 ${pn}/${totalPages} 页关注`);
          const pageData = (await apiBus.fetch(
            `https://api.bilibili.com/x/relation/followings?vmid=${uid}&pn=${pn}&ps=50&order=desc`,
            { credentials: 'include' },
          )) as FollowingPage;
          if (pageData.code === 0 && pageData.data && pageData.data.list) {
            for (const item of pageData.data.list) {
              allFollowingUids.push(String(item.mid));
            }
          }
        }
        loggers.monitor.debug(
          `uid=${uid} 关注总数${total}，实际获取${allFollowingUids.length}条`,
        );
        // 检索 DB
        const dbResults = await batchQuery(allFollowingUids);
        const hitMonitors: string[] = [];
        for (const [mid, flags] of dbResults) {
          if (flags & FLAG_MONITOR) hitMonitors.push(mid);
        }
        if (hitMonitors.length > 0) {
          hitCount++;
          sessionState.monitorChecks.hit++;
          loggers.monitor.info(`uid=${uid} 关注了监控对象 [${hitMonitors.join(', ')}]，自动屏蔽`);
          await addUid(uid, FLAG_BLOCK_COMMENT | FLAG_BLOCK_VIDEO, 'add');
          // 立即从 DOM 删除
          for (const link of links) {
            if (extractUID(link) === uid) {
              const cc = findCommentContainer(link);
              const vc = findVideoContainer(link);
              if (cc && cc.isConnected) cc.remove();
              if (vc && vc.isConnected) vc.remove();
            }
          }
          sessionState.lastBlockResult.fromMonitor++;
        }
      } catch (err) {
        errorCount++;
      }
      _checkingSet.delete(uid);
    }
    loggers.monitor.info(`检查完成：${toCheck.length} 人 → 命中 ${hitCount}，异常 ${errorCount}`);
  } finally {
    _monitorRunning = false;
    // 如果在运行期间有新的请求（或本轮未检查完），再跑一次
    if (_monitorPending) {
      _monitorPending = false;
      void processMonitor();
    }
  }
}

/** 清空 Monitor 内存状态（重置数据 / 卸载时调用） */
export function clearMonitorState(): void {
  _followChecks.clear();
  _followCacheLoaded = false;
  _checkingSet.clear();
}
