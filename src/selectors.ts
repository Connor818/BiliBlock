/**
 * B 站页面结构选择器集中管理。
 * B 站改版频繁，页面结构变化时只需修改此文件。
 *
 * 调试提示：在 B 站控制台执行
 *   BiliBlock.debugInspect(uid)   // 查看某个 UID 的容器匹配情况（M1 提供）
 */

/** 用户名链接（包含 UID，href 形如 https://space.bilibili.com/123456） */
export const USER_LINK_ATTR = 'a[href*="space.bilibili.com"]';
export const USER_LINK_HREF_MATCH = /space\.bilibili\.com\/(\d+)/;
/** href 中标识用户链接的域名片段 */
export const USER_LINK_DOMAIN_FRAGMENT = 'space.bilibili.com';

/** 评论区根组件 */
export const COMMENT_APP = 'bili-comments';
/** 评论区根组件的 Shadow DOM 中的容器 */
export const COMMENT_THREAD = 'bili-comment-thread-renderer';
export const COMMENT_REPLY = 'bili-comment-reply-renderer';

/**
 * 视频容器选择器（按优先级排列，findVideoContainer 按顺序 try）。
 * 每项包含 selector 与命中后的特殊处理说明。
 */
export const VIDEO_CONTAINERS = [
  { selector: '.bili-feed-card', page: '首页', wrap: false },
  { selector: '.video-page-card-small', page: '视频页', wrap: false },
  { selector: '.bili-video-card', page: '搜索页', wrap: true }, // 需返回父级包裹元素
  { selector: '.recommend-video-card', page: '稍后再看/列表播放页', wrap: false },
  // 热门页 /v/popular 与排行榜 /v/popular/rank/all 沿用 .video-card 结构（卡片本身即容器）
  // 注意：如改版后未命中，用 BiliBlock.debugPageCoverage() 实测后在此追加
  { selector: '.video-card', page: '热门页/排行页（待实测）', wrap: false },
] as const;

/** 视频列表容器（观察其变化即可感知新视频卡片） */
export const VIDEO_LIST_CONTAINERS = [
  '.recommended-container_floor-aside', // 首页
  '.video-list.row', // 搜索页
  '.recommend-list-v1', // 视频侧边
  '.recommend-list-container', // 稍后再看/列表播放页
] as const;
