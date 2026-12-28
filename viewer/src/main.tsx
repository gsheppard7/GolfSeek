import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Base styles load first so CSS imported by components can build on them.
import "./styles.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
