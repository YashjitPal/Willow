import type { ModelSelection as CursorSdkModelSelection, ModelParameterValue } from "@cursor/sdk";
import type { ModelSelection } from "@t3tools/contracts";

const CURSOR_SDK_PARAMETER_TO_PROVIDER_OPTION: Readonly<Record<string, string>> = {
  context: "contextWindow",
  fast: "fastMode",
};

const PROVIDER_OPTION_TO_CURSOR_SDK_PARAMETER: Readonly<Record<string, string>> = {
  contextWindow: "context",
  fastMode: "fast",
};

export function cursorSdkProviderOptionId(parameterId: string): string {
  return CURSOR_SDK_PARAMETER_TO_PROVIDER_OPTION[parameterId] ?? parameterId;
}

function cursorSdkParameterId(providerOptionId: string): string {
  return PROVIDER_OPTION_TO_CURSOR_SDK_PARAMETER[providerOptionId] ?? providerOptionId;
}

export function cursorSdkParameterPriority(parameterId: string): number {
  switch (parameterId) {
    case "effort":
    case "reasoning":
      return 0;
    case "context":
      return 1;
    case "fast":
      return 2;
    case "thinking":
      return 3;
    default:
      return 4;
  }
}

export function cursorModelContextWindow(modelSelection: ModelSelection): number {
  for (const option of modelSelection.options ?? []) {
    if (option.id !== "contextWindow" && option.id !== "context") {
      continue;
    }
    const raw = String(option.value).trim().toLowerCase();
    const match = raw.match(/^(\d+(?:\.\d+)?)\s*(k|m)?$/);
    if (!match) {
      continue;
    }
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) {
      continue;
    }
    const unit = match[2];
    const tokens =
      unit === "m" ? Math.round(value * 1_000_000) : unit === "k" ? Math.round(value * 1_000) : Math.round(value);
    if (tokens > 0) {
      return tokens;
    }
  }
  const slug = modelSelection.model.trim().toLowerCase();
  if (slug.startsWith("gemini-") || slug.startsWith("muse-") || slug.startsWith("claude-opus-") || slug.startsWith("claude-fable-")) {
    return 1_000_000;
  }
  return 200_000;
}

export function cursorSdkModelSelection(modelSelection: ModelSelection): CursorSdkModelSelection {
  return {
    id: modelSelection.model === "auto" ? "default" : modelSelection.model,
    ...(modelSelection.options === undefined || modelSelection.options.length === 0
      ? {}
      : {
          params: modelSelection.options.map((option): ModelParameterValue => ({
            id: cursorSdkParameterId(option.id),
            value: String(option.value),
          })),
        }),
  };
}
