// Built-in decision-model specs. Wire formats per the vendors' docs; see README "Decision models".
import type { Provider } from "@/engine/types";
import type { DecisionSpec } from "./spec";

const probsRecord = "answers.{questionId}.probabilities";

export const JEV_SPEC: DecisionSpec = {
  url: "{baseUrl}/v1/systemone",
  auth: { header: "Authorization", prefix: "Bearer " },
  body: {
    model: "$model",
    state: "$evidence",
    questions: { $questionId: { type: "choice", instructions: "$instructions", criteria: "$criteria" } },
  },
  response: {
    choice: "answers.{questionId}.choice",
    confidence: "answers.{questionId}.confidence",
    probabilities: probsRecord,
    probabilitiesFormat: "record",
    model: "model",
    inputTokens: "usage.input_tokens",
    outputTokens: "usage.output_tokens",
  },
};

/** Gemini Decision: POST {base}/decisions with x-goog-api-key; same shape as Jev but `input`. */
export const GEMINI_DECISION_SPEC: DecisionSpec = {
  url: "{baseUrl}/decisions",
  auth: { header: "x-goog-api-key" },
  body: {
    model: "$model",
    input: "$evidence",
    questions: { $questionId: { type: "choice", instructions: "$instructions", criteria: "$criteria" } },
  },
  response: {
    choice: "answers.{questionId}.choice",
    confidence: "answers.{questionId}.confidence",
    probabilities: probsRecord,
    probabilitiesFormat: "record",
    inputTokens: "usage.total_input_tokens",
    outputTokens: "usage.total_output_tokens",
  },
};

/** OpenAI Decisions: POST {base}/decisions; questions are an array and answers come back as an array by `name`. */
export const OPENAI_DECISION_SPEC: DecisionSpec = {
  url: "{baseUrl}/decisions",
  auth: { header: "Authorization", prefix: "Bearer " },
  body: {
    model: "$model",
    input: "$evidence",
    questions: [{ type: "choice", name: "$questionId", instructions: "$instructions", choices: "$choices" }],
  },
  response: {
    answer: "answers[name={questionId}]",
    choice: "answers[name={questionId}].choice",
    confidence: "answers[name={questionId}].confidence",
    probabilities: "answers[name={questionId}].probabilities",
    probabilitiesFormat: "valueProbabilityArray",
    inputTokens: "usage.input_tokens",
    outputTokens: "usage.output_tokens",
  },
};

/** Starting point shown for the custom provider. */
export const CUSTOM_TEMPLATE_SPEC: DecisionSpec = {
  ...JEV_SPEC,
  url: "{baseUrl}/v1/decide",
};

export const DECISION_SPECS: Partial<Record<Provider, DecisionSpec>> = {
  typesafe: JEV_SPEC,
  google_decision: GEMINI_DECISION_SPEC,
  openai_decision: OPENAI_DECISION_SPEC,
  decision_custom: CUSTOM_TEMPLATE_SPEC,
};
