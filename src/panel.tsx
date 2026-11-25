import { createRoot } from "react-dom/client";
import { PanelApp } from "./components/panel/PanelApp";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<PanelApp />);
}
