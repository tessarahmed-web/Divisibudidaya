import "./gas-api";
import { createRoot } from "react-dom/client";
import FarmDashboard from "./farm-dashboard";
import LoginGate from "./login-gate";
import "./globals.css";
import "./operation-styles.css";
import "./cultivation-overview.css";

createRoot(document.getElementById("root")!).render(
  <LoginGate>
    <FarmDashboard />
  </LoginGate>,
);
