import { FLAG_BLOCK_COMMENT, FLAG_BLOCK_VIDEO, FLAG_WHITELIST } from './constants';
import {
  collectPageUids,
  extractUID,
  findAllUserLinks,
  findCommentContainer,
  matchVideoContainer,
} from './dom';
import { getUidFlags, getPageCache } from './pageCache';
import { COMMENT_APP, VIDEO_CONTAINERS, VIDEO_LIST_CONTAINERS } from './selectors';
import { sessionState } from './state';

export interface DebugInspectResult {
  uid: string;
  /** 当前缓存中的标记位（需要先触发过屏蔽扫描或有缓存） */
  flags: number;
  cacheHit: boolean;
  /** 页面上该 UID 的链接数量 */
  linkCount: number;
  containers: Array<{
    href: string;
    matchedCommentContainer: string | null;
    matchedVideoSelector: string | null;
    matchedVideoContainerClass: string | null;
  }>;
}

/**
 * 诊断某个 UID 在当前页面的匹配情况：
 * 缓存标记、链接数量、评论容器/视频容器各命中了哪个选择器。
 * 用法：控制台执行 BiliBlock.debugInspect('12345678')
 */
export function debugInspect(uid: string): DebugInspectResult {
  const links = findAllUserLinks(document).filter((link) => extractUID(link) === uid);
  const containers = links.map((link) => {
    const comment = findCommentContainer(link);
    const video = matchVideoContainer(link);
    return {
      href: link.href,
      matchedCommentContainer: comment ? comment.tagName : null,
      matchedVideoSelector: video ? video.selector : null,
      matchedVideoContainerClass: video ? video.el.className : null,
    };
  });
  return {
    uid,
    flags: getUidFlags(uid),
    cacheHit: getPageCache().has(uid),
    linkCount: links.length,
    containers,
  };
}

export interface PageBlockedStats {
  /** 本页出现过的用户数（去重，含通过 bvid 映射识别的热门页作者） */
  pageUsers: number;
  /** 其中命中屏蔽名单（屏蔽评论或视频，且不在白名单）的用户数 */
  blockedUsers: number;
  /** 这些用户的 UID 列表 */
  blockedUserIds: string[];
}

/**
 * 统计当前页面下被屏蔽的用户数。
 * 用法：控制台执行 BiliBlock.getPageBlockedStats()
 */
export function getPageBlockedStats(): PageBlockedStats {
  const blockedUserIds: string[] = [];
  for (const uid of sessionState.pageUids) {
    const flags = getUidFlags(uid);
    if (flags & FLAG_WHITELIST) continue;
    if (flags & (FLAG_BLOCK_COMMENT | FLAG_BLOCK_VIDEO)) {
      blockedUserIds.push(uid);
    }
  }
  return {
    pageUsers: sessionState.pageUids.size,
    blockedUsers: blockedUserIds.length,
    blockedUserIds,
  };
}

export interface PageCoverageReport {  url: string;
  userLinks: number;
  pageUids: string[];
  /** 评论组件是否存在 */
  commentApp: boolean;
  /** 各视频卡片选择器的命中数量（哪个选择器在生效） */
  videoContainers: Array<{ selector: string; page: string; count: number }>;
  /** 各视频列表容器是否存在（Observer 挂在哪个容器上） */
  videoListContainers: Array<{ selector: string; present: boolean }>;
}

/**
 * 页面覆盖矩阵诊断：报告当前页面各选择器的命中情况。
 * 用法：控制台执行 BiliBlock.debugPageCoverage()，
 * 在首页/搜索页/热门页/视频页各跑一次，把结果贴回项目即可核对选择器。
 */
export function debugPageCoverage(): PageCoverageReport {
  return {
    url: location.href,
    userLinks: findAllUserLinks(document).length,
    pageUids: Array.from(collectPageUids(document)),
    commentApp: !!document.querySelector(COMMENT_APP),
    videoContainers: VIDEO_CONTAINERS.map(({ selector, page }) => ({
      selector,
      page,
      count: document.querySelectorAll(selector).length,
    })),
    videoListContainers: VIDEO_LIST_CONTAINERS.map((sel) => ({
      selector: sel,
      present: !!document.querySelector(sel),
    })),
  };
}
