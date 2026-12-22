import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { normalizeWsUrl } from "../lib/connection-params";
import { useDaemonStore } from "../stores/daemon-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { THEME_LIST } from "../styles/themes";

export interface ConnectScreenProps {
	initialUrl: string;
	initialToken: string;
	initialWorkspace: string;
}

export function ConnectScreen({
	initialUrl,
	initialToken,
	initialWorkspace,
}: ConnectScreenProps) {
	const { t } = useTranslation();
	const status = useDaemonStore((s) => s.status);
	const daemonErrorKind = useDaemonStore((s) => s.errorKind);
	const daemonError = useDaemonStore((s) => s.error);
	const connect = useDaemonStore((s) => s.connect);
	const themeId = useShellUiStore((s) => s.theme);
	const setTheme = useShellUiStore((s) => s.setTheme);

	const [url, setUrl] = useState(initialUrl);
	const [token, setToken] = useState(initialToken);
	const [workspace, setWorkspace] = useState(initialWorkspace);
	const [validationError, setValidationError] = useState<string | null>(null);

	const busy = status === "connecting";

	const handleSubmit = (ev: FormEvent) => {
		ev.preventDefault();
		setValidationError(null);
		if (!normalizeWsUrl(url)) {
			setValidationError(t("connect.invalidUrl"));
			return;
		}
		if (!token.trim()) {
			setValidationError(t("connect.missingToken"));
			return;
		}
		void connect(url, token.trim(), workspace.trim() || undefined);
	};

	const errorText =
		validationError ??
		(daemonErrorKind === "invalid_url" ? t("connect.invalidUrl") : daemonError);

	return (
		<div className="connect-shell" data-testid="connect-screen">
			<header className="topbar">
				<div className="topbar-left">
					<div className="brand-mark">
						<span className="brand-glyph mono" aria-hidden="true">
							π
						</span>
						<span className="brand-name">Pie</span>
					</div>
				</div>
				<div className="topbar-right">
					<div className="seg-track seg-track-inline" role="group" aria-label="Theme">
						{THEME_LIST.map((item) => (
							<button
								key={item.id}
								type="button"
								className={`seg-btn${item.id === themeId ? " active" : ""}`}
								onClick={() => setTheme(item.id)}
								aria-pressed={item.id === themeId}
							>
								<span className="swatch" style={{ background: item.swatch }} />
								<span>{item.label}</span>
							</button>
						))}
					</div>
				</div>
			</header>

			<main className="connect-main dot-bg">
				<form className="connect-card" onSubmit={handleSubmit}>
					<div className="connect-header">
						<span className="connect-glyph mono" aria-hidden="true">
							π
						</span>
						<div>
							<h1 className="connect-title">{t("connect.title")}</h1>
							<p className="connect-sub">{t("connect.subtitle")}</p>
						</div>
					</div>

					<div className="field">
						<label htmlFor="pie-daemon-url">{t("connect.daemonUrl")}</label>
						<input
							id="pie-daemon-url"
							className="mono"
							type="text"
							value={url}
							onChange={(e) => setUrl(e.target.value)}
							placeholder={t("connect.daemonUrlPlaceholder")}
							autoComplete="off"
						/>
					</div>

					<div className="field">
						<label htmlFor="pie-daemon-token">{t("connect.token")}</label>
						<input
							id="pie-daemon-token"
							className="mono"
							type="password"
							value={token}
							onChange={(e) => setToken(e.target.value)}
							placeholder={t("connect.tokenPlaceholder")}
							autoComplete="off"
						/>
					</div>

					<div className="field">
						<label htmlFor="pie-workspace-path">{t("connect.workspace")}</label>
						<input
							id="pie-workspace-path"
							className="mono"
							type="text"
							value={workspace}
							onChange={(e) => setWorkspace(e.target.value)}
							placeholder={t("connect.workspacePlaceholder")}
							autoComplete="off"
						/>
					</div>

					{errorText ? (
						<div className="error-inline" role="alert">
							{errorText}
						</div>
					) : null}

					<button type="submit" className="btn btn-accent" disabled={busy}>
						{busy ? t("common.connecting") : t("connect.submit")}
					</button>

					<p className="connect-tip mono">{t("connect.tip")}</p>
				</form>
			</main>
		</div>
	);
}
