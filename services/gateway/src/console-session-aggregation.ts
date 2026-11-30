export interface ConsoleSessionAggregationRow {
  workspacePath: string;
  provider: string;
  modelLabel: string;
  tokenTotal: number;
}

export interface ConsoleModelUsage {
  sessionCount: number;
  tokenTotal: number;
}

export interface ConsoleSessionAggregation {
  workspaceTopModels: ReadonlyMap<string, string>;
  providerModelUsage: ReadonlyMap<
    string,
    ReadonlyMap<string, ConsoleModelUsage>
  >;
}

const EMPTY_MODEL_USAGE: ConsoleModelUsage = {
  sessionCount: 0,
  tokenTotal: 0,
};

export function buildConsoleSessionAggregation(
  rows: ConsoleSessionAggregationRow[],
): ConsoleSessionAggregation {
  const workspaceModelCounts = new Map<string, Map<string, number>>();
  const providerModelUsage = new Map<string, Map<string, ConsoleModelUsage>>();

  for (const row of rows) {
    if (row.modelLabel) {
      const workspaceModels =
        workspaceModelCounts.get(row.workspacePath) ?? new Map<string, number>();
      workspaceModels.set(
        row.modelLabel,
        (workspaceModels.get(row.modelLabel) ?? 0) + 1,
      );
      workspaceModelCounts.set(row.workspacePath, workspaceModels);
    }

    const providerModels =
      providerModelUsage.get(row.provider) ?? new Map<string, ConsoleModelUsage>();
    const current = providerModels.get(row.modelLabel) ?? EMPTY_MODEL_USAGE;
    providerModels.set(row.modelLabel, {
      sessionCount: current.sessionCount + 1,
      tokenTotal: current.tokenTotal + row.tokenTotal,
    });
    providerModelUsage.set(row.provider, providerModels);
  }

  const workspaceTopModels = new Map<string, string>();
  for (const [workspacePath, modelCounts] of workspaceModelCounts) {
    let topModel = "";
    let topCount = 0;
    // Map 保留首次出现顺序；同票时不覆盖即可保持原有稳定排序语义。
    for (const [modelLabel, count] of modelCounts) {
      if (count > topCount) {
        topModel = modelLabel;
        topCount = count;
      }
    }
    workspaceTopModels.set(workspacePath, topModel);
  }

  return {
    workspaceTopModels,
    providerModelUsage,
  };
}

export function resolveConsoleModelUsage(
  aggregation: ConsoleSessionAggregation,
  provider: string,
  modelId: string,
  modelLabel: string,
): ConsoleModelUsage {
  const providerModels = aggregation.providerModelUsage.get(provider);
  if (!providerModels) {
    return { ...EMPTY_MODEL_USAGE };
  }
  const idUsage = providerModels.get(modelId) ?? EMPTY_MODEL_USAGE;
  if (modelId === modelLabel) {
    return { ...idUsage };
  }
  const labelUsage = providerModels.get(modelLabel) ?? EMPTY_MODEL_USAGE;
  return {
    sessionCount: idUsage.sessionCount + labelUsage.sessionCount,
    tokenTotal: idUsage.tokenTotal + labelUsage.tokenTotal,
  };
}
