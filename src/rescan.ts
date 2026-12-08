import { FLAG_BLOCK_COMMENT, FLAG_BLOCK_VIDEO, FLAG_WHITELIST } from './constants';
import {
  collectUidsOfLinks,
  extractUID,
  findAllUserLinks,
  findCommentContainer,
  findVideoContainer,
} from './dom';
import { loggers } from './logger';
import { getUidFlags, refreshPageCache } from './pageCache';
import { lookupMidByBvid } from './pageData';
import { USER_LINK_ATTR, VIDEO_CONTAINERS } from './selectors';
import { sessionState, state } from './state';

export interface RescanScope {
  /** 是否处理评论（默认 true） */
  comments?: boolean;
  /** 是否处理视频（默认 true） */
  videos?: boolean;
}

export interface RescanResult {
  /** 本次扫描到的用户链接数 */
  links: number;
  /** 移除的评论容器数 */
  comments: number;
  /** 移除的视频卡片数 */
  videos: number;
}

let _dbErrorLogged = false;

/** 从卡片里取视频 BV 号（卡片内没有用户链接时用它反查作者） */
function extractBvid(card: Element): string | null {
  const anchor = card.querySelector('a[href*="/video/BV"]');
  const href = anchor?.getAttribute('href') ?? '';
  const match = href.match(/\/video\/(BV[0-9A-Za-z]+)/);
  return match ? match[1] : null;
}

/**
 * 卡片兜底扫描：部分页面（热门页等）的卡片里没有用户链接，
 * 只能用卡片内的 BV 号 + 接口捕获到的 bvid→mid 映射来反查作者。
 */
async function blockCardsByBvid(): Promise<number> {
  const candidates: Array<{ card: Element; mid: string }> = [];
  const seen = new Set<Element>();
  for (const { selector } of VIDEO_CONTAINERS) {
    for (const card of document.querySelectorAll(selector)) {
      if (seen.has(card)) continue;
      seen.add(card);
      // 卡片内已有用户链接：交给链接扫描处理，避免重复
      if (card.querySelector(USER_LINK_ATTR)) continue;
      const bvid = extractBvid(card);
      if (!bvid) continue;
      const mid = lookupMidByBvid(bvid);
      if (mid) {
        // 热门页卡片没有用户链接，这里把作者补记进"本页用户"，供统计接口使用
        sessionState.pageUids.add(mid);
        candidates.push({ card, mid });
      }
    }
  }
  if (candidates.length === 0) return 0;

  // 这些 mid 没有出现在用户链接里，需要单独从数据库刷新缓存
  try {
    await refreshPageCache(candidates.map((item) => item.mid));
  } catch {
    return 0;
  }

  let removed = 0;
  for (const { card, mid } of candidates) {
    const flags = getUidFlags(mid);
    if (flags & FLAG_WHITELIST) continue;
    if (!(flags & FLAG_BLOCK_VIDEO)) continue;
    if (card.isConnected) {
      card.remove();
      removed++;
    }
  }
  return removed;
}

/**
 * 扫描当前页面并按缓存中的标记位移除命中的评论 / 视频容器。
 * 一次遍历同时处理两类容器；未指定 scope 时两者都处理。
 */
export async function rescanPage(scope: RescanScope = {}): Promise<RescanResult> {
  const doComments = scope.comments ?? true;
  const doVideos = scope.videos ?? true;
  const result: RescanResult = { links: 0, comments: 0, videos: 0 };
  if (state.uninstalled) return result;

  const links = findAllUserLinks(document);
  result.links = links.length;

  // 扫描前先从数据库刷新缓存；DB 不可用时降级为"本轮不屏蔽"
  try {
    await refreshPageCache(collectUidsOfLinks(links));
    _dbErrorLogged = false;
  } catch (err) {
    if (!_dbErrorLogged) {
      _dbErrorLogged = true;
      loggers.core.error('IndexedDB 不可用，屏蔽功能已降级（本轮将不屏蔽）', err);
    }
  }

  for (const link of links) {
    const uid = extractUID(link);
    if (!uid) continue;
    sessionState.pageUids.add(uid);
    const flags = getUidFlags(uid);
    if (flags & FLAG_WHITELIST) continue; // 白名单：跳过所有

    if (doComments && flags & FLAG_BLOCK_COMMENT) {
      const container = findCommentContainer(link);
      if (container && container.isConnected) {
        container.remove();
        result.comments++;
      }
    }
    if (doVideos && flags & FLAG_BLOCK_VIDEO) {
      const container = findVideoContainer(link);
      if (container && container.isConnected) {
        container.remove();
        result.videos++;
      }
    }
  }

  if (doVideos) {
    // 卡片内没有用户链接时（热门页等），用 BV 号反查作者
    result.videos += await blockCardsByBvid();
  }

  if (doComments) sessionState.lastBlockResult.comments = result.comments;
  if (doVideos) sessionState.lastBlockResult.videos = result.videos;
  return result;
}
