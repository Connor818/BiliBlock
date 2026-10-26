import { FLAG_BLOCK_COMMENT, FLAG_BLOCK_VIDEO, FLAG_WHITELIST } from './constants';
import {
  collectUidsOfLinks,
  debounce,
  extractUID,
  findAllUserLinks,
  findCommentContainer,
  findVideoContainer,
  hasUserLink,
  waitForComments,
} from './dom';
import { loggers } from './logger';
import { processMonitor } from './monitor';
import { sessionState, state } from './state';
import { getUidFlags, refreshPageCache } from './storage';
import { COMMENT_APP, VIDEO_LIST_CONTAINERS } from './selectors';

let _commentObserver: MutationObserver | null = null;
let _videoObserver: MutationObserver | null = null;
let _dbErrorLogged = false;

/**
 * 一次扫描只做一遍全页遍历：收集链接 → 提取 UID → 刷新缓存。
 * IndexedDB 不可用时降级为"本轮不屏蔽"并只告警一次，不中断脚本。
 */
async function ensurePageCache(links: HTMLAnchorElement[]): Promise<void> {
  const uids = collectUidsOfLinks(links);
  try {
    await refreshPageCache(uids);
    _dbErrorLogged = false;
  } catch (err) {
    if (!_dbErrorLogged) {
      _dbErrorLogged = true;
      loggers.core.error('IndexedDB 不可用，屏蔽功能已降级（本轮将不屏蔽）', err);
    }
  }
}

/** 判断一批 mutation 中是否新增了包含用户链接的内容（增量判定，避免无谓全量重扫） */
function addedUserLink(mutations: MutationRecord[]): boolean {
  for (const m of mutations) {
    if (m.type !== 'childList') continue;
    for (const node of m.addedNodes) {
      if (hasUserLink(node)) return true;
    }
  }
  return false;
}

/** 删除评论容器，并计数 */
export async function blockComments(): Promise<void> {
  if (state.uninstalled) return;
  const links = findAllUserLinks(document);
  await ensurePageCache(links);
  let removedCommentsCount = 0;
  for (const link of links) {
    const uid = extractUID(link);
    if (!uid) continue;
    sessionState.pageUids.add(uid);
    const flags = getUidFlags(uid);
    if (flags & FLAG_WHITELIST) continue; // 白名单：跳过所有
    if (flags & FLAG_BLOCK_COMMENT) {
      // 屏蔽评论
      const container = findCommentContainer(link);
      if (container && container.isConnected) {
        container.remove();
        removedCommentsCount++;
      }
    }
  }
  sessionState.lastBlockResult.comments = removedCommentsCount;
  if (removedCommentsCount > 0) {
    loggers.core.info(`已屏蔽 ${removedCommentsCount} 条评论`);
  } else {
    loggers.core.debug(`评论扫描完成：检查 ${links.length} 个链接，无需屏蔽`);
  }
}

/** 删除视频容器，并计数 */
export async function blockVideos(): Promise<void> {
  if (state.uninstalled) return;
  const links = findAllUserLinks(document);
  await ensurePageCache(links);
  let removedVideosCount = 0;
  for (const link of links) {
    const uid = extractUID(link);
    if (!uid) continue;
    sessionState.pageUids.add(uid);
    const flags = getUidFlags(uid);
    if (flags & FLAG_WHITELIST) continue; // 白名单：跳过所有
    if (flags & FLAG_BLOCK_VIDEO) {
      // 屏蔽视频
      const container = findVideoContainer(link);
      if (container && container.isConnected) {
        container.remove();
        removedVideosCount++;
      }
    }
  }
  sessionState.lastBlockResult.videos = removedVideosCount;
  if (removedVideosCount > 0) {
    loggers.core.info(`已屏蔽 ${removedVideosCount} 个视频`);
  } else {
    loggers.core.debug(`视频扫描完成：检查 ${links.length} 个链接，无需屏蔽`);
  }
}

/**
 * 启动 MutationObserver，评论区有新内容时自动重新屏蔽。
 * 增量判定：仅当新增节点中包含用户链接时才触发重扫；
 * 200ms 防抖窗口内多次命中合并为一次扫描。
 */
export function observeComments(): void {
  const bc = document.querySelector(COMMENT_APP);
  if (!bc || !bc.shadowRoot) return;
  if (_commentObserver) {
    _commentObserver.disconnect();
  }
  let pending = false;
  const scan = debounce(() => {
    if (!pending) return;
    pending = false;
    loggers.core.debug('评论 Observer 触发，重新扫描');
    void blockComments();
    void processMonitor();
  }, 200);
  _commentObserver = new MutationObserver((mutations: MutationRecord[]) => {
    if (addedUserLink(mutations)) {
      pending = true;
      scan();
    }
  });
  _commentObserver.observe(bc.shadowRoot, { childList: true, subtree: true });
  loggers.core.info('已启动评论区监听');
}

/** 启动 MutationObserver，视频页有新内容时自动重新屏蔽（同样增量判定） */
export function observeVideos(): void {
  for (const sel of VIDEO_LIST_CONTAINERS) {
    const container = document.querySelector(sel);
    if (container) {
      if (_videoObserver) {
        _videoObserver.disconnect();
      }
      let pending = false;
      const scan = debounce(() => {
        if (!pending) return;
        pending = false;
        loggers.core.debug('视频 Observer 触发，重新扫描');
        void blockVideos();
        void processMonitor();
      }, 200);
      _videoObserver = new MutationObserver((mutations: MutationRecord[]) => {
        if (addedUserLink(mutations)) {
          pending = true;
          scan();
        }
      });
      _videoObserver.observe(container, { childList: true, subtree: true });
      loggers.core.info(`已启动视频监听: ${sel}`);
      return; // 找到就停，只绑定一个
    }
  }
  loggers.core.debug('未找到视频容器，跳过视频监听');
}

/** 仅在有评论区的页面屏蔽评论 */
export async function shieldComments(): Promise<void> {
  if (state.uninstalled) return;
  const commentApp = document.querySelector(COMMENT_APP);
  if (!commentApp) return;
  loggers.core.info('等待评论区组件就绪...');
  const ready = await waitForComments(5000);
  if (ready) {
    loggers.core.info('评论区已就绪，开始屏蔽');
    void blockComments();
    observeComments();
  } else {
    loggers.core.warn('评论区等待超时，跳过屏蔽');
  }
}

/** 断开所有 Observer（卸载时调用） */
export function disconnectObservers(): void {
  if (_commentObserver) {
    _commentObserver.disconnect();
    _commentObserver = null;
  }
  if (_videoObserver) {
    _videoObserver.disconnect();
    _videoObserver = null;
  }
}
