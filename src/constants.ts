/**
 * 全局常量：标记位、日志级别、存储键名等
 */

/** 位掩码标记常量（每个标记占一个二进制位） */
export const FLAG_BLOCK_COMMENT = 1; // 屏蔽评论
export const FLAG_BLOCK_VIDEO = 2; // 屏蔽视频
export const FLAG_WHITELIST = 4; // 白名单（与 block 互斥，优先于 block）
export const FLAG_MONITOR = 8; // 监控（自动屏蔽其关注者）

export const LOG_LEVEL = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 } as const;

/** Monitor 最多翻页数 */
export const MONITOR_MAX_PAGES = 5;

/** Monitor 默认每轮最多检查的用户数（防止 API 占用过久） */
export const DEFAULT_MONITOR_CHECK_LIMIT = 10;

/** 关注列表查询结果的有效期（毫秒）：24 小时内不重复查询同一用户 */
export const DEFAULT_FOLLOW_CHECK_TTL_MS = 24 * 3600 * 1000;

/** 两次 API 请求的最小间隔（毫秒），防风控 */
export const DEFAULT_API_MIN_INTERVAL = 1000;

/** IndexedDB 数据库名 / 对象仓库名 */
export const DB_NAME = 'BiliBlock';
export const STORE_NAME = 'uids';
/** 关注列表检查记录仓库（uid → checkedAt，用于跨会话去重） */
export const FOLLOW_CACHE_STORE = 'followCache';
export const DB_VERSION = 2;

/** localStorage 相关键名 */
export const LS_PREFIX = 'BiliBlock';
export const LS_LOG_LEVEL = 'BiliBlock_logLevel';
