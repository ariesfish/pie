import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./styles/tokens.css";
import "./styles/app.css";
import "./i18n/index";
import { App } from "./App";

const rootEl = document.getElementById("root");
if (!rootEl) {
	throw new Error("Missing #root mount container");
}

createRoot(rootEl).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
