// SPDX-License-Identifier: Apache-2.0
import "@battalion/crud/styles.css";
import { connect } from "@battalionos/app-api";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Under the OS: the OS's files. In a plain browser (`pnpm dev`): the SDK's local backend, kept in localStorage.
const bos = connect({
  local: { storage: typeof localStorage === "undefined" ? undefined : localStorage, storageKey: "crud-blog" },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App bos={bos} />
  </StrictMode>,
);
