/**
 * 批量导入的决策逻辑（纯函数、零依赖）。
 *
 * 与 IndexedDB 解耦，便于在 Node 中单测；
 * `storage.importUids` 负责在同一个事务里把 plan.puts 落盘，保证原子性。
 */

export interface UidEntry {
  uid: string;
  flags: number;
}

export type ImportMode = 'merge' | 'replace' | 'skip';

export interface ImportCounts {
  added: number;
  updated: number;
  skipped: number;
}

export interface ImportPlan {
  /** 是否需要先清空整个屏蔽池（replace 模式） */
  clear: boolean;
  /** 需要写入/覆盖的记录 */
  puts: UidEntry[];
  counts: ImportCounts;
}

/**
 * 计算导入计划。
 * @param entries   解析后的条目
 * @param existing  库中现有记录（replace 模式忽略）
 * @param mode      merge 合并 / replace 整体替换 / skip 跳过已存在
 * @param normalize 标记位归一化（互斥处理），由调用方注入
 */
export function planImport(
  entries: UidEntry[],
  existing: Map<string, number>,
  mode: ImportMode,
  normalize: (flags: number) => number,
): ImportPlan {
  const counts: ImportCounts = { added: 0, updated: 0, skipped: 0 };
  const puts: UidEntry[] = [];

  // 安全兜底：空输入绝不触发清空（防止误操作把屏蔽池清空）
  if (entries.length === 0) {
    return { clear: false, puts, counts };
  }

  if (mode === 'replace') {
    for (const { uid, flags } of entries) {
      const normalized = normalize(flags);
      if (normalized === 0) {
        counts.skipped++;
        continue;
      }
      puts.push({ uid, flags: normalized });
      counts.added++;
    }
    return { clear: true, puts, counts };
  }

  for (const { uid, flags } of entries) {
    const normalized = normalize(flags);
    // 无任何标记的条目没有存储意义，跳过
    if (normalized === 0) {
      counts.skipped++;
      continue;
    }
    const current = existing.get(uid);
    if (current === undefined) {
      puts.push({ uid, flags: normalized });
      counts.added++;
      continue;
    }
    if (mode === 'skip') {
      counts.skipped++;
      continue;
    }
    // merge：按位合并后归一化；结果不变则视为跳过
    const merged = normalize(current | normalized);
    if (merged === current) {
      counts.skipped++;
      continue;
    }
    puts.push({ uid, flags: merged });
    counts.updated++;
  }

  return { clear: false, puts, counts };
}
