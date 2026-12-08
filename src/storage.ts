import {
  FLAG_BLOCK_COMMENT,
  FLAG_BLOCK_VIDEO,
  FLAG_WHITELIST,
  FOLLOW_CACHE_STORE,
  LS_PREFIX,
  STORE_NAME,
} from './constants';
import { getDB } from './db';
import { planImport } from './importPlan';
import type { ImportCounts, ImportMode, ImportPlan, UidEntry } from './importPlan';
import { loggers } from './logger';
import { clearPageCache, setUidFlags } from './pageCache';
import { rescanPage } from './rescan';
import { state } from './state';

export type { ImportCounts, ImportMode, UidEntry } from './importPlan';

export type FlagMode = 'add' | 'set';

/**
 * 标记位归一化：block 与 whitelist 互斥（block 优先），并把非整数裁剪为整数。
 * 保留未知高位，便于不同版本之间导入/导出往返不丢信息。
 */
export function normalizeFlags(flags: number): number {
  const integer = Math.trunc(flags);
  if (!Number.isFinite(integer) || integer <= 0) return 0;
  if ((integer & (FLAG_BLOCK_COMMENT | FLAG_BLOCK_VIDEO)) && integer & FLAG_WHITELIST) {
    return integer & ~FLAG_WHITELIST;
  }
  return integer;
}

/**
 * 添加 UID 到 IndexedDB，应用层保证互斥：block 和 whitelist 不能共存。
 * mode：添加标记(add) 还是 覆盖(set)，默认 add
 * 写入成功后会立即重扫当前页面，让新标记当场生效。
 */
export async function addUid(uid: string, flags: number, mode: FlagMode = 'add'): Promise<void> {
  if (state.uninstalled) return;
  const db = await getDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    // 读取现有标记
    const getReq = store.get(uid);
    getReq.onsuccess = () => {
      const existing = getReq.result;
      const baseFlags =
        mode === 'set' ? flags : existing ? ((existing.flags as number) | flags) : flags;
      const newFlags = normalizeFlags(baseFlags);
      // 3. 在同一个事务里做 put，并等待完成
      const putReq = store.put({ uid, flags: newFlags });
      putReq.onsuccess = () => {
        setUidFlags(uid, newFlags);
        resolve();
      };
      putReq.onerror = () => reject(putReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
  });

  // 立即重扫当前页面，使屏蔽当场生效
  try {
    await rescanPage();
  } catch (err) {
    loggers.core.warn('添加标记后重扫页面失败，刷新页面后生效', err);
  }
}

/** 从 IndexedDB 删除 UID 的某个标记位（不移除则删除整条记录） */
export async function removeUid(uid: string, flag: number | null = null): Promise<void> {
  if (state.uninstalled) return;
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    if (flag === null) {
      // 删除整条记录
      const delReq = store.delete(uid);
      delReq.onsuccess = () => {
        setUidFlags(uid, 0);
        resolve();
      };
      delReq.onerror = () => reject(delReq.error);
      return;
    }
    // 只移除一个标记位
    const getReq = store.get(uid);
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (!existing) return resolve();
      const newFlags = (existing.flags as number) & ~flag;
      if (newFlags === 0) {
        const delReq = store.delete(uid);
        delReq.onsuccess = () => {
          setUidFlags(uid, 0);
          resolve();
        };
        delReq.onerror = () => reject(delReq.error);
      } else {
        const putReq = store.put({ uid, flags: newFlags });
        putReq.onsuccess = () => {
          setUidFlags(uid, newFlags);
          resolve();
        };
        putReq.onerror = () => reject(putReq.error);
      }
    };
    getReq.onerror = () => reject(getReq.error);
  });
}

/** 清空 uids 对象仓库（仅清空记录，不删库） */
export function clearUidStore(): Promise<void> {
  return getDB().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const clearReq = store.clear();
        clearReq.onsuccess = () => resolve();
        clearReq.onerror = () => reject(clearReq.error);
      }),
  );
}

/** 读取全部 UID 记录（按 UID 数字升序，已剔除 flags=0 的空记录），供导出/云同步使用 */
export async function getAllUids(): Promise<UidEntry[]> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = (req.result as Array<{ uid: unknown; flags: unknown }>)
        .map((row) => ({ uid: String(row.uid), flags: Number(row.flags) || 0 }))
        .filter((row) => row.flags !== 0);
      rows.sort((a, b) => a.uid.localeCompare(b.uid, undefined, { numeric: true }));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * 批量写入 UID 记录（单事务，效率远高于逐条 addUid）。
 * mode：
 * - `merge`（默认）：与已有标记合并后写入；
 * - `replace`：清空记录后整体替换；
 * - `skip`：已存在的 UID 直接跳过。
 */
export async function importUids(
  entries: UidEntry[],
  mode: ImportMode,
): Promise<ImportCounts> {
  if (state.uninstalled) throw new Error('BiliBlock 已卸载');
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    let plan: ImportPlan | null = null;

    // 把决策结果落到事务里（写库 + 同步页面缓存）
    const apply = (): void => {
      if (!plan) return;
      if (plan.clear) {
        store.clear();
        clearPageCache();
      }
      for (const { uid, flags } of plan.puts) {
        store.put({ uid, flags });
        setUidFlags(uid, flags);
      }
    };

    tx.oncomplete = () => {
      if (plan) resolve(plan.counts);
      else reject(new Error('导入计划未生成'));
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);

    if (mode === 'replace') {
      // 整体替换：决策时无需读取现有记录
      plan = planImport(entries, new Map(), mode, normalizeFlags);
      apply();
      return;
    }

    // merge / skip：先读出全部现有记录，在同一事务内比对后写入
    const getAllReq = store.getAll();
    getAllReq.onsuccess = () => {
      const existing = new Map<string, number>();
      for (const row of getAllReq.result as Array<{ uid: unknown; flags: unknown }>) {
        existing.set(String(row.uid), Number(row.flags) || 0);
      }
      plan = planImport(entries, existing, mode, normalizeFlags);
      apply();
    };
    getAllReq.onerror = () => reject(getAllReq.error);
  });
}

/* ========== 关注列表检查记录（Monitor 去重，持久化以跨会话复用） ========== */

/** 读取全部关注检查记录：uid → checkedAt（时间戳） */
export async function loadFollowCache(): Promise<Map<string, number>> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FOLLOW_CACHE_STORE, 'readonly');
    const store = tx.objectStore(FOLLOW_CACHE_STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      const map = new Map<string, number>();
      for (const row of req.result as Array<{ uid: string; checkedAt: number }>) {
        map.set(row.uid, row.checkedAt);
      }
      resolve(map);
    };
    req.onerror = () => reject(req.error);
  });
}

/** 记录某 UID 的关注检查时间（尽力而为，不阻塞主流程） */
export function saveFollowCheck(uid: string, checkedAt: number): void {
  getDB()
    .then(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(FOLLOW_CACHE_STORE, 'readwrite');
          const store = tx.objectStore(FOLLOW_CACHE_STORE);
          const putReq = store.put({ uid, checkedAt });
          putReq.onsuccess = () => resolve();
          putReq.onerror = () => reject(putReq.error);
        }),
    )
    .catch((err) => loggers.core.warn('记录关注检查时间失败', err));
}

/** 清空关注检查记录（重置数据时调用） */
export function clearFollowCacheStore(): Promise<void> {
  return getDB().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(FOLLOW_CACHE_STORE, 'readwrite');
        const store = tx.objectStore(FOLLOW_CACHE_STORE);
        const clearReq = store.clear();
        clearReq.onsuccess = () => resolve();
        clearReq.onerror = () => reject(clearReq.error);
      }),
  );
}

/** 清空 localStorage 中 BiliBlock 前缀的 key */
export function clearLocalStorage(): void {
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(LS_PREFIX)) keysToRemove.push(key);
  }
  keysToRemove.forEach((k) => localStorage.removeItem(k));
}
