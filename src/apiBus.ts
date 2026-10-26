import { DEFAULT_API_MIN_INTERVAL } from './constants';
import { loggers } from './logger';

interface QueueItem {
  url: string;
  options: RequestInit;
  resolve: (data: BiliApiResponse) => void;
  reject: (err: unknown) => void;
}

export interface BiliApiResponse {
  code?: number;
  message?: string;
  data?: unknown;
  [key: string]: unknown;
}

/**
 * B站API调用总线：串行化调用控制频率，限制API调用频率，以防风控
 */
export const apiBus = {
  /** 待处理队列 */
  queue: [] as QueueItem[],
  /** 是否正在处理队列 */
  processing: false,
  /** 两次请求最小间隔（毫秒），运行时可通过 BiliBlock.apiBus.minInterval 调整 */
  minInterval: DEFAULT_API_MIN_INTERVAL,
  /** 上次请求结束的时间戳 */
  lastCallTime: 0,

  /** 发起一个限速的 fetch 请求 */
  fetch(url: string, options: RequestInit = {}): Promise<BiliApiResponse> {
    return new Promise((resolve, reject) => {
      this.queue.push({ url, options, resolve, reject });
      this._process();
    });
  },

  /** 串行处理队列，每次间隔 >= minInterval */
  async _process(): Promise<void> {
    if (this.processing) return; // 已经在处理中，等现有的继续跑
    this.processing = true;
    while (this.queue.length > 0) {
      // 距离上次请求过了多久？
      const elapsed = Date.now() - this.lastCallTime;
      const waitTime = Math.max(0, this.minInterval - elapsed);
      if (waitTime > 0) {
        await new Promise((r) => setTimeout(r, waitTime));
      }
      const { url, options, resolve, reject } = this.queue.shift()!;
      this.lastCallTime = Date.now();
      try {
        const response = await fetch(url, options);
        const data = (await response.json()) as BiliApiResponse;
        // 风控检测
        if (data.code === -412 || data.code === -509) {
          loggers.api.warn(`疑似风控 code=${data.code}，消息：${data.message}`);
        }
        loggers.api.debug(`请求完成 code=${data.code}，队列剩余 ${this.queue.length}`);
        resolve(data);
      } catch (err) {
        reject(err);
      }
    }
    this.processing = false;
  },
};
