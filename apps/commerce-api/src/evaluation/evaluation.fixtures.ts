import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluationDatasetSchema } from "./evaluation.schemas.js";
import type { EvaluationCase } from "./evaluation.types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_EVAL_DATASET_PATH = path.resolve(
  __dirname,
  "../../../../evaluation/datasets/evaluation-cases.json",
);
export const DEFAULT_EVAL_REPORTS_DIR = path.resolve(__dirname, "../../../../evaluation/reports");

export interface LoadedEvaluationDataset {
  version: string;
  hash: string;
  cases: EvaluationCase[];
}

export function loadEvaluationDataset(
  datasetPath: string = DEFAULT_EVAL_DATASET_PATH,
): LoadedEvaluationDataset {
  const rawText = fs.readFileSync(datasetPath, "utf8");
  const hash = crypto.createHash("sha256").update(rawText, "utf8").digest("hex");
  const parsed = JSON.parse(rawText) as unknown;
  const validated = evaluationDatasetSchema.parse(parsed);
  return {
    version: validated.version,
    hash,
    cases: validated.cases as EvaluationCase[],
  };
}
