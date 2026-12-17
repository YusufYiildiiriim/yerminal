import React from "react";
import ReactDOM from "react-dom/client";

// WebKitGTK (Linux) draws native selects with the GTK theme; this flag scopes the select reset in themes.css to it.
if (/Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)) document.documentElement.dataset.platform = "linux";

const root = () => ReactDOM.createRoot(document.getElementById("root")!);

if (window.location.hash === "#bridge-approval") {
  // The separate approval window renders only its card: no app shell, no terminals, no other listeners.
  void import("./features/bridge/BridgeApprovalWindow").then(({ BridgeApprovalWindow }) => {
    root().render(
      <React.StrictMode>
        <BridgeApprovalWindow />
      </React.StrictMode>,
    );
  });
} else if (import.meta.env.DEV && window.location.hash === "#diff-view-mock") {
  // Dev-only fixture: open with #diff-view-mock to inspect DiffView in isolation.
  void import("./dev/DiffMock").then(({ DiffMock }) => {
    root().render(
      <React.StrictMode>
        <div className="app-shell" data-theme="obsidian" style={{ height: "100vh" }}>
          <DiffMock />
        </div>
      </React.StrictMode>,
    );
  });
} else {
  void import("./App").then(({ default: App }) => {
    root().render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  });
}
