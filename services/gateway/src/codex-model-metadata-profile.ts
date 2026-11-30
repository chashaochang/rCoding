export type CodexModelMetadataProfileId =
  | "bundled-exact"
  | "gpt-5.6-compatible"
  | "gpt-sol-compatible"
  | "openai-compatible-development";

export type CodexModelMetadataRecord = Record<string, unknown> & {
  slug: string;
};

export interface CodexModelMetadataProfileSelection {
  profileId: CodexModelMetadataProfileId;
  template: CodexModelMetadataRecord;
  exactBundled: boolean;
}

const GPT_56_MODEL_PATTERN =
  /^gpt-5\.6(?:$|-[a-z0-9][a-z0-9._-]*)$/i;
const STABLE_TEMPLATE_SLUGS = ["gpt-5.5", "gpt-5.4"];

export function isGpt56ModelSlug(model: string): boolean {
  return GPT_56_MODEL_PATTERN.test(model);
}

export function selectCodexModelMetadataProfile(
  bundledModels: CodexModelMetadataRecord[],
  model: string,
): CodexModelMetadataProfileSelection {
  const normalizedModel = model.trim().toLowerCase();
  const exact = bundledModels.find(
    (candidate) => candidate.slug.trim().toLowerCase() === normalizedModel,
  );
  if (exact) {
    return {
      profileId: "bundled-exact",
      template: exact,
      exactBundled: true,
    };
  }

  const stableTemplate = STABLE_TEMPLATE_SLUGS
    .map((slug) =>
      bundledModels.find(
        (candidate) => candidate.slug.trim().toLowerCase() === slug,
      ),
    )
    .find((candidate) => candidate !== undefined);
  const gpt56Template = bundledModels.find((candidate) =>
    isGpt56ModelSlug(candidate.slug),
  );

  // 仅为已确认的精确型号复用 Sol 能力，避免未知 GPT-6 变体继承推理档位。
  if (normalizedModel === "gpt-6.1-sol") {
    const solTemplate = bundledModels.find(
      (candidate) => candidate.slug.trim().toLowerCase() === "gpt-5.6-sol",
    );
    const template = solTemplate ?? gpt56Template ?? stableTemplate;
    if (!template) {
      throw new Error("codex_model_catalog_template_missing");
    }
    return {
      profileId: "gpt-sol-compatible",
      template,
      exactBundled: false,
    };
  }

  if (isGpt56ModelSlug(model)) {
    const template = gpt56Template ?? stableTemplate;
    if (!template) {
      throw new Error("codex_model_catalog_template_missing");
    }
    return {
      profileId: "gpt-5.6-compatible",
      template,
      exactBundled: false,
    };
  }

  const template = stableTemplate ?? gpt56Template;
  if (!template) {
    throw new Error("codex_model_catalog_template_missing");
  }
  return {
    profileId: "openai-compatible-development",
    template,
    exactBundled: false,
  };
}
