import type { SafetyPauseState } from "@memelab/contracts";

/**
 * H003：全局安全暂停（纯决策）。
 * 故障安全失败优先：状态缺失/不可读时一律跳过采集、信号与交易类任务；
 * 健康探针与只读状态查询始终可用，便于排障与恢复。
 */

export type TaskCategory = "COLLECTION" | "SIGNAL" | "TRADING" | "BACKUP" | "HEALTH";

export interface PauseDecision {
  skip: boolean;
  reason: string | null;
}

export function pausedState(reason: string, now: number): SafetyPauseState {
  return { active: true, reason, pausedAt: now, resumedAt: null, updatedAt: now };
}

export function resumedState(now: number): SafetyPauseState {
  return { active: false, reason: null, pausedAt: null, resumedAt: now, updatedAt: now };
}

/** 状态无法读取时的保守值：视为已暂停。 */
export function unavailablePauseState(now: number): SafetyPauseState {
  return pausedState("STATE_UNAVAILABLE", now);
}

/** 状态缺失等价于不可用，不允许静默放行。 */
export function decideTaskExecution(
  pause: SafetyPauseState | null,
  category: TaskCategory,
  _now: number,
): PauseDecision {
  if (category === "HEALTH") return { skip: false, reason: null };
  if (!pause || pause.active) {
    return { skip: true, reason: pause?.reason ?? "STATE_UNAVAILABLE" };
  }
  return { skip: false, reason: null };
}

/** 从 incident_log 的最新 PAUSE/RESUME 事件推导暂停状态。 */
export function pauseFromIncident(
  kind: "PAUSE" | "RESUME",
  reason: string | null,
  createdAt: number,
): SafetyPauseState {
  return kind === "PAUSE" ? pausedState(reason ?? "MANUAL", createdAt) : resumedState(createdAt);
}
