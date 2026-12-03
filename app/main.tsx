import { createRoot } from "react-dom/client";
import FarmDashboard from "./farm-dashboard";
import "./globals.css";
import "./operation-styles.css";
import "./cultivation-overview.css";

createRoot(document.getElementById("root")!).render(<FarmDashboard />);
