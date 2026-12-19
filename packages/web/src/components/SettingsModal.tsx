import {
	useCallback,
	useEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
	type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, ChevronRight, Plus, RefreshCw, Trash2, X } from "lucide-react";
import {
	MODEL_PROVIDER_ID_PATTERN,
	type CommandResult,
	type ConfigFile,
	type ModelProviderDraft,
	type ModelProviderModelDraft,
} from "@pie/protocol";

import { setWebLocale, type WebLocale } from "../i18n/index";
import {
	createInitialConfigDocState,
	isConfigConflictError,
	reduceConfigDocState,
} from "../lib/settings-cas";
import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { THEME_LIST } from "../styles/themes";
import { PackagesInspectorPanel } from "./Inspector";

export interface SettingsModalProps {
	open: boolean;
	onClose: () => void;
}

type SettingsTab = "general" | "theme" | "models" | "extensions";
type ConfigOverview = CommandResult<"config.overview">;
type ResourcesOverview = CommandResult<"resources.overview">;

interface UnifiedProviderModel {
	id: string;
	name: string;
	contextWindow?: number;
}

interface UnifiedProviderGroup {
	id: string;
	name?: string;
	baseUrl?: string;
	source: "custom" | "auth";
	customDetail?: ConfigOverview["models"]["details"][number];
	models: UnifiedProviderModel[];
}

function parseModelsText(raw: string): ModelProviderModelDraft[] {
	const out: ModelProviderModelDraft[] = [];
	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const parts = trimmed.split(",").map((p) => p.trim());
		const id = parts[0] ?? "";
		if (!id) continue;
		const model: ModelProviderModelDraft = { id };
		if (parts[1]) model.name = parts[1];
		if (parts[2] && Number.isFinite(Number(parts[2]))) model.contextWindow = Number(parts[2]);
		if (parts[3] && Number.isFinite(Number(parts[3]))) model.maxTokens = Number(parts[3]);
		out.push(model);
	}
	return out;
}

function formatModelsText(models: ModelProviderModelDraft[]): string {
	return models
		.map((m) =>
			[
				m.id,
				m.name ?? "",
				m.contextWindow !== undefined ? String(m.contextWindow) : "",
				m.maxTokens !== undefined ? String(m.maxTokens) : "",
			]
				.join(", ")
				.replace(/(,\s*)+$/, ""),
		)
		.join("\n");
}

function fmtContext(n?: number): string | null {
	if (!n || !Number.isFinite(n)) return null;
	return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

function ConfigJsonEditor({
	file,
	title,
	primary = true,
	reloadSignal = 0,
	collapsible = false,
	defaultExpanded = true,
	toggleTestId,
	onApplied,
}: {
	file: ConfigFile;
	title: string;
	primary?: boolean;
	reloadSignal?: number;
	collapsible?: boolean;
	defaultExpanded?: boolean;
	toggleTestId?: string;
	onApplied?: () => void;
}) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const [expanded, setExpanded] = useState(collapsible ? defaultExpanded : true);
	const [state, dispatch] = useReducer(
		reduceConfigDocState,
		undefined,
		createInitialConfigDocState,
	);

	const load = useCallback(async () => {
		if (!conn) return;
		dispatch({ type: "loadStarted" });
		try {
			const res = await conn.request("config.read", { file });
			dispatch({ type: "loaded", content: res.content, revision: res.revision });
		} catch (err) {
			dispatch({
				type: "loadFailed",
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}, [conn, file]);

	useEffect(() => {
		void load();
	}, [load, reloadSignal]);

	const save = async (forceOverwrite = false) => {
		if (!conn || state.saving) return;
		if (!forceOverwrite && state.revision === null) return;
		const snapshot = state.draft;
		dispatch({ type: "saveStarted" });
		try {
			const written = await conn.request("config.write", {
				file,
				content: snapshot,
				expectedRevision: forceOverwrite ? undefined : (state.revision ?? undefined),
			});
			// Commit written revision before config.apply so an apply error never causes a false CAS conflict.
			try {
				const applied = await conn.request("config.apply", { files: [file] });
				const appliedCount = applied.sessions.filter((s) => s.status === "applied").length;
				dispatch({
					type: "saveSucceeded",
					savedContent: snapshot,
					revision: written.revision,
					notice: t("settings.general.applied", { count: appliedCount }),
				});
			} catch (applyErr) {
				dispatch({
					type: "saveSucceeded",
					savedContent: snapshot,
					revision: written.revision,
				});
				dispatch({
					type: "saveFailed",
					error: applyErr instanceof Error ? applyErr.message : String(applyErr),
				});
			}
			onApplied?.();
		} catch (err) {
			if (isConfigConflictError(err)) {
				dispatch({ type: "saveConflict" });
			} else {
				dispatch({
					type: "saveFailed",
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	};

	const saveBtnClass = primary && !state.conflict ? "btn btn-accent" : "btn btn-sec";

	return (
		<div className="settings-section" data-testid={`config-editor-${file}`}>
			<div className="provider-head">
				{collapsible ? (
					<button
						type="button"
						className="collapse-section-btn"
						aria-expanded={expanded}
						data-testid={toggleTestId ?? `config-toggle-${file}`}
						onClick={() => setExpanded((v) => !v)}
					>
						{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
						<span>{title}</span>
					</button>
				) : (
					<h3 className="mono">{title}</h3>
				)}
				{expanded ? (
					<div className="banner-actions">
						<button
							type="button"
							className="mini-btn"
							aria-label={t("settings.general.reload")}
							onClick={() => void load()}
						>
							<RefreshCw size={12} />
						</button>
						<button
							type="button"
							className={saveBtnClass}
							data-testid={`config-save-${file}`}
							disabled={state.saving || !state.dirty || state.conflict || state.revision === null}
							onClick={() => void save(false)}
						>
							{t("settings.general.saveAndApply")}
						</button>
					</div>
				) : null}
			</div>

			{expanded ? (
				<>
					{state.conflict ? (
						<div className="banner-strip warn" role="alert" data-testid={`config-conflict-${file}`}>
							<span>{t("settings.general.conflictBanner")}</span>
							<div className="banner-actions">
								<button type="button" className="btn btn-sec" onClick={() => void load()}>
									{t("settings.general.reload")}
								</button>
								<button type="button" className="btn btn-accent" onClick={() => void save(true)}>
									{t("settings.general.forceOverwrite")}
								</button>
							</div>
						</div>
					) : null}

					{state.error ? (
						<div className="error-inline" role="alert">
							{state.error}
						</div>
					) : null}

					{state.savedNotice ? (
						<div className="ok-inline" role="status">
							{state.savedNotice}
						</div>
					) : null}

					<textarea
						className="json-editor mono"
						aria-label={title}
						data-testid={`config-textarea-${file}`}
						value={state.draft}
						disabled={state.loading}
						onChange={(e) => dispatch({ type: "edited", content: e.target.value })}
					/>
				</>
			) : null}
		</div>
	);
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
	const { t, i18n } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const status = useDaemonStore((s) => s.status);
	const wsUrl = useDaemonStore((s) => s.wsUrl);
	const token = useDaemonStore((s) => s.token);
	const piVersion = useDaemonStore((s) => s.piVersion);
	const piAgentDir = useDaemonStore((s) => s.piAgentDir);
	const activeWorkspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const modelsByWorkspace = useDaemonStore((s) => s.modelsByWorkspace);
	const globalModels = useDaemonStore((s) => s.globalModels);
	const refreshModels = useDaemonStore((s) => s.refreshModels);
	const refreshConfigDefaults = useDaemonStore((s) => s.refreshConfigDefaults);
	const connect = useDaemonStore((s) => s.connect);
	const disconnect = useDaemonStore((s) => s.disconnect);

	const activeSessionId = useSessionStore((s) => s.activeSessionId);
	const themeId = useShellUiStore((s) => s.theme);
	const setTheme = useShellUiStore((s) => s.setTheme);

	const [tab, setTab] = useState<SettingsTab>("general");
	const [overview, setOverview] = useState<ConfigOverview | null>(null);
	const [resources, setResources] = useState<ResourcesOverview | null>(null);
	const [modelsError, setModelsError] = useState<string | null>(null);
	const [modelsNotice, setModelsNotice] = useState<string | null>(null);
	const [providerBusy, setProviderBusy] = useState(false);
	const [modelsReloadSignal, setModelsReloadSignal] = useState(0);
	const [settingsReloadSignal, setSettingsReloadSignal] = useState(0);
	const [expandedRuntimeGroups, setExpandedRuntimeGroups] = useState<Record<string, boolean>>({});

	// Provider CRUD form state
	const [editingProvider, setEditingProvider] = useState<boolean>(false);
	const [isEditingExisting, setIsEditingExisting] = useState<boolean>(false);
	const [provId, setProvId] = useState("");
	const [provName, setProvName] = useState("");
	const [provBaseUrl, setProvBaseUrl] = useState("");
	const [provApi, setProvApi] = useState("openai-completions");
	const [provApiKey, setProvApiKey] = useState("");
	const [provModelsText, setProvModelsText] = useState("");

	const closeBtnRef = useRef<HTMLButtonElement | null>(null);
	const prevFocusRef = useRef<HTMLElement | null>(null);

	const loadOverview = useCallback(async () => {
		if (!conn) return;
		try {
			const res = await conn.request("config.overview", {});
			setOverview(res);
		} catch (err) {
			setModelsError(err instanceof Error ? err.message : String(err));
		}
	}, [conn]);

	const loadResources = useCallback(async () => {
		if (!conn || !activeSessionId) {
			setResources(null);
			return;
		}
		try {
			const res = await conn.request("resources.overview", {
				sessionId: activeSessionId,
				workspaceId: activeWorkspaceId ?? undefined,
			} as unknown as { workspaceId?: string });
			setResources(res);
		} catch {
			setResources(null);
		}
	}, [conn, activeSessionId, activeWorkspaceId]);

	useEffect(() => {
		if (!open) return;
		prevFocusRef.current = document.activeElement as HTMLElement | null;
		window.setTimeout(() => closeBtnRef.current?.focus(), 0);
		void loadOverview();
		void loadResources();
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === "Escape") {
				ev.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			prevFocusRef.current?.focus?.();
		};
	}, [open, loadOverview, loadResources, onClose]);

	const wsCatalog = activeWorkspaceId ? modelsByWorkspace[activeWorkspaceId] : undefined;
	const catalog = wsCatalog && wsCatalog.length > 0 ? wsCatalog : globalModels;

	// Merge auth-authenticated providers (from catalog) and models.json custom providers
	// into one unified per-provider list so users do not hunt across two sections.
	const unifiedProviders = useMemo<UnifiedProviderGroup[]>(() => {
		const map = new Map<string, UnifiedProviderGroup>();
		const customDetails = overview?.models.details ?? [];
		for (const p of customDetails) {
			map.set(p.id, {
				id: p.id,
				name: p.name,
				baseUrl: p.baseUrl,
				source: "custom",
				customDetail: p,
				models: p.models.map((m) => ({
					id: m.id,
					name: m.name ?? m.id,
					contextWindow: m.contextWindow,
				})),
			});
		}
		for (const m of catalog) {
			const existing = map.get(m.provider);
			if (existing) {
				if (!existing.models.some((x) => x.id === m.id)) {
					existing.models.push({
						id: m.id,
						name: m.name || m.id,
						contextWindow: m.contextWindow,
					});
				}
			} else {
				map.set(m.provider, {
					id: m.provider,
					source: "auth",
					models: [
						{
							id: m.id,
							name: m.name || m.id,
							contextWindow: m.contextWindow,
						},
					],
				});
			}
		}
		return [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
	}, [overview, catalog]);

	if (!open) return null;

	const openNewProviderForm = () => {
		setModelsError(null);
		setModelsNotice(null);
		setIsEditingExisting(false);
		setProvId("");
		setProvName("");
		setProvBaseUrl("");
		setProvApi("openai-completions");
		setProvApiKey("");
		setProvModelsText("");
		setEditingProvider(true);
	};

	const openEditProviderForm = (p: ConfigOverview["models"]["details"][number]) => {
		setModelsError(null);
		setModelsNotice(null);
		setIsEditingExisting(true);
		setProvId(p.id);
		setProvName(p.name ?? "");
		setProvBaseUrl(p.baseUrl ?? "");
		setProvApi(p.api ?? "openai-completions");
		setProvApiKey("");
		setProvModelsText(formatModelsText(p.models));
		setEditingProvider(true);
	};

	const handleSaveProvider = async (ev: FormEvent) => {
		ev.preventDefault();
		if (!conn) return;
		setModelsError(null);
		setModelsNotice(null);
		const cleanId = provId.trim();
		if (!MODEL_PROVIDER_ID_PATTERN.test(cleanId)) {
			setModelsError(t("settings.models.invalidProviderId"));
			return;
		}
		const models = parseModelsText(provModelsText);
		if (models.length === 0) {
			setModelsError(t("settings.models.needModel"));
			return;
		}

		const draft: ModelProviderDraft = {
			id: cleanId,
			name: provName.trim() || undefined,
			baseUrl: provBaseUrl.trim() || undefined,
			api: provApi.trim() || undefined,
			...(provApiKey.trim() ? { apiKey: provApiKey.trim() } : {}),
			models,
		};

		setProviderBusy(true);
		try {
			await conn.request("config.models.upsertProvider", {
				draft,
				expectedRevision: overview?.files.models.revision,
			});
			const applied = await conn.request("config.apply", { files: ["models"] });
			const appliedCount = applied.sessions.filter((s) => s.status === "applied").length;
			setEditingProvider(false);
			setModelsNotice(t("settings.general.applied", { count: appliedCount }));
			setModelsReloadSignal((n) => n + 1);
			await loadOverview();
			if (activeWorkspaceId) void refreshModels(activeWorkspaceId);
		} catch (err) {
			setModelsError(err instanceof Error ? err.message : String(err));
		} finally {
			setProviderBusy(false);
		}
	};

	const handleRemoveProvider = async (providerId: string) => {
		if (!conn) return;
		setProviderBusy(true);
		setModelsError(null);
		setModelsNotice(null);
		try {
			await conn.request("config.models.removeProvider", {
				providerId,
				expectedRevision: overview?.files.models.revision,
			});
			const applied = await conn.request("config.apply", { files: ["models"] });
			const appliedCount = applied.sessions.filter((s) => s.status === "applied").length;
			setModelsNotice(t("settings.general.applied", { count: appliedCount }));
			setModelsReloadSignal((n) => n + 1);
			await loadOverview();
			if (activeWorkspaceId) void refreshModels(activeWorkspaceId);
		} catch (err) {
			setModelsError(err instanceof Error ? err.message : String(err));
		} finally {
			setProviderBusy(false);
		}
	};

	const handleSetDefaultModel = async (provider: string, model: string) => {
		if (!conn) return;
		setProviderBusy(true);
		setModelsError(null);
		setModelsNotice(null);
		try {
			await conn.request("config.models.setDefault", {
				provider,
				model,
				expectedRevision: overview?.files.settings.revision,
			});
			const applied = await conn.request("config.apply", { files: ["settings"] });
			const appliedCount = applied.sessions.filter((s) => s.status === "applied").length;
			setModelsNotice(t("settings.general.applied", { count: appliedCount }));
			setSettingsReloadSignal((n) => n + 1);
			void refreshConfigDefaults();
			await loadOverview();
		} catch (err) {
			setModelsError(err instanceof Error ? err.message : String(err));
		} finally {
			setProviderBusy(false);
		}
	};

	const currentLocale: WebLocale = i18n.language === "zh-CN" ? "zh-CN" : "en";
	const defaultProvider = overview?.settings.defaultProvider;
	const defaultModelId = overview?.settings.defaultModel;
	const defaultModelObj =
		defaultProvider && defaultModelId
			? unifiedProviders
					.find((p) => p.id === defaultProvider)
					?.models.find((m) => m.id === defaultModelId)
			: undefined;

	return (
		<div
			className="modal-backdrop"
			role="presentation"
			onMouseDown={(ev) => {
				if (ev.target === ev.currentTarget) onClose();
			}}
		>
			<div
				className="settings-dialog"
				role="dialog"
				aria-modal="true"
				aria-label={t("settings.title")}
				data-testid="settings-modal"
			>
				<div className="settings-head">
					<h2>{t("settings.title")}</h2>
					<button
						ref={closeBtnRef}
						type="button"
						className="icon-btn"
						aria-label={t("settings.closeLabel")}
						data-testid="settings-close-btn"
						onClick={onClose}
					>
						<X size={16} />
					</button>
				</div>

				<div className="settings-body">
					<nav className="settings-nav" role="tablist" aria-label={t("settings.title")}>
						{(["general", "theme", "models", "extensions"] as const).map((item) => (
							<button
								key={item}
								type="button"
								role="tab"
								aria-selected={tab === item}
								data-testid={`settings-tab-${item}`}
								className={`menu-item${tab === item ? " active" : ""}`}
								onClick={() => setTab(item)}
							>
								<span>{t(`settings.tabs.${item}`)}</span>
							</button>
						))}
					</nav>

					<div className="settings-content">
						{tab === "general" ? (
							<>
								<section className="settings-section">
									<div className="provider-head">
										<h3>{t("settings.general.connectionTitle")}</h3>
										<div className="banner-actions">
											<button
												type="button"
												className="btn btn-sec"
												disabled={!wsUrl || !token || status === "connecting"}
												onClick={() => {
													if (wsUrl && token) {
														void connect(wsUrl, token, activeWorkspaceId ?? undefined);
													}
												}}
											>
												<RefreshCw size={12} />
												<span>{t("common.reconnect")}</span>
											</button>
											<button
												type="button"
												className="btn btn-sec"
												onClick={() => {
													onClose();
													disconnect();
												}}
											>
												{t("common.disconnect")}
											</button>
										</div>
									</div>
									<div className="perm-args mono">
										<div className="perm-arg-row">
											<span className="perm-k">{t("settings.general.statusLabel")}</span>
											<span className="perm-v">{status}</span>
										</div>
										<div className="perm-arg-row">
											<span className="perm-k">{t("settings.general.daemonLabel")}</span>
											<span className="perm-v">{wsUrl ?? "—"}</span>
										</div>
										<div className="perm-arg-row">
											<span className="perm-k">{t("settings.general.piVersion")}</span>
											<span className="perm-v">{piVersion ?? "—"}</span>
										</div>
										<div className="perm-arg-row">
											<span className="perm-k">{t("settings.general.agentDir")}</span>
											<span className="perm-v">{overview?.agentDir ?? piAgentDir ?? "—"}</span>
										</div>
									</div>
								</section>

								<section className="settings-section">
									<h3>{t("settings.general.languageTitle")}</h3>
									<div className="banner-actions">
										<button
											type="button"
											className={`theme-tile${currentLocale === "en" ? " active" : ""}`}
											aria-pressed={currentLocale === "en"}
											data-testid="settings-lang-en"
											onClick={() => setWebLocale("en")}
										>
											<span>English</span>
											{currentLocale === "en" ? <Check size={13} /> : null}
										</button>
										<button
											type="button"
											className={`theme-tile${currentLocale === "zh-CN" ? " active" : ""}`}
											aria-pressed={currentLocale === "zh-CN"}
											data-testid="settings-lang-zh"
											onClick={() => setWebLocale("zh-CN")}
										>
											<span>简体中文</span>
											{currentLocale === "zh-CN" ? <Check size={13} /> : null}
										</button>
									</div>
								</section>

								<ConfigJsonEditor
									file="settings"
									title={t("settings.general.settingsJsonTitle")}
									collapsible
									defaultExpanded={false}
									reloadSignal={settingsReloadSignal}
									onApplied={() => void loadOverview()}
								/>
							</>
						) : null}

						{tab === "theme" ? (
							<section className="settings-section" data-testid="settings-theme-panel">
								<h3>{t("settings.theme.title")}</h3>
								<p className="connect-tip" style={{ margin: 0 }}>
									{t("settings.theme.subtitle")}
								</p>
								<div className="theme-grid">
									{THEME_LIST.map((item) => (
										<button
											key={item.id}
											type="button"
											className={`theme-tile theme-card-rich${item.id === themeId ? " active" : ""}`}
											aria-pressed={item.id === themeId}
											data-testid={`settings-theme-${item.id}`}
											onClick={() => setTheme(item.id)}
										>
											<span className="menu-item-left">
												<span className="swatch" style={{ background: item.swatch }} />
												<span>{item.label}</span>
											</span>
											<span className="menu-item-left">
												<span className="chip neutral mono">
													{item.mode === "dark" ? t("settings.theme.darkLabel") : t("settings.theme.lightLabel")}
												</span>
												<span className="kbd-hint mono">
													{t("settings.theme.shortcutHint", { key: item.shortcut })}
												</span>
												{item.id === themeId ? <Check size={13} /> : null}
											</span>
										</button>
									))}
								</div>
							</section>
						) : null}

						{tab === "models" ? (
							<>
								<section className="settings-section">
									<h3>{t("settings.models.defaultTitle")}</h3>
									<div style={{ fontSize: 13.5, fontWeight: 500 }} data-testid="settings-default-model">
										{defaultProvider && defaultModelId ? (
											<span>
												{defaultModelObj?.name ?? defaultModelId}{" "}
												<span className="metric-label mono">
													({defaultProvider}/{defaultModelId})
												</span>
											</span>
										) : (
											t("settings.models.noDefault")
										)}
									</div>
									<p className="connect-tip" style={{ margin: 0 }}>
										{t("settings.models.authNote")}
									</p>
								</section>

								<section className="settings-section">
									<div className="provider-head">
										<h3>{t("settings.models.providersTitle")}</h3>
										<button
											type="button"
											className={editingProvider ? "btn btn-sec" : "btn btn-accent"}
											data-testid="add-provider-btn"
											onClick={openNewProviderForm}
										>
											<Plus size={13} />
											<span>{t("settings.models.addProvider")}</span>
										</button>
									</div>

									{modelsError ? (
										<div className="error-inline" role="alert">
											{modelsError}
										</div>
									) : null}
									{modelsNotice ? (
										<div className="ok-inline" role="status">
											{modelsNotice}
										</div>
									) : null}

									{editingProvider ? (
										<form
											className="provider-form"
											data-testid="provider-form"
											onSubmit={(e) => void handleSaveProvider(e)}
										>
											<div className="form-grid-2">
												<div className="field">
													<label htmlFor="prov-id">{t("settings.models.providerId")}</label>
													<input
														id="prov-id"
														className="mono"
														value={provId}
														readOnly={isEditingExisting}
														onChange={(e) => setProvId(e.target.value)}
														placeholder="my-openai"
														data-testid="provider-id-input"
													/>
												</div>
												<div className="field">
													<label htmlFor="prov-name">{t("settings.models.providerName")}</label>
													<input
														id="prov-name"
														value={provName}
														onChange={(e) => setProvName(e.target.value)}
														placeholder="My OpenAI Proxy"
													/>
												</div>
											</div>
											<div className="form-grid-2">
												<div className="field">
													<label htmlFor="prov-url">{t("settings.models.baseUrl")}</label>
													<input
														id="prov-url"
														className="mono"
														value={provBaseUrl}
														onChange={(e) => setProvBaseUrl(e.target.value)}
														placeholder="https://api.example.com/v1"
														data-testid="provider-url-input"
													/>
												</div>
												<div className="field">
													<label htmlFor="prov-api">{t("settings.models.apiType")}</label>
													<input
														id="prov-api"
														className="mono"
														value={provApi}
														onChange={(e) => setProvApi(e.target.value)}
													/>
												</div>
											</div>
											<div className="field">
												<label htmlFor="prov-key">{t("settings.models.apiKey")}</label>
												<input
													id="prov-key"
													type="password"
													className="mono"
													value={provApiKey}
													onChange={(e) => setProvApiKey(e.target.value)}
													autoComplete="off"
												/>
											</div>
											<div className="field">
												<label htmlFor="prov-models">{t("settings.models.modelsList")}</label>
												<textarea
													id="prov-models"
													className="json-editor mono"
													style={{ minHeight: 84 }}
													value={provModelsText}
													onChange={(e) => setProvModelsText(e.target.value)}
													placeholder="gpt-4.1-mini, GPT-4.1 Mini, 128000, 16384"
													data-testid="provider-models-input"
												/>
											</div>
											<div className="inline-add-actions">
												<button
													type="button"
													className="btn btn-sec"
													onClick={() => setEditingProvider(false)}
												>
													{t("common.cancel")}
												</button>
												<button
													type="submit"
													className="btn btn-accent"
													disabled={providerBusy}
													data-testid="provider-save-btn"
												>
													{t("common.save")}
												</button>
											</div>
										</form>
									) : null}

									{unifiedProviders.length === 0 ? (
										<div className="side-empty">{t("settings.models.noProviders")}</div>
									) : (
										unifiedProviders.map((p) => (
											<div
												key={p.id}
												className="provider-card"
												data-testid={`provider-card-${p.id}`}
											>
												<div className="provider-head">
													<div className="menu-item-left">
														<span className="tool-name mono">
															{p.id}
															{p.name ? ` (${p.name})` : ""}
														</span>
														<span
															className={`chip ${p.source === "custom" ? "run" : "ok"} mono`}
														>
															{p.source === "custom"
																? t("settings.models.sourceCustom")
																: t("settings.models.sourceAuth")}
														</span>
														<span className="metric-label mono">
															{t("settings.models.modelsCount", { count: p.models.length })}
														</span>
													</div>
													{p.customDetail ? (
														<div className="banner-actions">
															{p.customDetail.hasApiKey ? (
																<span className="chip ok mono">
																	{t("settings.models.apiKeyPresent")}
																</span>
															) : null}
															<button
																type="button"
																className="mini-btn"
																data-testid={`provider-edit-${p.id}`}
																onClick={() => openEditProviderForm(p.customDetail!)}
															>
																{t("settings.models.editProvider")}
															</button>
															<button
																type="button"
																className="mini-btn"
																disabled={providerBusy}
																data-testid={`provider-delete-${p.id}`}
																onClick={() => void handleRemoveProvider(p.id)}
															>
																<Trash2 size={11} />
																<span>{t("settings.models.removeProvider")}</span>
															</button>
														</div>
													) : null}
												</div>
												{p.baseUrl ? (
													<div className="palette-row-sub mono">{p.baseUrl}</div>
												) : null}
												<div className="provider-model-list">
													{p.models.map((m) => {
														const isDefault =
															defaultProvider === p.id && defaultModelId === m.id;
														const ctxLabel = fmtContext(m.contextWindow);
														return (
															<div key={m.id} className="provider-model-row">
																<div className="provider-model-info">
																	<span className="provider-model-name">{m.name}</span>
																	{m.name !== m.id ? (
																		<span className="metric-label mono">{m.id}</span>
																	) : null}
																	{ctxLabel ? (
																		<span className="chip neutral mono">{ctxLabel}</span>
																	) : null}
																</div>
																{isDefault ? (
																	<span className="chip run mono">
																		{t("settings.models.currentDefault")}
																	</span>
																) : (
																	<button
																		type="button"
																		className="mini-btn"
																		disabled={providerBusy}
																		data-testid={`provider-set-default-${p.id}-${m.id}`}
																		onClick={() => void handleSetDefaultModel(p.id, m.id)}
																	>
																		{t("settings.models.setDefault")}
																	</button>
																)}
															</div>
														);
													})}
												</div>
											</div>
										))
									)}
								</section>

								<ConfigJsonEditor
									file="models"
									title={t("settings.models.rawJsonTitle")}
									primary={false}
									collapsible
									defaultExpanded={false}
									toggleTestId="raw-models-toggle"
									reloadSignal={modelsReloadSignal}
									onApplied={() => {
										void loadOverview();
										if (activeWorkspaceId) void refreshModels(activeWorkspaceId);
									}}
								/>
							</>
						) : null}

						{tab === "extensions" ? (
							<>
								<PackagesInspectorPanel />
								<section className="settings-section">
									<h3>{t("settings.extensions.overviewTitle")}</h3>
									<p className="connect-tip" style={{ margin: 0 }}>
										{activeSessionId
											? t("settings.extensions.overviewHint")
											: t("settings.extensions.openSessionHint")}
									</p>
									{activeSessionId ? (
										<div className="collapse-group-list">
											{(
												[
													{
														key: "extensions",
														label: t("settings.extensions.extensionsCount", {
															count: resources?.extensions.length ?? 0,
														}),
														items: (resources?.extensions ?? []).map((ext) => ({
															id: ext.path,
															primary: ext.path.split("/").slice(-2).join("/"),
															sub: ext.path,
														})),
													},
													{
														key: "commands",
														label: t("settings.extensions.commandsCount", {
															count: resources?.commands.length ?? 0,
														}),
														items: (resources?.commands ?? []).map((cmd) => ({
															id: `${cmd.source}:${cmd.name}`,
															primary: `/${cmd.name}`,
															sub: cmd.source,
														})),
													},
													{
														key: "prompts",
														label: t("settings.extensions.promptsCount", {
															count: resources?.promptTemplates.length ?? 0,
														}),
														items: (resources?.promptTemplates ?? []).map((pt) => ({
															id: pt.name,
															primary: pt.name,
															sub: pt.description ?? "",
														})),
													},
												] as const
											).map((grp) => {
												const isOpen = Boolean(expandedRuntimeGroups[grp.key]);
												return (
													<div key={grp.key} className="collapse-group">
														<button
															type="button"
															className="collapse-group-head"
															aria-expanded={isOpen}
															data-testid={`runtime-group-${grp.key}`}
															onClick={() =>
																setExpandedRuntimeGroups((prev) => ({
																	...prev,
																	[grp.key]: !prev[grp.key],
																}))
															}
														>
															<span className="collapse-group-left">
																{isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
																<span>{grp.label}</span>
															</span>
														</button>
														{isOpen ? (
															<div className="collapse-group-body">
																{grp.items.length === 0 ? (
																	<div className="side-empty">{t("settings.extensions.none")}</div>
																) : (
																	grp.items.map((row) => (
																		<div
																			key={row.id}
																			className="palette-row-sub mono"
																			style={{ padding: "3px 8px" }}
																			title={row.sub || row.primary}
																		>
																			{row.primary}
																			{row.sub && row.sub !== row.primary ? ` · ${row.sub}` : ""}
																		</div>
																	))
																)}
															</div>
														) : null}
													</div>
												);
											})}
										</div>
									) : null}
								</section>
							</>
						) : null}
					</div>
				</div>
			</div>
		</div>
	);
}
