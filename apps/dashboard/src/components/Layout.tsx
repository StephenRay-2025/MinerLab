import { NavLink, useLocation } from "react-router-dom";
import type { ReactNode } from "react";

const NAV = [
  { to: "/", label: "概览", end: true },
  { to: "/markets", label: "市场" },
  { to: "/tokens", label: "代币" },
  { to: "/signals", label: "信号" },
  { to: "/portfolio", label: "组合" },
  { to: "/portfolio-risk", label: "风控" },
  { to: "/paper-trading", label: "模拟盘" },
  { to: "/trades", label: "交易" },
  { to: "/system", label: "系统" },
  { to: "/settings", label: "设置" },
];

/** 主布局：桌面侧栏 + 移动顶部导航；版本号与环境标识来自真实 API。 */
export function Layout({
  children,
  version,
  environment,
}: {
  children: ReactNode;
  version?: string;
  environment?: string;
}) {
  const location = useLocation();
  const current = NAV.find((n) =>
    n.end ? location.pathname === n.to : location.pathname.startsWith(n.to),
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">M</span>
          <span>MemeLab</span>
        </div>
        <nav className="nav" aria-label="主导航">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="brand-foot">
          <span>v{version ?? "—"}</span>
          <span className="env-chip">{environment ?? "unknown"}</span>
        </div>
      </aside>

      <main className="main">
        <header className="mobile-header">
          <span className="brand-mark">M</span>
          <span>{current?.label ?? "MemeLab"}</span>
        </header>
        <nav className="mobile-nav" aria-label="移动导航">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `mobile-nav-item${isActive ? " active" : ""}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="content">{children}</div>
      </main>
    </div>
  );
}
