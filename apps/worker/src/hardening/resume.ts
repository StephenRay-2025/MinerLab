import type { DiscoveryCursor } from "@memelab/contracts";
import { advanceCursor, getCursor } from "../repositories/discovery";

/**
 * H002：断点恢复统一化。
 * 复用 v0.3.0 的 discovery_cursor 只进语义：读取上次位点 -> 失败保留 -> 成功后推进。
 * 本模块只做包装与纯决策，游标表结构不新增、不回退。
 */

export type ResumeCursorType = DiscoveryCursor["cursor_type"];

export interface ResumeCursor {
  source: string;
  cursorType: ResumeCursorType;
  cursorValue: number;
  updatedAt: number;
}

export interface ResumableResult<T> {
  from: number;
  to: number;
  result: T;
  advanced: boolean;
}

/** 纯函数：仅接受更大的数值位点，字符串/NaN 一律不推进。 */
export function shouldAdvanceCursor(current: ResumeCursor | null, nextValue: number): boolean {
  if (!Number.isFinite(nextValue)) return false;
  if (!current || !Number.isFinite(current.cursorValue)) return true;
  return nextValue > current.cursorValue;
}

function toResumeCursor(row: DiscoveryCursor | null): ResumeCursor | null {
  if (!row) return null;
  return {
    source: row.source,
    cursorType: row.cursor_type,
    cursorValue: Number(row.cursor_value),
    updatedAt: row.updated_at,
  };
}

/** 读取上次位点；无记录时返回 null，由调用方决定初始位点。 */
export async function readResumeCursor(
  db: D1Database,
  source: string,
): Promise<ResumeCursor | null> {
  return toResumeCursor(await getCursor(db, source));
}

/**
 * 提交位点：只有更大才写入，失败保留原位点。
 * 底层 advanceCursor 同样做只进检查，双保险避免并发回退。
 */
export async function commitResumeCursor(
  db: D1Database,
  source: string,
  cursorType: ResumeCursorType,
  nextValue: number,
  now: number,
): Promise<boolean> {
  const current = await readResumeCursor(db, source);
  if (!shouldAdvanceCursor(current, nextValue)) return false;
  const cursor: DiscoveryCursor = {
    source,
    cursor_type: cursorType,
    cursor_value: String(nextValue),
    updated_at: now,
  };
  return advanceCursor(db, cursor);
}

/**
 * 统一执行包装：run 内部抛错时不提交游标（保留上次位点，下次可重放）；
 * 只有成功返回更大的位点才推进。
 */
export async function runResumable<T>(
  db: D1Database,
  options: {
    source: string;
    cursorType: ResumeCursorType;
    initialValue?: number;
    now: number;
    run: (from: number) => Promise<{ value: number; result: T }>;
  },
): Promise<ResumableResult<T>> {
  const current = await readResumeCursor(db, options.source);
  const from = current?.cursorValue ?? options.initialValue ?? 0;
  const outcome = await options.run(from);
  const advanced = await commitResumeCursor(
    db,
    options.source,
    options.cursorType,
    outcome.value,
    options.now,
  );
  return { from, to: advanced ? outcome.value : from, result: outcome.result, advanced };
}
