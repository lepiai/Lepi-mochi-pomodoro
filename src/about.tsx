import { createRoot } from "react-dom/client";
import { AboutApp } from "./components/about/AboutApp";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<AboutApp />);
}
