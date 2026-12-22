import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
	Check,
	Cpu,
	Package,
	Palette,
	Plus,
	RefreshCw,
	SlidersHorizontal,
	Trash2,
	X,
} from "lucide-react";
import {
	MODEL_PROVIDER_ID_PATTERN,
	type CommandResult,
	type ModelProviderDraft,
	type ModelProviderModelDraft,
} from "@pie/protocol";

import { setWebLocale, type WebLocale } from "../i18n/index";
import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";
import { ALL_INSPECTOR_MODES, useShellUiStore } from "../stores/shell-ui-store";
import { THEME_LIST } from "../styles/themes";
import { PackagesSettingsPanel } from "./Inspector";

export interface SettingsModalProps {
	open: boolean;
	onClose: () => void;
}

type SettingsTab = "general" | "theme" | "models" | "extensions";
type ConfigOverview = CommandResult<"config.overview">;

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
	const visibleInspectorModes = useShellUiStore((s) => s.visibleInspectorModes);
	const toggleInspectorModeVisibility = useShellUiStore(
		(s) => s.toggleInspectorModeVisibility,
	);
	const expandReasoningByDefault = useShellUiStore((s) => s.expandReasoningByDefault);
	const setExpandReasoningByDefault = useShellUiStore((s) => s.setExpandReasoningByDefault);

	const [tab, setTab] = useState<SettingsTab>("general");
	const [overview, setOverview] = useState<ConfigOverview | null>(null);
	const [modelsError, setModelsError] = useState<string | null>(null);
	const [modelsNotice, setModelsNotice] = useState<string | null>(null);
	const [providerBusy, setProviderBusy] = useState(false);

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

	useEffect(() => {
		if (!open) return;
		prevFocusRef.current = document.activeElement as HTMLElement | null;
		window.setTimeout(() => closeBtnRef.current?.focus(), 0);
		void loadOverview();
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
	}, [open, loadOverview, onClose]);

	const wsCatalog = activeWorkspaceId ? modelsByWorkspace[activeWorkspaceId] : undefined;
	const catalog = wsCatalog && wsCatalog.length > 0 ? wsCatalog : globalModels;

	// Merge auth-authenticated providers (from catalog) and models.json custom providers
	// into one unified per-provider list.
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
			await loadOverview();
			await refreshModels(activeWorkspaceId ?? undefined, activeSessionId ?? undefined);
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
			await loadOverview();
			await refreshModels(activeWorkspaceId ?? undefined, activeSessionId ?? undefined);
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
						{(
							[
								{ id: "general", Icon: SlidersHorizontal },
								{ id: "theme", Icon: Palette },
								{ id: "models", Icon: Cpu },
								{ id: "extensions", Icon: Package },
							] as const
						).map(({ id: item, Icon }) => (
							<button
								key={item}
								type="button"
								role="tab"
								aria-selected={tab === item}
								data-testid={`settings-tab-${item}`}
								className={`settings-nav-item${tab === item ? " active" : ""}`}
								onClick={() => setTab(item)}
							>
								<Icon size={14} strokeWidth={1.7} aria-hidden="true" />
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
									<div className="kv-table mono">
										<div className="kv-row">
											<span className="kv-k">{t("settings.general.statusLabel")}</span>
											<span className="kv-v">{status}</span>
										</div>
										<div className="kv-row">
											<span className="kv-k">{t("settings.general.daemonLabel")}</span>
											<span className="kv-v">{wsUrl ?? "—"}</span>
										</div>
										<div className="kv-row">
											<span className="kv-k">{t("settings.general.piVersion")}</span>
											<span className="kv-v">{piVersion ?? "—"}</span>
										</div>
										<div className="kv-row">
											<span className="kv-k">{t("settings.general.agentDir")}</span>
											<span className="kv-v">{overview?.agentDir ?? piAgentDir ?? "—"}</span>
										</div>
									</div>
								</section>

								<section className="settings-section">
									<h3>{t("settings.general.languageTitle")}</h3>
									<div className="seg-track seg-track-inline" role="group" aria-label={t("settings.general.languageTitle")}>
										<button
											type="button"
											className={`seg-btn${currentLocale === "en" ? " active" : ""}`}
											aria-pressed={currentLocale === "en"}
											data-testid="settings-lang-en"
											onClick={() => setWebLocale("en")}
										>
											<span>English</span>
										</button>
										<button
											type="button"
											className={`seg-btn${currentLocale === "zh-CN" ? " active" : ""}`}
											aria-pressed={currentLocale === "zh-CN"}
											data-testid="settings-lang-zh"
											onClick={() => setWebLocale("zh-CN")}
										>
											<span>简体中文</span>
										</button>
									</div>
								</section>

								<section className="settings-section">
									<h3>{t("settings.general.reasoningTitle")}</h3>
									<p className="connect-tip" style={{ margin: 0 }}>
										{t("settings.general.reasoningHint")}
									</p>
									<div
										className="seg-track seg-track-inline"
										role="group"
										aria-label={t("settings.general.reasoningTitle")}
									>
										<button
											type="button"
											className={`seg-btn${!expandReasoningByDefault ? " active" : ""}`}
											aria-pressed={!expandReasoningByDefault}
											data-testid="settings-reasoning-collapsed"
											onClick={() => setExpandReasoningByDefault(false)}
										>
											<span>{t("settings.general.reasoningCollapsed")}</span>
										</button>
										<button
											type="button"
											className={`seg-btn${expandReasoningByDefault ? " active" : ""}`}
											aria-pressed={expandReasoningByDefault}
											data-testid="settings-reasoning-expanded"
											onClick={() => setExpandReasoningByDefault(true)}
										>
											<span>{t("settings.general.reasoningExpanded")}</span>
										</button>
									</div>
								</section>

								<section className="settings-section">
									<h3>{t("settings.general.panelTabsTitle")}</h3>
									<p className="connect-tip" style={{ margin: 0 }}>
										{t("settings.general.panelTabsHint")}
									</p>
									<div className="theme-grid">
										{ALL_INSPECTOR_MODES.map((mode) => {
											const checked = visibleInspectorModes.includes(mode);
											const isLast = checked && visibleInspectorModes.length <= 1;
											return (
												<button
													key={mode}
													type="button"
													className={`theme-tile${checked ? " active" : ""}`}
													aria-pressed={checked}
													disabled={isLast}
													data-testid={`settings-panel-tab-${mode}`}
													onClick={() => toggleInspectorModeVisibility(mode)}
												>
													<span>{t(`inspector.titles.${mode}`)}</span>
													{checked ? <Check size={13} /> : null}
												</button>
											);
										})}
									</div>
								</section>
							</>
						) : null}

						{tab === "theme" ? (
							<section className="settings-section" data-testid="settings-theme-panel">
								<h3>{t("settings.theme.title")}</h3>
								<p className="connect-tip" style={{ margin: 0 }}>
									{t("settings.theme.subtitle")}
								</p>
								<div className="theme-showcase-grid">
									{THEME_LIST.map((item) => {
										const active = item.id === themeId;
										const p = item.preview;
										const specimenFont =
											p.fontVoice === "serif"
												? "var(--font-serif)"
												: p.fontVoice === "mono"
													? "var(--font-mono)"
													: "var(--font-sans)";
										return (
											<button
												key={item.id}
												type="button"
												className={`theme-preview-card${active ? " active" : ""}`}
												aria-pressed={active}
												data-testid={`settings-theme-${item.id}`}
												onClick={() => setTheme(item.id)}
											>
												<div
													className="theme-mini-stage"
													style={{
														background: p.canvas,
														borderColor: p.border,
														borderRadius: Math.max(3, p.radius),
													}}
													aria-hidden="true"
												>
													<div
														className="theme-mini-rail"
														style={{
															background: p.rail,
															borderRightColor: p.border,
														}}
													>
														<span
															className="theme-mini-bar"
															style={{ background: p.accent, width: "68%" }}
														/>
														<span
															className="theme-mini-bar"
															style={{ background: p.fgMuted, opacity: 0.45, width: "52%" }}
														/>
														<span
															className="theme-mini-bar"
															style={{ background: p.fgMuted, opacity: 0.35, width: "60%" }}
														/>
													</div>
													<div className="theme-mini-main">
														<div
															className="theme-mini-card"
															style={{
																background: p.card,
																borderColor: p.border,
																borderRadius: Math.max(2, Math.round(p.radius * 0.7)),
															}}
														>
															<span
																className="theme-mini-specimen"
																style={{
																	color: p.fg,
																	fontFamily: specimenFont,
																	fontWeight: p.fontVoice === "serif" ? 500 : 600,
																}}
															>
																Aa
															</span>
															<span
																className="theme-mini-bar"
																style={{ background: p.fgMuted, opacity: 0.55, width: "58%" }}
															/>
														</div>
														<div
															className="theme-mini-dock"
															style={{
																background: p.card,
																borderColor: p.border,
																borderRadius: Math.max(2, p.radius),
															}}
														>
															<span
																className="theme-mini-bar"
																style={{ background: p.fgMuted, opacity: 0.35, width: "44%" }}
															/>
															<span
																className="theme-mini-cta"
																style={{
																	background: p.accent,
																	borderRadius: Math.max(2, Math.round(p.radius * 0.6)),
																}}
															/>
														</div>
													</div>
												</div>

												<div className="theme-preview-meta">
													<div className="theme-preview-head">
														<span className="menu-item-left">
															<span className="swatch" style={{ background: item.swatch }} />
															<span className="theme-preview-name">{item.label}</span>
														</span>
														<span className="menu-item-left">
															<span className="kbd-hint mono">
																{item.mode === "dark"
																	? t("settings.theme.darkLabel")
																	: t("settings.theme.lightLabel")}
															</span>
															<span className="kbd-hint mono">{item.shortcut}</span>
															{active ? (
																<span className="theme-active-check" aria-hidden="true">
																	<Check size={12} strokeWidth={2.4} />
																</span>
															) : null}
														</span>
													</div>
													<span className="theme-preview-tagline">
														{t(`settings.theme.taglines.${item.id}`)}
													</span>
												</div>
											</button>
										);
									})}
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
							</>
						) : null}

						{tab === "extensions" ? (
							<section className="settings-section">
								<h3>{t("settings.extensions.title")}</h3>
								<p className="connect-tip" style={{ margin: 0 }}>
									{t("settings.extensions.subtitle")}
								</p>
								<PackagesSettingsPanel />
							</section>
						) : null}
					</div>
				</div>
			</div>
		</div>
	);
}
