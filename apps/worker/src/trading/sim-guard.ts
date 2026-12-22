import { SIM_ONLY } from "@memelab/contracts";

/**
 * SIM_ONLY 代码级守卫（v0.6.0 / ADR-0005）。
 * 把「无真实交易路径」从文档承诺变成运行时约束：
 * - 任何试图调用真实下单/签名/网关的意图都必须先经过 assertSimulationOnly，
 *   该函数恒定抛错，确保该类代码路径无法执行。
 * - 本模块只用于防御性断言，正常模拟流程不调用它。
 */

export class RealTradingBlocked extends Error {
  readonly code = "REAL_TRADING_BLOCKED";

  constructor(reason: string) {
    super(`${SIM_ONLY}: real trading path blocked (${reason})`);
    this.name = "RealTradingBlocked";
  }
}

/** 恒定抛错：用于标记并阻断任何真实交易意图。 */
export function assertSimulationOnly(reason: string): never {
  throw new RealTradingBlocked(reason);
}

/** 已知的真实交易端点/能力黑名单（用于静态检查与文档，运行时同样拒绝）。 */
export const BLOCKED_CAPABILITIES = [
  "exchange_order_submit",
  "exchange_api_key",
  "wallet_private_key",
  "chain_transaction_sign",
  "chain_transaction_broadcast",
  "external_trading_gateway",
] as const;

export type BlockedCapability = (typeof BLOCKED_CAPABILITIES)[number];

/** 若 capability 在黑名单中则阻断；模拟能力正常返回。 */
export function guardCapability(capability: string): void {
  if ((BLOCKED_CAPABILITIES as readonly string[]).includes(capability)) {
    assertSimulationOnly(capability);
  }
}
