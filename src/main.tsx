import { createRoot } from "react-dom/client";
import { PetWindow } from "./components/pet/PetWindow";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<PetWindow />);
}
