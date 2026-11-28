import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "./state/StoreContext";
import { DesktopMini } from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      <DesktopMini />
    </StoreProvider>
  </StrictMode>
);
