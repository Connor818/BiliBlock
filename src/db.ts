import { DB_NAME, DB_VERSION, FOLLOW_CACHE_STORE, STORE_NAME } from './constants';
import { loggers } from './logger';
import { state } from './state';

let _db: IDBDatabase | null = null;

/**
 * 打开并返回 IndexedDB 连接。
 * 版本升级只补建缺失的仓库，不会清空已有数据。
 */
export function getDB(retried = false): Promise<IDBDatabase> {
  if (state.uninstalled) return Promise.reject(new Error('BiliBlock 已卸载'));
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'uid' });
      }
      if (!db.objectStoreNames.contains(FOLLOW_CACHE_STORE)) {
        db.createObjectStore(FOLLOW_CACHE_STORE, { keyPath: 'uid' });
      }
    };
    request.onsuccess = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      _db = db;
      db.onversionchange = () => {
        db.close();
        _db = null;
        loggers.core.warn('数据库在其他标签页被删除，连接已关闭');
      };
      resolve(db);
    };
    request.onerror = (event) => {
      const error = (event.target as IDBOpenDBRequest).error;
      // 兜底：本地残留了更高版本的数据库（IndexedDB 不支持降级打开）时删库重建
      if (!retried && error?.name === 'VersionError') {
        loggers.core.warn('检测到更高版本的旧数据库，正在删除并重建（旧数据将被清空）…');
        const delReq = indexedDB.deleteDatabase(DB_NAME);
        delReq.onsuccess = () => resolve(getDB(true));
        delReq.onerror = () => reject(delReq.error ?? error);
        delReq.onblocked = () => {
          loggers.core.warn('旧数据库删除被阻塞，请关闭其他 B 站标签页后刷新');
        };
        return;
      }
      reject(error);
    };
  });
}

/** 批量查询 IndexedDB，返回命中的 UID → flags 映射 */
export async function batchQuery(uids: string[]): Promise<Map<string, number>> {
  const db = await getDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const results = new Map<string, number>();
  const promises = uids.map(
    (uid) =>
      new Promise<void>((resolveReq) => {
        const req = store.get(uid);
        req.onsuccess = () => {
          if (req.result) results.set(uid, req.result.flags as number);
          resolveReq();
        };
        req.onerror = () => resolveReq();
      }),
  );
  await Promise.all(promises);
  return results;
}

/** 关闭现有数据库连接 */
export function closeDB(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}

/** 删除数据库（带超时保护，不无限等待） */
export function deleteDatabase(timeoutMs = 5000): Promise<void> {
  return new Promise((resolve) => {
    const delReq = indexedDB.deleteDatabase(DB_NAME);
    delReq.onsuccess = () => {
      loggers.core.info('IndexedDB 数据库已删除');
      resolve();
    };
    delReq.onerror = () => {
      loggers.core.warn('数据库删除失败（可能已被删除），继续清理');
      resolve();
    };
    delReq.onblocked = () => {
      loggers.core.warn('数据库删除被阻塞（其他标签页可能持有连接），等待中…');
    };
    setTimeout(() => resolve(), timeoutMs); // 超时保护
  });
}
