import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { useApi } from "./hooks/useApi";
import { dashboardApi } from "./lib/api/client";
import {
  MarketsPage,
  OverviewPage,
  PaperTradingPage,
  PortfolioPage,
  PortfolioRiskPage,
  SettingsPage,
  SignalsPage,
  SystemPage,
  TokenDetailPage,
  TokensPage,
  TradesPage,
} from "./pages/Pages";

/** 应用根：九类页面路由 + 布局（版本/环境来自真实 /system/info）。 */
export function App() {
  return (
    <BrowserRouter basename="/dashboard">
      <AppShell />
    </BrowserRouter>
  );
}

function AppShell() {
  const info = useApi(() => dashboardApi.systemInfo(), []);
  return (
    <Layout version={info.data?.version} environment={info.data?.environment}>
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/markets" element={<MarketsPage />} />
        <Route path="/tokens" element={<TokensPage />} />
        <Route path="/tokens/:tokenId" element={<TokenDetailPage />} />
        <Route path="/signals" element={<SignalsPage />} />
        <Route path="/portfolio" element={<PortfolioPage />} />
        <Route path="/portfolio-risk" element={<PortfolioRiskPage />} />
        <Route path="/paper-trading" element={<PaperTradingPage />} />
        <Route path="/trades" element={<TradesPage />} />
        <Route path="/system" element={<SystemPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    </Layout>
  );
}
