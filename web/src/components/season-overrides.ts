import type { FieldSchema, FieldStore, FieldStoreEvents, ValuesOf } from "../config/field-spec.ts";
import { configSchema } from "../config/schema.ts";
import { validateSpec } from "../config/validate.ts";
import { eventBus } from "../lifecycle.ts";
import { configStore } from "../store/config-store.ts";
import type { AnalysisOverrides } from "../types.ts";

// The plugin-wide values a season without its own subtitle overrides inherits.
function inheritedSubtitleDetection(key: "EnableSubtitleRecapDetection" | "EnableSubtitlePreviewDetection"): boolean {
    return configStore.isLoaded() && configStore.get(key);
}

// What the global setting currently is, shown where a blank override falls back to it.
function globalValue(key: "AnalysisPercent" | "AnalysisLengthLimit"): () => string {
    return () =>
        configStore.isLoaded() ? "全局：" + String(configStore.get(key)) : "全局默认值";
}

/**
 * The per-season analysis overrides the action bar edits. The post-credits preview choice is
 * always explicit; analysis limits and subtitle detection
 * inherit the plugin-wide values when null.
 */
let previewRecommended = false;

export const overrideSchema = {
    AnalysisPercent: {
        kind: "number",
        label: "媒体分析比例",
        description: "占每个项目总时长的比例。",
        min: configSchema.AnalysisPercent.min,
        max: configSchema.AnalysisPercent.max,
        step: 1,
        optional: true,
        placeholder: globalValue("AnalysisPercent"),
    },
    AnalysisLengthLimit: {
        kind: "number",
        label: "最大分析时长（分钟）",
        description: "每个项目的时长上限。",
        min: configSchema.AnalysisLengthLimit.min,
        step: 1,
        optional: true,
        placeholder: globalValue("AnalysisLengthLimit"),
    },
    PreviewFromCreditsEnd: {
        kind: "select",
        label: "将片尾后的内容设为预览",
        description:
            "未检测到其他预览时，用片尾后的时长作为后备预览。对于片尾之后经常还有一小段内容的剧集，分析可能会推荐开启此项。",
        options: [
            { value: true, label: () => previewRecommended ? "已启用（推荐）" : "已启用" },
            { value: false, label: "已禁用" },
        ],
    },
    SubtitleRecapDetection: {
        kind: "select",
        label: "根据字幕检测回顾",
        description: "为本季或本剧集启用字幕回顾检测。",
        nullDisplayValue: () => inheritedSubtitleDetection("EnableSubtitleRecapDetection"),
        options: [
            { value: true, label: "已启用" },
            { value: false, label: "已禁用" },
        ],
    },
    SubtitlePreviewDetection: {
        kind: "select",
        label: "根据字幕检测预览",
        description: "为本季或本剧集启用字幕预览检测。",
        nullDisplayValue: () => inheritedSubtitleDetection("EnableSubtitlePreviewDetection"),
        options: [
            { value: true, label: "已启用" },
            { value: false, label: "已禁用" },
        ],
    },
} as const satisfies FieldSchema;

type SchemaValues = ValuesOf<typeof overrideSchema>;
export type SeasonOverrides = Omit<SchemaValues, "SubtitleRecapDetection" | "SubtitlePreviewDetection">
    & Pick<AnalysisOverrides, "SubtitleRecapDetection" | "SubtitlePreviewDetection">;
type OverrideKey = keyof SeasonOverrides;

export const overrideKeys = Object.keys(overrideSchema) as OverrideKey[];

const EMPTY: SeasonOverrides = {
    AnalysisPercent: null,
    AnalysisLengthLimit: null,
    PreviewFromCreditsEnd: false,
    SubtitleRecapDetection: false,
    SubtitlePreviewDetection: false,
};

export type OverrideStore = FieldStore<SeasonOverrides> & {
    /** Replaces every value with the season's saved overrides and marks the store loaded. */
    load(values: AnalysisOverrides): void;
    /** Updates the analysis recommendation without replacing unsaved choices. */
    setPreviewRecommendation(recommended: boolean): void;
    values(): SeasonOverrides;
    /** The message of the first field that fails its rules, or null when all pass. */
    firstError(): string | null;
};

/** The second field store: one season's overrides, edited by the action bar. */
export function createOverrideStore(): OverrideStore {
    let values: SeasonOverrides = { ...EMPTY };
    let loaded = false;
    const errors = new Map<OverrideKey, string>();
    const bus = eventBus<FieldStoreEvents<OverrideKey>>();

    return {
        isLoaded: () => loaded,
        get: (field) => values[field],
        set<K extends OverrideKey>(field: K, value: SeasonOverrides[K]): void {
            values[field] = value;
            const error = validateSpec(overrideSchema[field], value);
            if (error) errors.set(field, error);
            else errors.delete(field);
            bus.emit("changed", { field });
            bus.emit("validation", { field, error });
        },
        subscribe: bus.on,
        load(next) {
            previewRecommended = next.PreviewFromCreditsEndRecommended;
            values = {
                AnalysisPercent: next.AnalysisPercent,
                AnalysisLengthLimit: next.AnalysisLengthLimit,
                PreviewFromCreditsEnd: next.PreviewFromCreditsEnd ?? false,
                SubtitleRecapDetection: next.SubtitleRecapDetection,
                SubtitlePreviewDetection: next.SubtitlePreviewDetection,
            };
            loaded = true;
            bus.emit("loaded");
            // Saved overrides carry no error; take down what the previous season left showing.
            for (const field of errors.keys()) bus.emit("validation", { field, error: null });
            errors.clear();
        },
        setPreviewRecommendation(recommended) {
            previewRecommended = recommended;
            bus.emit("options");
        },
        values: () => ({ ...values }),
        firstError: () => errors.values().next().value ?? null,
    };
}
