import { batchQuery } from './db';
import { collectPageUids } from './dom';
import { loggers } from './logger';

/** uid → flags（0 表示查询过但不在数据库） */
const _pageCache = new Map<string, number>();

/** 从缓存中读取标记位（仅限本页扫描过的 UID；对外不暴露，用 getUidFlagsAsync 查库） */
export function getUidFlags(uid: string): number {
  return _pageCache.get(uid) ?? 0;
}

/**
 * 直接查数据库读取某 UID 的标记位（绕过页面缓存），并把结果同步回缓存。
 * 供调试接口使用：任意 UID 都能查到真实值，不受"是否出现在当前页面"影响。
 */
export async function getUidFlagsAsync(uid: string): Promise<number> {
  try {
    const results = await batchQuery([uid]);
    const flags = results.get(uid) ?? 0;
    _pageCache.set(uid, flags);
    return flags;
  } catch (err) {
    loggers.core.warn('查询 UID 标记位失败', err);
    return 0;
  }
}

/** 写入单条缓存（写库成功后同步） */
export function setUidFlags(uid: string, flags: number): void {
  _pageCache.set(uid, flags);
}

/** 使指定 UID 的缓存失效（下次查询会重新读库） */
export function invalidateCache(uids: Iterable<string>): void {
  for (const uid of uids) _pageCache.delete(uid);
}

/** 清空内存页缓存 */
export function clearPageCache(): void {
  _pageCache.clear();
}

/** 暴露页缓存（调试用） */
export function getPageCache(): Map<string, number> {
  return _pageCache;
}

/**
 * 收集页面上所有 UID（或使用传入的 UID 列表），批量查 DB，更新缓存。
 */
export async function refreshPageCache(uids?: Iterable<string>): Promise<void> {
  const seenUids = uids ?? collectPageUids(document);
  const uncached: string[] = [];
  for (const uid of seenUids) {
    if (!_pageCache.has(uid)) uncached.push(uid);
  }
  if (uncached.length === 0) return;
  const dbResults = await batchQuery(uncached);
  let hits = 0;
  for (const uid of uncached) {
    const flags = dbResults.get(uid) ?? 0;
    _pageCache.set(uid, flags);
    if (flags) hits++;
  }
  loggers.core.debug(`缓存刷新：查 DB ${uncached.length} 条，命中 ${hits} 条`);
}

/**
 * 强制刷新指定 UID 的缓存（供 UI、云同步、多标签页同步使用）。
 * 调用后这些 UID 的最新标记会写入缓存，随后的屏蔽扫描会立即生效。
 */
export async function refreshUids(uids: Iterable<string>): Promise<void> {
  const list = Array.from(uids);
  invalidateCache(list);
  await refreshPageCache(list);
}
