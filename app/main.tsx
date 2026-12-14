import { role } from "./gas-api";
import { Viewer } from "./access";
import { createRoot } from "react-dom/client";
import FarmDashboard from "./farm-dashboard";
import LoginGate from "./login-gate";
import "./globals.css";
import "./operation-styles.css";
import "./cultivation-overview.css";

function Workspace() { return role() === "viewer" ? <Viewer /> : <FarmDashboard />; }

createRoot(document.getElementById("root")!).render(
  <LoginGate>
    <Workspace />
  </LoginGate>,
);
