import { FLAG_BLOCK_COMMENT, FLAG_BLOCK_VIDEO } from './constants';
import { blockComments, blockVideos } from './core';
import { loggers } from './logger';
import {
  getAllUids,
  importUids,
  type ImportCounts,
  type ImportMode,
} from './storage';
import { fileNameFor, parseEntries, serialize, type ExportFormat } from './transferFormat';

/** 单次导入的最大条数，防止误操作导入超大文件 */
const MAX_IMPORT_ENTRIES = 20000;

/** 纯 UID 列表导入时的默认标记：屏蔽评论 + 屏蔽视频 */
export const DEFAULT_IMPORT_FLAGS = FLAG_BLOCK_COMMENT | FLAG_BLOCK_VIDEO;

export interface ExportOptions {
  /** 导出格式，默认 json */
  format?: ExportFormat;
  /** 是否触发浏览器下载，默认 true；false 时只返回文本 */
  download?: boolean;
  /** 自定义文件名（默认按时间生成） */
  fileName?: string;
  /** JSON 是否美化缩进，默认 true */
  pretty?: boolean;
}

export interface ImportOptions {
  /** 合并模式：merge 合并标记（默认）/ replace 整体替换 / skip 跳过已存在 */
  mode?: ImportMode;
  /** 导入完成后是否立即重新扫描页面，默认 true */
  rescan?: boolean;
}

export interface ImportResult extends ImportCounts {
  mode: ImportMode;
  /** 解析出的有效条目数 */
  parsed: number;
  /** 无效条目数 */
  invalid: number;
  /** 无效条目样本（最多 20 条） */
  invalidSamples: string[];
}

function mimeFor(format: ExportFormat): string {
  if (format === 'json') return 'application/json';
  if (format === 'csv') return 'text/csv';
  return 'text/plain';
}

/** 触发浏览器下载（Blob + a[download]） */
function downloadText(text: string, fileName: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  const parent = document.body ?? document.documentElement;
  parent.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 导出全部屏蔽数据。
 * 默认下载 JSON 文件，同时返回文本内容（便于控制台复制或 WebDAV 上传）。
 *
 * @example
 * await BiliBlock.exportData()                        // JSON 文件
 * await BiliBlock.exportData({ format: 'csv' })       // CSV 文件
 * await BiliBlock.exportData({ format: 'uids' })      // 纯 UID 列表
 * await BiliBlock.exportData({ download: false })     // 只返回字符串
 */
export async function exportData(options: ExportOptions = {}): Promise<string> {
  const format = options.format ?? 'json';
  const entries = await getAllUids();
  const text = serialize(entries, format, { pretty: options.pretty ?? true });
  const fileName = options.fileName ?? fileNameFor(format);
  if (options.download !== false) {
    downloadText(text, fileName, mimeFor(format));
  }
  loggers.core.info(
    `已导出 ${entries.length} 条数据（${format}${
      options.download !== false ? `，文件名 ${fileName}` : '，仅返回文本'
    }）`,
  );
  return text;
}

/**
 * 批量导入数据。
 * 自动识别 JSON / CSV / 纯 UID 文本；未携带 flags 的条目使用「屏蔽评论 + 屏蔽视频」。
 *
 * @example
 * await BiliBlock.importData('12345678\n23456789')                 // 纯 UID 列表
 * await BiliBlock.importData('12345678,1\n23456789,12', { mode: 'merge' })
 * await BiliBlock.importData(jsonText, { mode: 'replace' })        // 整体替换
 */
export async function importData(
  input: string,
  options: ImportOptions = {},
): Promise<ImportResult> {
  const mode = options.mode ?? 'merge';
  const parsed = parseEntries(input, { defaultFlags: DEFAULT_IMPORT_FLAGS });

  if (parsed.entries.length === 0) {
    loggers.core.warn(`导入内容中没有有效数据（无效 ${parsed.invalid.length} 条），未做修改`);
    return {
      mode,
      parsed: 0,
      added: 0,
      updated: 0,
      skipped: 0,
      invalid: parsed.invalid.length,
      invalidSamples: parsed.invalid,
    };
  }
  if (parsed.entries.length > MAX_IMPORT_ENTRIES) {
    throw new Error(`单次最多导入 ${MAX_IMPORT_ENTRIES} 条，当前 ${parsed.entries.length} 条`);
  }

  const counts = await importUids(parsed.entries, mode);

  if (options.rescan !== false) {
    try {
      await blockComments();
      await blockVideos();
    } catch (err) {
      loggers.core.warn('导入成功，但页面重新扫描失败，刷新页面后生效', err);
    }
  }

  loggers.core.info(
    `导入完成（${mode}，${parsed.format}）：新增 ${counts.added}，更新 ${counts.updated}，` +
      `跳过 ${counts.skipped}，无效 ${parsed.invalid.length}`,
  );
  return {
    mode,
    parsed: parsed.entries.length,
    ...counts,
    invalid: parsed.invalid.length,
    invalidSamples: parsed.invalid,
  };
}

/**
 * 弹出文件选择框并导入。
 * @example
 * await BiliBlock.importDataFromFile()
 * await BiliBlock.importDataFromFile({ mode: 'replace' })
 */
export function importDataFromFile(options: ImportOptions = {}): Promise<ImportResult> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.csv,.txt,application/json,text/csv,text/plain';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        reject(new Error('未选择文件'));
        return;
      }
      file
        .text()
        .then((text) => importData(text, options))
        .then(resolve, reject);
    };
    input.onerror = () => reject(new Error('文件读取失败'));
    input.click();
  });
}
