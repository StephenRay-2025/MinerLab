import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { dashboardApi } from "../lib/api/client";
import { useApi } from "../hooks/useApi";
import { AsyncPanel } from "../components/States";

/** 页面集合（v0.7.0）：全部使用真实 API 数据，空态不伪造，提供追溯入口。 */

function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="page-header">
      <h1>{title}</h1>
      {subtitle && <p className="subtitle">{subtitle}</p>}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
    </div>
  );
}

/** Overview：真实数据统计 + 系统健康摘要。 */
export function OverviewPage() {
  const overview = useApi(() => dashboardApi.overview(), []);
  const health = useApi(() => dashboardApi.health(), []);

  return (
    <>
      <PageHeader title="概览" subtitle="来自 D1 的真实数据统计" />
      <AsyncPanel {...overview} isEmpty={(d) => Object.values(d).every((v) => v === 0)}>
        {(d) => (
          <div className="stat-grid">
            <StatCard label="行情快照" value={d.tickers} />
            <StatCard label="代币" value={d.tokens} />
            <StatCard label="交易池" value={d.pools} />
            <StatCard label="信号" value={d.signals} />
            <StatCard label="模拟订单" value={d.orders} />
            <StatCard label="风险结论" value={d.riskEvaluations} />
          </div>
        )}
      </AsyncPanel>
      <section className="panel">
        <h2>Worker 健康</h2>
        <AsyncPanel {...health}>
          {(h) => <p className="ok-line">状态：{h.status === "ok" ? "正常" : "异常"}</p>}
        </AsyncPanel>
      </section>
    </>
  );
}

/** Markets：最新行情。 */
export function MarketsPage() {
  const q = useApi(() => dashboardApi.tickers(), []);
  return (
    <>
      <PageHeader title="市场" subtitle="最新行情快照（真实采集）" />
      <AsyncPanel {...q}>
        {(rows) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>交易对</th>
                  <th>来源</th>
                  <th>最新价</th>
                  <th>质量</th>
                  <th>观测时间</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.source}-${r.symbol}`}>
                    <td>{r.symbol}</td>
                    <td>{r.source}</td>
                    <td>{Number(r.last).toLocaleString()}</td>
                    <td>
                      <span className={`chip chip-${r.quality}`}>{r.quality}</span>
                    </td>
                    <td>{new Date(r.observed_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncPanel>
    </>
  );
}

/** Tokens：发现的代币列表，带详情追溯入口。 */
export function TokensPage() {
  const q = useApi(() => dashboardApi.tokens(), []);
  return (
    <>
      <PageHeader title="代币" subtitle="已发现的代币（去重后）" />
      <AsyncPanel {...q}>
        {(rows) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>符号</th>
                  <th>市场</th>
                  <th>状态</th>
                  <th>来源</th>
                  <th>详情</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.token_id}>
                    <td>{t.symbol}</td>
                    <td>{t.scope}</td>
                    <td>
                      <span className={`chip chip-${(t.status ?? "").toLowerCase()}`}>
                        {t.status}
                      </span>
                    </td>
                    <td>{t.source}</td>
                    <td>
                      <Link to={`/tokens/${encodeURIComponent(t.token_id)}`}>查看</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncPanel>
    </>
  );
}

/** Token Detail：代币详情 + 池 + 风险，追溯入口。 */
export function TokenDetailPage() {
  const { tokenId = "" } = useParams();
  const q = useApi(() => dashboardApi.tokenDetail(tokenId), [tokenId]);
  return (
    <>
      <PageHeader title="代币详情" subtitle={tokenId} />
      <AsyncPanel {...q}>
        {(detail) => (
          <>
            {detail.token == null ? (
              <p className="subtitle">未找到该代币（尚未接入）。</p>
            ) : (
              <>
                <section className="panel">
                  <h2>{detail.token.symbol}</h2>
                  <p>
                    市场：{detail.token.scope} · 状态：{detail.token.status} · 来源：
                    {detail.token.source}
                  </p>
                </section>
                <section className="panel">
                  <h2>关联交易池（{detail.pools.length}）</h2>
                  {detail.pools.length === 0 ? (
                    <p className="subtitle">尚未接入交易池数据。</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>池</th>
                            <th>DEX</th>
                            <th>流动性</th>
                            <th>状态</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.pools.map((p) => (
                            <tr key={p.pool_id}>
                              <td>{p.address}</td>
                              <td>{p.dex}</td>
                              <td>{p.liquidity_usd?.toLocaleString() ?? "—"}</td>
                              <td>{p.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
                <section className="panel">
                  <h2>风险结论（{detail.risk.length}）</h2>
                  {detail.risk.length === 0 ? (
                    <p className="subtitle">尚未有风险结论。</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>结论</th>
                            <th>分数</th>
                            <th>规则版本</th>
                            <th>时间</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.risk.map((r, i) => (
                            <tr key={i}>
                              <td>
                                <span className={`chip chip-${r.verdict.toLowerCase()}`}>
                                  {r.verdict}
                                </span>
                              </td>
                              <td>{r.score}</td>
                              <td>{r.ruleVersion}</td>
                              <td>{new Date(r.evaluatedAt).toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </AsyncPanel>
    </>
  );
}

/** Signals：信号列表 + 追溯（快照 ID）。 */
export function SignalsPage() {
  const q = useApi(() => dashboardApi.signals(), []);
  return (
    <>
      <PageHeader title="信号" subtitle="影子运行产生的信号（不产生交易）" />
      <AsyncPanel {...q}>
        {(rows) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>标的</th>
                  <th>动作</th>
                  <th>Ring Score</th>
                  <th>Confidence</th>
                  <th>策略版本</th>
                  <th>快照</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.signalId}>
                    <td>{s.tokenId}</td>
                    <td>
                      <span className={`chip chip-${s.action.toLowerCase()}`}>{s.action}</span>
                    </td>
                    <td>{Number(s.ringScore).toFixed(1)}</td>
                    <td>{Number(s.confidence).toFixed(2)}</td>
                    <td>{s.strategyVersion}</td>
                    <td>
                      <code title={s.snapshotId}>{s.snapshotId.slice(0, 8)}…</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncPanel>
    </>
  );
}

/** Portfolio：模拟账户（无账户显示空态）。 */
export function PortfolioPage() {
  const q = useApi(() => dashboardApi.portfolio(), []);
  return (
    <>
      <PageHeader title="组合" subtitle="模拟账户快照（非真实资金）" />
      <AsyncPanel {...q}>
        {(account) =>
          account == null ? (
            <p className="subtitle">尚未建立模拟账户，暂无数据。</p>
          ) : (
            <div className="stat-grid">
              <StatCard label="可用现金" value={Number(account.cash).toLocaleString()} />
              <StatCard label="锁定现金" value={Number(account.lockedCash).toLocaleString()} />
              <StatCard label="已实现盈亏" value={Number(account.realizedPnl).toLocaleString()} />
              <StatCard label="基准货币" value={account.baseCurrency} />
            </div>
          )
        }
      </AsyncPanel>
    </>
  );
}

/** Trade History：模拟订单历史。 */
export function TradesPage() {
  const q = useApi(() => dashboardApi.trades(), []);
  return (
    <>
      <PageHeader title="交易历史" subtitle="模拟订单（无真实交易）" />
      <AsyncPanel {...q}>
        {(rows) => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>标的</th>
                  <th>方向</th>
                  <th>状态</th>
                  <th>价格</th>
                  <th>数量</th>
                  <th>手续费</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.orderId}>
                    <td>{o.tokenId}</td>
                    <td>{o.side}</td>
                    <td>
                      <span className={`chip chip-${o.status.toLowerCase()}`}>{o.status}</span>
                    </td>
                    <td>{Number(o.price).toLocaleString()}</td>
                    <td>{Number(o.filled).toLocaleString()}</td>
                    <td>{Number(o.fee).toFixed(2)}</td>
                    <td>{new Date(o.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncPanel>
    </>
  );
}

/** System Health：真实系统状态 + 数据源。 */
export function SystemPage() {
  const status = useApi(() => dashboardApi.systemStatus(), []);
  const sources = useApi(() => dashboardApi.sources(), []);
  return (
    <>
      <PageHeader title="系统健康" subtitle="真实 D1 / Cron / 数据源状态" />
      <section className="panel">
        <h2>状态</h2>
        <AsyncPanel {...status}>
          {(s) => (
            <div className="stat-grid">
              <StatCard label="环境" value={s.environment} />
              <StatCard label="版本" value={s.version} />
              <StatCard label="D1" value={s.database.status} />
            </div>
          )}
        </AsyncPanel>
      </section>
      <section className="panel">
        <h2>数据源</h2>
        <AsyncPanel {...sources}>
          {(rows) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>数据源</th>
                    <th>名称</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.source_id}>
                      <td>{s.source_id}</td>
                      <td>{s.display_name}</td>
                      <td>
                        <span className={`chip chip-${s.status}`}>{s.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AsyncPanel>
      </section>
    </>
  );
}

/** Settings：受保护页面，显示 Access 状态；本阶段无可变参数。 */
export function SettingsPage() {
  const status = useApi(() => dashboardApi.systemStatus(), []);
  return (
    <>
      <PageHeader title="设置" subtitle="受 Cloudflare Access 保护" />
      <section className="panel">
        <AsyncPanel {...status}>
          {(s) => (
            <div>
              <p>访问保护：{s.access.managementProtected ? "已启用" : "未启用"}</p>
              <p>生产文档保护：{s.access.docsProtectedInProduction ? "已启用" : "未启用"}</p>
              <p className="subtitle">
                本版本无可修改的业务参数；参数修改将在后续版本接入并受权限保护。
              </p>
            </div>
          )}
        </AsyncPanel>
      </section>
    </>
  );
}

/** 组合风控（G3 / ADR-0013）：限额版本、Kill Switch、敞口与对账，全部来自真实端点。 */
export function PortfolioRiskPage() {
  const risk = useApi(() => dashboardApi.portfolioRisk(), []);
  const [actor, setActor] = useState("operator");
  const [reason, setReason] = useState("MANUAL_HALT");
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function toggleKillSwitch(active: boolean) {
    setBusy(true);
    setActionError(null);
    try {
      await dashboardApi.applyKillSwitch({
        action: active ? "ACTIVATE" : "RELEASE",
        actor,
        ...(active ? { reason } : {}),
      });
      risk.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "操作失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="组合风控" subtitle="G3 组合限额、Kill Switch 与事务账本对账（SIM_ONLY）" />
      {actionError && (
        <div className="state state-error" role="alert">
          {actionError}
        </div>
      )}
      <AsyncPanel {...risk}>
        {(d) => (
          <>
            <div className="stat-grid">
              <StatCard label="运行状态" value={d.status === "halted" ? "已冻结" : "正常"} />
              <StatCard label="限额版本" value={`v${d.config.version}`} />
              <StatCard label="组合敞口" value={d.exposure.totalExposure.toLocaleString()} />
              <StatCard label="杠杆率" value={d.exposure.leverageRatio.toFixed(3)} />
              <StatCard label="对账" value={d.reconciliation.consistent ? "零差异" : "存在差异"} />
              <StatCard label="Kill Switch" value={d.killSwitch.active ? "已激活" : "未激活"} />
            </div>

            <section className="panel">
              <h2>一键停机（Kill Switch）</h2>
              <p className="subtitle">
                激活后立即冻结所有模拟新单与业务调度任务；健康探针始终放行。出口采集回推不会误解除人工停机。
              </p>
              <div className="form-row">
                <label>
                  操作者
                  <input value={actor} onChange={(e) => setActor(e.target.value)} maxLength={80} />
                </label>
                <label>
                  停机原因
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={120}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || d.killSwitch.active}
                  onClick={() => toggleKillSwitch(true)}
                >
                  激活停机
                </button>
                <button
                  type="button"
                  disabled={busy || !d.killSwitch.active}
                  onClick={() => toggleKillSwitch(false)}
                >
                  解除停机
                </button>
              </div>
              {d.killSwitch.reason && <p>当前原因：{d.killSwitch.reason}</p>}
            </section>

            <section className="panel">
              <h2>组合限额（v{d.config.version}）</h2>
              <p className="subtitle">变更证据：{d.config.evidence}</p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>约束</th>
                      <th>阈值</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>单笔名义 / 权益</td>
                      <td>{(d.config.limits.maxOrderNotionalPct * 100).toFixed(1)}%</td>
                    </tr>
                    <tr>
                      <td>当日成交名义 / 权益</td>
                      <td>{(d.config.limits.maxDailyNotionalPct * 100).toFixed(1)}%</td>
                    </tr>
                    <tr>
                      <td>组合总敞口 / 权益</td>
                      <td>{(d.config.limits.maxTotalExposurePct * 100).toFixed(1)}%</td>
                    </tr>
                    <tr>
                      <td>单标的集中度</td>
                      <td>{(d.config.limits.maxSingleTokenPct * 100).toFixed(1)}%</td>
                    </tr>
                    <tr>
                      <td>显式相关性组集中度</td>
                      <td>{(d.config.limits.maxCorrelatedGroupPct * 100).toFixed(1)}%</td>
                    </tr>
                    <tr>
                      <td>最大持仓标的数</td>
                      <td>{d.config.limits.maxPositions}</td>
                    </tr>
                    <tr>
                      <td>日止损（禁买）</td>
                      <td>{(d.config.limits.maxDailyLossPct * 100).toFixed(1)}%</td>
                    </tr>
                    <tr>
                      <td>日止盈（告警）</td>
                      <td>{(d.config.limits.takeProfitPct * 100).toFixed(1)}%</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel">
              <h2>显式相关性组</h2>
              {d.correlationGroups.length === 0 ? (
                <p className="subtitle">
                  未配置相关性组，相关性集中度约束不生效（不臆造资产相关性）。
                </p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>标的</th>
                        <th>分组</th>
                        <th>证据</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.correlationGroups.map((g) => (
                        <tr key={g.tokenId}>
                          <td>{g.tokenId}</td>
                          <td>{g.groupId}</td>
                          <td>{g.evidence}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel">
              <h2>当日统计与对账</h2>
              {d.dailyStats.length === 0 ? (
                <p className="subtitle">尚无模拟成交日统计。</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>账户</th>
                        <th>日期</th>
                        <th>成交名义</th>
                        <th>已实现盈亏</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.dailyStats.map((s) => (
                        <tr key={`${s.accountId}-${s.dayKey}`}>
                          <td>{s.accountId}</td>
                          <td>{s.dayKey}</td>
                          <td>{s.notional.toLocaleString()}</td>
                          <td>{s.realizedPnl.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!d.reconciliation.consistent && (
                <p className="subtitle">
                  检测到 {d.reconciliation.discrepancies.length} 个账户对账差异。
                </p>
              )}
            </section>
          </>
        )}
      </AsyncPanel>
    </>
  );
}

/** G4 个人模拟盘执行视图：虚拟资金基线、手工下单、执行周期、拒绝原因与成交回放。 */
export function PaperTradingPage() {
  const state = useApi(() => dashboardApi.paperTradingStatus(), []);
  const [tokenId, setTokenId] = useState("gateio:ETH/USDT");
  const [scope, setScope] = useState<"cex" | "solana">("cex");
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [price, setPrice] = useState("2000");
  const [amount, setAmount] = useState("0.1");
  const [strategyVersion, setStrategyVersion] = useState("ring_score@1.0.0");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [replay, setReplay] = useState<{
    orderId: string;
    entries: Array<{ id: string; action: string; detail: string; createdAt: number }>;
  } | null>(null);

  async function runGuarded(action: () => Promise<void>) {
    setBusy(true);
    setActionError(null);
    setActionInfo(null);
    try {
      await action();
      state.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "操作失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  function submitManualOrder() {
    const parsedPrice = Number(price);
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedPrice) || !Number.isFinite(parsedAmount)) {
      setActionError("价格与数量必须为有效数字。");
      return;
    }
    void runGuarded(async () => {
      const result = await dashboardApi.submitPaperOrder({
        clientOrderId: `dashboard-${crypto.randomUUID().slice(0, 12)}`,
        tokenId,
        scope,
        side,
        price: parsedPrice,
        amount: parsedAmount,
        strategyVersion,
      });
      setActionInfo(
        result.reason
          ? `订单被拒绝：${result.reason}`
          : result.duplicate
            ? "重复订单，未重复记账。"
            : `订单 ${result.order?.status ?? "已提交"}，成交 ${result.order?.filled ?? 0}。`,
      );
    });
  }

  function showReplay(orderId: string) {
    void runGuarded(async () => {
      const entries = await dashboardApi.replayPaperOrder(orderId);
      setReplay({ orderId, entries });
    });
  }

  return (
    <>
      <PageHeader
        title="模拟盘"
        subtitle="G4 个人小规模纸面执行：虚拟资金、组合风控前置、保守撮合与账本对账（SIM_ONLY）"
      />
      {actionError && (
        <div className="state state-error" role="alert">
          {actionError}
        </div>
      )}
      {actionInfo && <p className="ok-line">{actionInfo}</p>}
      <AsyncPanel {...state}>
        {(d) => (
          <>
            <div className="stat-grid">
              <StatCard label="资金基线版本" value={`v${d.baseline.version}`} />
              <StatCard label="虚拟资金" value={d.account?.cash.toLocaleString() ?? "未初始化"} />
              <StatCard label="对账" value={d.reconciliation.consistent ? "零差异" : "存在差异"} />
              <StatCard label="最近订单" value={String(d.recentOrders.length)} />
              <StatCard label="执行事件" value={String(d.recentEvents.length)} />
              <StatCard label="实时策略" value={String(d.liveStrategies.length)} />
            </div>

            <section className="panel">
              <h2>执行周期</h2>
              <p className="subtitle">
                基线 {d.baseline.initialCash.toLocaleString()} USDT，费用 taker{" "}
                {(d.baseline.feeTaker * 100).toFixed(3)}%，保守滑点 {d.baseline.slippageBps} bps。
                证据：{d.baseline.evidence}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runGuarded(async () => {
                    const summary = await dashboardApi.runPaperCycle();
                    setActionInfo(
                      `执行周期：评估 ${summary.signalsEvaluated}、提交 ${summary.ordersSubmitted}、成交 ${summary.ordersFilled}、拒绝 ${summary.rejected}。`,
                    );
                  })
                }
              >
                执行一轮（三策略信号 → 模拟下单）
              </button>
            </section>

            <section className="panel">
              <h2>手工模拟下单</h2>
              <div className="form-row">
                <label>
                  标的
                  <input value={tokenId} onChange={(e) => setTokenId(e.target.value)} />
                </label>
                <label>
                  范围
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value as "cex" | "solana")}
                  >
                    <option value="cex">cex</option>
                    <option value="solana">solana</option>
                  </select>
                </label>
                <label>
                  方向
                  <select value={side} onChange={(e) => setSide(e.target.value as "BUY" | "SELL")}>
                    <option value="BUY">BUY</option>
                    <option value="SELL">SELL</option>
                  </select>
                </label>
                <label>
                  价格
                  <input value={price} onChange={(e) => setPrice(e.target.value)} />
                </label>
                <label>
                  数量
                  <input value={amount} onChange={(e) => setAmount(e.target.value)} />
                </label>
                <label>
                  策略版本
                  <input
                    value={strategyVersion}
                    onChange={(e) => setStrategyVersion(e.target.value)}
                  />
                </label>
              </div>
              <button type="button" disabled={busy} onClick={submitManualOrder}>
                提交模拟单
              </button>
            </section>

            <section className="panel">
              <h2>最近模拟订单</h2>
              {d.recentOrders.length === 0 ? (
                <p className="subtitle">尚无模拟订单。</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>订单</th>
                        <th>标的</th>
                        <th>方向</th>
                        <th>状态</th>
                        <th>成交均价</th>
                        <th>成交量</th>
                        <th>费用</th>
                        <th>策略版本</th>
                        <th>回放</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.recentOrders.map((o) => (
                        <tr key={o.orderId}>
                          <td>{o.orderId.slice(0, 8)}</td>
                          <td>{o.tokenId}</td>
                          <td>{o.side}</td>
                          <td>{o.status}</td>
                          <td>{o.price.toFixed(4)}</td>
                          <td>{o.filled.toFixed(6)}</td>
                          <td>{o.fee.toFixed(6)}</td>
                          <td>{o.strategyVersion}</td>
                          <td>
                            <button type="button" onClick={() => showReplay(o.orderId)}>
                              审计
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {replay && (
                <div className="table-wrap">
                  <h3>订单 {replay.orderId.slice(0, 8)} 审计回放</h3>
                  {replay.entries.length === 0 ? (
                    <p className="subtitle">无审计条目。</p>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>动作</th>
                          <th>详情</th>
                          <th>时间</th>
                        </tr>
                      </thead>
                      <tbody>
                        {replay.entries.map((e) => (
                          <tr key={e.id}>
                            <td>{e.action}</td>
                            <td>{e.detail}</td>
                            <td>{new Date(e.createdAt).toISOString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </section>

            <section className="panel">
              <h2>执行与拒绝事件</h2>
              {d.recentEvents.length === 0 ? (
                <p className="subtitle">尚无执行事件。</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>客户端订单号</th>
                        <th>标的</th>
                        <th>方向</th>
                        <th>状态</th>
                        <th>拒绝原因</th>
                        <th>策略版本</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.recentEvents.map((e) => (
                        <tr key={e.id}>
                          <td>{e.clientOrderId}</td>
                          <td>{e.tokenId}</td>
                          <td>{e.side}</td>
                          <td>{e.status}</td>
                          <td>{e.reason ?? "—"}</td>
                          <td>{e.strategyVersion}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel">
              <h2>实时策略决策统计</h2>
              {d.liveStrategies.length === 0 ? (
                <p className="subtitle">尚无实时策略信号。</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>策略 / 版本</th>
                        <th>信号数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.liveStrategies.map((s) => (
                        <tr key={s.strategyId}>
                          <td>{s.strategyId}</td>
                          <td>{s.decisions}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </AsyncPanel>
    </>
  );
}
