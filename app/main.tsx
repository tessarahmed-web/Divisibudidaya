import { role } from "./gas-api";
import { simulation } from "./simulation";
import { PracticeBar } from "./practice-bar";
import { Viewer } from "./access";
import { createRoot } from "react-dom/client";
import FarmDashboard from "./farm-dashboard";
import LoginGate from "./login-gate";
import "./globals.css";
import "./operation-styles.css";
import "./cultivation-overview.css";

function Workspace() { return role() === "viewer" ? <Viewer /> : <FarmDashboard />; }

if (simulation) document.title = "SIMULASI | Sirtanio Budidaya";
createRoot(document.getElementById("root")!).render(simulation ?
  <div className="practice-shell"><PracticeBar /><Workspace /></div> :
  <LoginGate>
    <Workspace />
  </LoginGate>,
);
