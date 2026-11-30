import { createInstance } from "i18next";
import { localizeYue2AbcDiagnostic } from "@local-score/importers/yue2-abc-diagnostics";
import { en } from "./en";

export type Locale = "zh-CN" | "en";
export type MessageKey = keyof typeof en;
export type TranslationValues = Record<string, string | number>;
export const defaultLocale: Locale = "zh-CN";
export const localeCookie = "open-music.language";
export const languageOptions = [
  ["zh-CN", "简体中文"],
  ["en", "English"],
] as const;
// Source-language keys double as the Chinese catalog, including plural variants.
export const zh = Object.fromEntries(
  Object.keys(en).map((key) => [key, key.replace(/_one$/, "")]),
);

export function normalizeLocale(value?: string | null): Locale | undefined {
  if (/^zh(?:-|$)/i.test(value ?? "")) return "zh-CN";
  if (/^en(?:-|$)/i.test(value ?? "")) return "en";
  return undefined;
}

/** Saved choices win; language preferences are tried in the browser's quality order. */
export function resolveLocale(saved?: string | null, accepted = ""): Locale {
  const preference = normalizeLocale(saved);
  if (preference) return preference;
  const candidates = accepted
    .split(",")
    .map((entry) => {
      const [tag, ...parameters] = entry.trim().split(";");
      const quality = parameters.find((parameter) =>
        parameter.trim().startsWith("q="),
      );
      return {
        locale: normalizeLocale(tag),
        quality: quality ? Number(quality.trim().slice(2)) : 1,
      };
    })
    .filter((entry) => entry.locale && entry.quality > 0 && entry.quality <= 1);
  candidates.sort((a, b) => b.quality - a.quality);
  return candidates[0]?.locale ?? defaultLocale;
}

export function readBrowserLocale(view: Window): Locale {
  let saved: string | undefined;
  try {
    saved = view.document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(localeCookie + "="))
      ?.slice(localeCookie.length + 1);
  } catch {
    /* Cookie access is optional. */
  }
  return resolveLocale(
    saved,
    view.navigator.languages?.join(",") ?? view.navigator.language,
  );
}

export function persistLocale(locale: Locale, doc: Document): void {
  try {
    doc.cookie = `${localeCookie}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    /* The current session still works when cookies are blocked. */
  }
}

/** Each root owns its instance. Never share a mutable language across SSR requests. */
export function createI18n(initialLocale: Locale = defaultLocale) {
  const instance = createInstance();
  void instance.init({
    lng: initialLocale,
    fallbackLng: defaultLocale,
    supportedLngs: ["zh-CN", "en"],
    resources: { "zh-CN": { translation: zh }, en: { translation: en } },
    initAsync: false,
    keySeparator: false,
    nsSeparator: false,
    // Consumers use React or textContent. HTML factories escape their input separately.
    interpolation: { escapeValue: false },
  });
  return {
    get locale(): Locale {
      return instance.language as Locale;
    },
    t: (key: MessageKey, values?: TranslationValues): string =>
      instance.t(key, values),
    setLocale(locale: Locale) {
      if (locale !== "zh-CN" && locale !== "en") return;
      if (locale !== instance.language) void instance.changeLanguage(locale);
    },
    subscribe(listener: () => void) {
      instance.on("languageChanged", listener);
      return () => {
        instance.off("languageChanged", listener);
      };
    },
  };
}
export type I18n = ReturnType<typeof createI18n>;

export function isMessageKey(text: string): text is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, text);
}

/** SDK diagnostics are localized at the UI boundary; unknown error details stay intact. */
export function translateDiagnostic(i18n: I18n, message: string): string {
  if (isMessageKey(message)) return i18n.t(message);
  const abc = localizeYue2AbcDiagnostic(message, (zh, en) => i18n.locale === "en" ? en : zh);
  if (abc) return abc;
  const preparing = /^准备本地 (.+) 音源…$/.exec(message);
  if (preparing)
    return i18n.t("准备本地 {{name}} 音源…", { name: preparing[1] });
  const missingTrack = /^缺少音轨 (\d+) 的本地文件$/.exec(message);
  if (missingTrack)
    return i18n.t("缺少音轨 {{id}} 的本地文件", { id: missingTrack[1] });
  return message;
}

export function bindDocumentLocale(i18n: I18n, doc: Document) {
  const update = () => {
    doc.documentElement.lang = i18n.locale;
  };
  update();
  return i18n.subscribe(() => {
    update();
    persistLocale(i18n.locale, doc);
  });
}
