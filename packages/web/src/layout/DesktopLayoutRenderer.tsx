import {
	Component,
	useEffect,
	useRef,
	useState,
	type CSSProperties,
	type ErrorInfo,
	type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
	clampLayoutNodePx,
	isValidLayoutColor,
	resolveNodeState,
	type BuiltinBlockKind,
	type DesktopLayoutDocument,
	type DesktopLayoutInteractionState,
	type LayoutAppearanceOverrides,
	type LayoutBlockContent,
	type LayoutFloat,
	type LayoutNode,
	type LayoutNodeBase,
} from "@pie/protocol";

import { ModFrame } from "./ModFrame";

export type BuiltinBlockRenderer = (
	kind: BuiltinBlockKind,
	nodeId: string,
	props?: Record<string, unknown>,
) => ReactNode;

export interface DesktopLayoutRendererProps {
	document: DesktopLayoutDocument;
	interaction: DesktopLayoutInteractionState;
	renderBuiltin: BuiltinBlockRenderer;
	onResizeNode: (nodeId: string, px: number) => void;
	onSelectStackChild?: (stackId: string, childId: string) => void;
	onRunHostCommand: (command: string, args: Record<string, unknown>) => Promise<unknown>;
}

const TOKEN_TO_CSS: Record<string, string> = {
	surface0: "var(--s0)",
	surface1: "var(--s1)",
	surface2: "var(--s2)",
	surfaceCode: "var(--code)",
	border: "var(--border)",
	foreground: "var(--fg)",
	foregroundMuted: "var(--fg2)",
	accent: "var(--accent)",
};

function resolveColor(
	raw: string | undefined,
	appearance?: LayoutAppearanceOverrides,
): string | undefined {
	if (!raw) return undefined;
	const appOverride = appearance?.[raw as keyof LayoutAppearanceOverrides];
	if (typeof appOverride === "string" && isValidLayoutColor(appOverride)) {
		return appOverride;
	}
	if (TOKEN_TO_CSS[raw]) return TOKEN_TO_CSS[raw];
	return isValidLayoutColor(raw) ? raw : undefined;
}

class SlotErrorBoundary extends Component<
	{ nodeId: string; errorLabel: string; retryLabel: string; children: ReactNode },
	{ error: Error | null }
> {
	override state: { error: Error | null } = { error: null };

	static getDerivedStateFromError(error: Error) {
		return { error };
	}

	override componentDidCatch(_err: Error, _info: ErrorInfo) {
		// Isolated to this layout slot only.
	}

	override render() {
		if (this.state.error) {
			return (
				<div className="mod-fallback" role="alert" data-testid={`slot-error-${this.props.nodeId}`}>
					<span>{this.props.errorLabel}</span>
					<button
						type="button"
						className="btn btn-sec"
						onClick={() => this.setState({ error: null })}
					>
						{this.props.retryLabel}
					</button>
				</div>
			);
		}
		return this.props.children;
	}
}

function floatPositionStyle(fl: LayoutFloat): CSSProperties {
	const style: CSSProperties = {
		width: fl.width ?? 280,
		height: fl.height ?? 200,
	};
	if (fl.edge === "top") style.top = 12;
	else if (fl.edge === "bottom") style.bottom = 12;
	else if (fl.edge === "left") style.left = 12;
	else style.right = 12;

	if (fl.edge === "top" || fl.edge === "bottom") {
		if (fl.align === "start") style.left = 12;
		else if (fl.align === "end") style.right = 12;
		else {
			style.left = "50%";
			style.transform = "translateX(-50%)";
		}
	} else {
		if (fl.align === "start") style.top = 12;
		else if (fl.align === "end") style.bottom = 12;
		else {
			style.top = "50%";
			style.transform = "translateY(-50%)";
		}
	}
	return style;
}

export function DesktopLayoutRenderer({
	document: doc,
	interaction,
	renderBuiltin,
	onResizeNode,
	onSelectStackChild,
	onRunHostCommand,
}: DesktopLayoutRendererProps) {
	const { t } = useTranslation();
	const [draggingAxis, setDraggingAxis] = useState<"row" | "column" | null>(null);
	const dragCleanupRef = useRef<(() => void) | null>(null);

	useEffect(() => {
		return () => {
			dragCleanupRef.current?.();
		};
	}, []);

	const startSplitterDrag = (
		axis: "row" | "column",
		targetNode: LayoutNodeBase,
		sign: 1 | -1,
		startPos: number,
		startPx: number,
	) => {
		dragCleanupRef.current?.();
		setDraggingAxis(axis);

		const onMove = (ev: MouseEvent) => {
			const pos = axis === "row" ? ev.clientX : ev.clientY;
			const nextPx = clampLayoutNodePx(targetNode, startPx + (pos - startPos) * sign);
			onResizeNode(targetNode.id, nextPx);
		};
		const cleanup = () => {
			window.removeEventListener("mousemove", onMove);
			window.removeEventListener("mouseup", cleanup);
			window.removeEventListener("blur", cleanup);
			dragCleanupRef.current = null;
			setDraggingAxis(null);
		};
		dragCleanupRef.current = cleanup;
		window.addEventListener("mousemove", onMove);
		window.addEventListener("mouseup", cleanup);
		window.addEventListener("blur", cleanup);
	};

	const renderContent = (nodeId: string, content: LayoutBlockContent) => {
		const inner =
			"mod" in content ? (
				<ModFrame
					nodeId={nodeId}
					modId={content.mod}
					props={content.props}
					appearance={doc.appearance}
					onRunHostCommand={onRunHostCommand}
				/>
			) : (
				renderBuiltin(content.builtin, nodeId, content.props)
			);

		return (
			<SlotErrorBoundary
				nodeId={nodeId}
				errorLabel={t("layout.slotError", { id: nodeId })}
				retryLabel={t("layout.retrySlot")}
			>
				{inner}
			</SlotErrorBoundary>
		);
	};

	const renderNode = (node: LayoutNode, parentAxis?: "row" | "column"): ReactNode => {
		const resolved = resolveNodeState(node, interaction);
		if (resolved.hidden) return null;

		const style: CSSProperties = {};
		if (resolved.px !== null) {
			if (parentAxis === "row") {
				style.width = resolved.px;
				style.flexShrink = 0;
			} else if (parentAxis === "column") {
				style.height = resolved.px;
				style.flexShrink = 0;
			}
		} else if (resolved.weight !== null) {
			style.flex = resolved.weight;
		} else if (
			node.type === "block" &&
			"builtin" in node.content &&
			node.content.builtin === "workspace_header"
		) {
			style.flexShrink = 0;
		} else if (!parentAxis) {
			style.flex = 1;
		}

		if (node.background) style.background = resolveColor(node.background, doc.appearance);
		if (node.gap) style.gap = node.gap;
		if (node.radius) style.borderRadius = node.radius;
		if (node.padding !== undefined) {
			style.padding = Array.isArray(node.padding)
				? `${node.padding[0]}px ${node.padding[1]}px`
				: node.padding;
		}
		if (node.border) {
			style.border = `${node.border.width ?? 1}px solid ${resolveColor(node.border.color, doc.appearance) ?? "var(--border)"}`;
		}

		const renderFloats = (floats: LayoutFloat[] | undefined) =>
			floats
				?.filter((f) => !f.hidden && !interaction.hidden[f.id])
				.map((fl) => (
					<div key={fl.id} className="layout-float" style={floatPositionStyle(fl)}>
						{renderContent(fl.id, fl.content)}
					</div>
				));

		if (node.type === "block") {
			const isHeader =
				"builtin" in node.content && node.content.builtin === "workspace_header";
			return (
				<div
					key={node.id}
					className={`layout-node layout-node-column${isHeader ? " layout-node-header" : ""}`}
					style={style}
					data-layout-node={node.id}
				>
					{renderContent(node.id, node.content)}
					{renderFloats(node.floating)}
				</div>
			);
		}

		if (node.type === "stack") {
			const activeId = resolved.activeChildId ?? node.active;
			const child = node.children.find((c) => c.id === activeId) ?? node.children[0];
			return (
				<div
					key={node.id}
					className="layout-node layout-node-column"
					style={style}
					data-layout-node={node.id}
				>
					{node.children.length > 1 && onSelectStackChild ? (
						<div className="insp-seg-wrap">
							<div className="insp-seg seg-track" role="tablist" aria-label={node.id}>
								{node.children.map((c) => (
									<button
										key={c.id}
										type="button"
										role="tab"
										aria-selected={c.id === activeId}
										className={`seg-btn${c.id === activeId ? " active" : ""}`}
										onClick={() => onSelectStackChild(node.id, c.id)}
									>
										{c.id.replace(/^explorer_/, "")}
									</button>
								))}
							</div>
						</div>
					) : null}
					{child ? renderNode(child, "column") : null}
					{renderFloats(node.floating)}
				</div>
			);
		}

		const axis: "row" | "column" = node.type;
		const visibleChildren = node.children.filter((c) => !resolveNodeState(c, interaction).hidden);

		return (
			<div
				key={node.id}
				className={`layout-node layout-node-${axis}`}
				style={style}
				data-layout-node={node.id}
			>
				{visibleChildren.map((child, idx) => {
					const next = visibleChildren[idx + 1];
					const childResolved = resolveNodeState(child, interaction);
					const nextResolved = next ? resolveNodeState(next, interaction) : null;

					const leftResizable = Boolean(child.resizable && childResolved.px !== null);
					const rightResizable = Boolean(next && next.resizable && nextResolved?.px !== null);

					const showSplitter = Boolean(next && (leftResizable || rightResizable));

					return (
						<div key={child.id} style={{ display: "contents" }}>
							{renderNode(child, axis)}
							{showSplitter && next ? (
								<div
									className={`layout-splitter ${axis === "row" ? "layout-splitter-v" : "layout-splitter-h"}`}
									role="separator"
									aria-orientation={axis === "row" ? "vertical" : "horizontal"}
									aria-label={t("layout.resizeNode", {
										id: leftResizable ? child.id : next.id,
									})}
									aria-valuenow={(leftResizable ? childResolved : nextResolved!)?.px ?? 300}
									aria-valuemin={(leftResizable ? child : next).min}
									aria-valuemax={(leftResizable ? child : next).max}
									tabIndex={0}
									onMouseDown={(e) => {
										e.preventDefault();
										const target = leftResizable ? child : next;
										const targetResolved = leftResizable ? childResolved : nextResolved!;
										const curPx = targetResolved.px ?? 300;
										startSplitterDrag(
											axis,
											target,
											leftResizable ? 1 : -1,
											axis === "row" ? e.clientX : e.clientY,
											curPx,
										);
									}}
									onKeyDown={(e) => {
										const target = leftResizable ? child : next;
										const targetResolved = leftResizable ? childResolved : nextResolved!;
										const curPx = targetResolved.px ?? 300;
										const sign = leftResizable ? 1 : -1;
										if (
											(axis === "row" && e.key === "ArrowRight") ||
											(axis === "column" && e.key === "ArrowDown")
										) {
											e.preventDefault();
											onResizeNode(target.id, clampLayoutNodePx(target, curPx + 16 * sign));
										} else if (
											(axis === "row" && e.key === "ArrowLeft") ||
											(axis === "column" && e.key === "ArrowUp")
										) {
											e.preventDefault();
											onResizeNode(target.id, clampLayoutNodePx(target, curPx - 16 * sign));
										}
									}}
								/>
							) : null}
						</div>
					);
				})}
				{renderFloats(node.floating)}
			</div>
		);
	};

	return (
		<div className="layout-root" data-testid={`desktop-layout-${doc.id}`}>
			{renderNode(doc.root)}
			{draggingAxis ? (
				<div
					className="drag-iframe-shield"
					style={{ cursor: draggingAxis === "row" ? "col-resize" : "row-resize" }}
					data-testid="drag-iframe-shield"
				/>
			) : null}
		</div>
	);
}
