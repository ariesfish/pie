import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ArrowUpRight,
	Compass,
	FileText,
	FlaskConical,
	GitBranch,
	GitPullRequest,
	Sparkles,
} from "lucide-react";
import type { ModelRef, ThinkingLevel } from "@pie/protocol";

import { mergeSlashCommands, type ParsedSlashInput } from "../lib/slash-commands";
import { useDaemonStore } from "../stores/daemon-store";
import { CommandDock } from "./CommandDock";

export interface LaunchpadViewProps {
	workspaceId: string | null;
	workspaceName: string | null;
	onLaunchPrompt: (
		message: string,
		images: Array<{ data: string; mimeType: string }>,
		opts?: { model?: ModelRef; thinkingLevel?: ThinkingLevel },
	) => Promise<void>;
	onSlashCommand?: (parsed: ParsedSlashInput) => boolean | Promise<boolean>;
}

export function LaunchpadView({
	workspaceId,
	workspaceName,
	onLaunchPrompt,
	onSlashCommand,
}: LaunchpadViewProps) {
	const { t } = useTranslation();
	const branchesByWorkspace = useDaemonStore((s) => s.branchesByWorkspace);
	const modelsByWorkspace = useDaemonStore((s) => s.modelsByWorkspace);
	const globalModels = useDaemonStore((s) => s.globalModels);
	const defaultModelConfig = useDaemonStore((s) => s.defaultModelConfig);
	const globalCommands = useDaemonStore((s) => s.globalCommands);
	const skillsCountByWorkspace = useDaemonStore((s) => s.skillsCountByWorkspace);

	const [pickedModel, setPickedModel] = useState<ModelRef | null>(null);
	const [pickedThinking, setPickedThinking] = useState<ThinkingLevel | null>(null);
	const [launching, setLaunching] = useState(false);

	const branch = workspaceId ? branchesByWorkspace[workspaceId] ?? null : null;
	const wsModels = workspaceId ? modelsByWorkspace[workspaceId] : undefined;
	const models = wsModels && wsModels.length > 0 ? wsModels : globalModels;
	const skillsCount = workspaceId ? skillsCountByWorkspace[workspaceId] ?? 0 : 0;

	const defaultModel = useMemo<ModelRef | null>(() => {
		if (!defaultModelConfig?.provider || !defaultModelConfig?.model) return null;
		const matched = models.find(
			(m) => m.provider === defaultModelConfig.provider && m.id === defaultModelConfig.model,
		);
		return matched ?? { provider: defaultModelConfig.provider, id: defaultModelConfig.model };
	}, [defaultModelConfig, models]);

	const selectedModel = pickedModel ?? defaultModel;
	const thinking: ThinkingLevel =
		pickedThinking ?? defaultModelConfig?.thinkingLevel ?? "medium";

	useEffect(() => {
		// Clear manual override only if workspace switches while empty.
		setPickedModel(null);
	}, [workspaceId]);

	const slashCommands = useMemo(() => mergeSlashCommands(globalCommands), [globalCommands]);

	const cards = [
		{
			id: "review",
			Icon: GitPullRequest,
			title: t("launchpad.cards.reviewTitle"),
			tag: t("launchpad.cards.reviewTag"),
			desc: t("launchpad.cards.reviewDesc"),
			prompt: t("launchpad.cards.reviewPrompt"),
		},
		{
			id: "test",
			Icon: FlaskConical,
			title: t("launchpad.cards.testTitle"),
			tag: t("launchpad.cards.testTag"),
			desc: t("launchpad.cards.testDesc"),
			prompt: t("launchpad.cards.testPrompt"),
		},
		{
			id: "explore",
			Icon: Compass,
			title: t("launchpad.cards.exploreTitle"),
			tag: t("launchpad.cards.exploreTag"),
			desc: t("launchpad.cards.exploreDesc"),
			prompt: t("launchpad.cards.explorePrompt"),
		},
		{
			id: "docs",
			Icon: FileText,
			title: t("launchpad.cards.docsTitle"),
			tag: t("launchpad.cards.docsTag"),
			desc: t("launchpad.cards.docsDesc"),
			prompt: t("launchpad.cards.docsPrompt"),
		},
	];

	const runLaunch = async (
		prompt: string,
		images: Array<{ data: string; mimeType: string }> = [],
	) => {
		if (!workspaceId || launching) return;
		setLaunching(true);
		try {
			await onLaunchPrompt(prompt, images, {
				model: selectedModel ?? undefined,
				thinkingLevel: thinking,
			});
		} finally {
			setLaunching(false);
		}
	};

	const handleLaunchSlash = async (parsed: ParsedSlashInput): Promise<boolean> => {
		if (onSlashCommand) return onSlashCommand(parsed);
		return false;
	};

	return (
		<div className="launchpad-wrap" data-testid="launchpad-view">
			<div className="launchpad-canvas dot-bg">
				<div className="launchpad-inner">
					<div className="launch-badge mono">
						<span className="launch-badge-seg">
							<span className="pulse-dot ok" aria-hidden="true" />
							<span>{workspaceName ?? t("topbar.noWorkspace")}</span>
						</span>
						{branch ? (
							<>
								<span className="launch-sep" aria-hidden="true" />
								<span className="launch-badge-seg">
									<GitBranch size={12} aria-hidden="true" />
									<span>{branch}</span>
								</span>
							</>
						) : null}
						<span className="launch-sep" aria-hidden="true" />
						<span className="launch-badge-seg">
							{t("launchpad.skillsCount", { count: skillsCount })}
						</span>
						<span className="launch-sep" aria-hidden="true" />
						<span className="launch-badge-seg">
							<Sparkles size={12} aria-hidden="true" />
							<span>
								{selectedModel
									? selectedModel.name || selectedModel.id
									: t("launchpad.modelsCount", { count: models.length })}
							</span>
						</span>
					</div>

					<div className="launch-hero">
						<h2>{t("launchpad.title")}</h2>
						<p>
							{workspaceId ? t("launchpad.subtitle") : t("launchpad.noWorkspaceHint")}
						</p>
					</div>

					<div className="mission-grid">
						{cards.map((card) => {
							const Icon = card.Icon;
							return (
								<button
									key={card.id}
									type="button"
									className="mission-card"
									data-testid={`launchpad-card-${card.id}`}
									disabled={!workspaceId || launching}
									onClick={() => void runLaunch(card.prompt)}
								>
									<div className="mission-top">
										<span className="mission-title-group">
											<span className="mission-icon-badge" aria-hidden="true">
												<Icon size={14} strokeWidth={1.8} />
											</span>
											<span>{card.title}</span>
										</span>
										<span className="mission-top-right">
											<span className="mission-tag mono">{card.tag}</span>
											<ArrowUpRight size={14} className="mission-arrow" aria-hidden="true" />
										</span>
									</div>
									<span className="mission-desc">{card.desc}</span>
								</button>
							);
						})}
					</div>
				</div>
			</div>

			<CommandDock
				isStreaming={false}
				disabled={!workspaceId || launching}
				models={models}
				currentModel={selectedModel}
				thinkingLevel={thinking}
				contextUsage={null}
				showContextRing={true}
				slashCommands={slashCommands}
				onSend={(msg, imgs) => runLaunch(msg, imgs)}
				onSlashCommand={handleLaunchSlash}
				onSelectModel={(m) => setPickedModel(m)}
				onSelectThinking={(lvl) => setPickedThinking(lvl)}
			/>
		</div>
	);
}
