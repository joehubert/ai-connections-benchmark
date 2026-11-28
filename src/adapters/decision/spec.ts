// Declarative description of a "decision model" HTTP API (shared evidence + typed questions -> probabilities).
// JSON-serialisable so custom APIs can be configured from the UI without code.
import { z } from "zod";

export const DecisionSpecSchema = z.object({
  /** Request URL. `{baseUrl}` and `{model}` are interpolated. */
  url: z.string().min(1),
  auth: z.object({ header: z.string().min(1), prefix: z.string().optional() }),
  /**
   * Request body template. A string that is exactly `$model`, `$evidence`, `$questionId`, `$instructions`,
   * `$criteria` ({value: description} map) or `$choices` ([{value, description}] array) is replaced by that
   * value. `$questionId` also works as an object key.
   */
  body: z.record(z.string(), z.unknown()),
  response: z.object({
    /** Path to the answer object (optional; used to detect refusals via its `type`). */
    answer: z.string().optional(),
    /** Path to the chosen value ("yes" | "no"). Paths: dots, `{questionId}`, and `arr[key=value]` selectors. */
    choice: z.string().min(1),
    confidence: z.string().optional(),
    probabilities: z.string().optional(),
    probabilitiesFormat: z.enum(["record", "valueProbabilityArray"]).optional(),
    model: z.string().optional(),
    inputTokens: z.string().optional(),
    outputTokens: z.string().optional(),
  }),
});
export type DecisionSpec = z.infer<typeof DecisionSpecSchema>;

/** Where a custom spec lives on a profile (stripped before extraParams are merged into the request body). */
export const DECISION_SPEC_KEY = "decisionSpec";
