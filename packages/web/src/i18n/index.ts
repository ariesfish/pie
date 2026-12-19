import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en } from "./en";
import { zhCN } from "./zh-CN";

export const LOCALE_STORAGE_KEY = "pie-web-locale";
export type WebLocale = "en" | "zh-CN";

export function readPersistedLocale(): WebLocale {
	if (typeof localStorage !== "undefined") {
		try {
			const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
			if (saved === "en" || saved === "zh-CN") return saved;
		} catch {
			// Ignore storage errors.
		}
	}
	if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("zh")) {
		return "zh-CN";
	}
	return "en";
}

function syncDocumentLang(locale: string): void {
	if (typeof document !== "undefined") {
		document.documentElement.lang = locale;
	}
}

export function setWebLocale(locale: WebLocale): void {
	if (typeof localStorage !== "undefined") {
		try {
			localStorage.setItem(LOCALE_STORAGE_KEY, locale);
		} catch {
			// Ignore storage errors.
		}
	}
	syncDocumentLang(locale);
	void i18n.changeLanguage(locale);
}

const initialLocale = readPersistedLocale();
syncDocumentLang(initialLocale);

if (!i18n.isInitialized) {
	void i18n.use(initReactI18next).init({
		resources: {
			en: { translation: en },
			"zh-CN": { translation: zhCN },
		},
		lng: initialLocale,
		fallbackLng: "en",
		interpolation: { escapeValue: false },
	});
}

export default i18n;
