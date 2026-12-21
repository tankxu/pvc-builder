import React from "react";
import { createRoot } from "react-dom/client";
import { configureManifold } from "@pvc/core/cad";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import App from "./App.tsx";
import "./styles.css";

configureManifold({ locateFile: () => wasmUrl });

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
