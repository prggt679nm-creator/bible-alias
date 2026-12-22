import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AliasGame } from "@/components/alias-game";
import { OfflineReady } from "@/components/offline-ready";
import "./styles.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <OfflineReady />
      <AliasGame />
    </StrictMode>,
  );
}
