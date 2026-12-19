export function isEditableElement(target: EventTarget | null): boolean {
	if (!target || typeof target !== "object") return false;
	const el = target as { tagName?: string; isContentEditable?: boolean };
	const tag = el.tagName?.toUpperCase();
	return (
		tag === "INPUT" ||
		tag === "TEXTAREA" ||
		tag === "SELECT" ||
		Boolean(el.isContentEditable)
	);
}
