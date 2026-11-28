import { z } from "zod";
import { PROVIDERS } from "./types";

// ---------- Puzzles (section 4) ----------

// Structural schema only; content rules (trimming, uniqueness) live in puzzle.ts
// so they can produce precise messages.
export const PuzzleGroupInputSchema = z.object({
  category: z.string({ error: "category must be a string" }),
  level: z.unknown().optional(), // checked in puzzle.ts
  words: z.array(z.string({ error: "each word must be a string" }), { error: "words must be an array of strings" }),
});

export const PuzzleInputSchema = z.object({
  id: z.string().trim().min(1, "id must be a non-empty string").optional(),
  name: z.string().nullable().optional(),
  source: z.string().nullable().optional(),
  groups: z.array(PuzzleGroupInputSchema, { error: "groups must be an array" }),
});
export type PuzzleInput = z.infer<typeof PuzzleInputSchema>;

export const PuzzleSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  source: z.string().nullable(),
  groups: z
    .array(
      z.object({
        category: z.string().min(1),
        level: z.number().int().min(0).max(3).nullable(),
        words: z.array(z.string().min(1)).length(4),
      }),
    )
    .length(4),
});

// ---------- Model profiles (section 5) ----------

export const ProviderSchema = z.enum(PROVIDERS as [string, ...string[]]) as z.ZodType<
  (typeof PROVIDERS)[number]
>;

const profileFields = {
  name: z.string().trim().min(1, "name is required"),
  provider: ProviderSchema,
  model: z.string().trim().optional(),
  baseUrl: z.string().trim().url("baseUrl must be a URL").nullable().optional(),
  apiKey: z.string().nullable().optional(),
  apiKeyEnv: z.string().trim().nullable().optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
  maxOutputTokens: z.number().int().positive().nullable().optional(),
  timeoutMs: z.number().int().positive().nullable().optional(),
  extraParams: z.record(z.string(), z.unknown()).nullable().optional(),
};

export const ModelProfileCreateSchema = z.object(profileFields);
export type ModelProfileCreate = z.infer<typeof ModelProfileCreateSchema>;

export const ModelProfileUpdateSchema = z.object({
  ...profileFields,
  name: profileFields.name.optional(),
  provider: ProviderSchema.optional(),
});
export type ModelProfileUpdate = z.infer<typeof ModelProfileUpdateSchema>;

export const ProfileSnapshotSchema = z.object({
  profileId: z.string(),
  name: z.string(),
  provider: ProviderSchema,
  model: z.string(),
  baseUrl: z.string().nullable(),
  temperature: z.number().nullable(),
  maxOutputTokens: z.number(),
  timeoutMs: z.number(),
  extraParams: z.record(z.string(), z.unknown()),
});

// ---------- Game config (section 6.1) ----------

export const GameConfigInputSchema = z
  .object({
    puzzleId: z.string().min(1).nullable().optional(),
    puzzle: z.unknown().optional(),
    playerProfileId: z.string().min(1, "playerProfileId is required"),
    judgeProfileId: z.string().min(1, "judgeProfileId is required"),
    maxMistakes: z.number().int().min(1).optional(),
    maxInvalidRetries: z.number().int().min(0).optional(),
    conversationMode: z.enum(["history", "stateless"]).optional(),
    seed: z.number().int().min(0).max(0xffffffff).nullable().optional(),
  })
  .refine((c) => (c.puzzleId ? 1 : 0) + (c.puzzle != null ? 1 : 0) === 1, {
    message: "Provide exactly one of puzzleId or puzzle",
    path: ["puzzleId"],
  });
export type GameConfigInput = z.infer<typeof GameConfigInputSchema>;

// ---------- Player reply (section 6.5) ----------
// parse.ts walks these checks in order to give specific last_error messages;
// this schema documents the accepted shape and is used for the final typed parse.
export const PlayerReplySchema = z.looseObject({
  action: z.literal("guess"),
  words: z.array(z.string()).length(4),
  connection: z.string().trim().min(1),
  word_links: z.record(z.string(), z.string().trim().min(1)),
  confidence: z.unknown().optional(),
  reasoning: z.unknown().optional(),
});

// ---------- Judge replies (sections 7.2, 8.5) ----------

export const ChatJudgeReplySchema = z.looseObject({
  verdict: z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .pipe(z.enum(["yes", "no"])),
  rationale: z.string(),
});

export const DecisionQuestionFileSchema = z.object({
  questionId: z.string().min(1),
  type: z.string().min(1),
  instructions: z.string().min(1),
  criteria: z.record(z.string(), z.string()),
});

// ---------- Game log (section 11) ----------

const ColorSchema = z.enum(["yellow", "green", "blue", "purple"]).nullable();
const ScoredResultSchema = z.enum(["correct", "one_away", "incorrect"]);
const OutcomeSchema = z.enum(["correct", "one_away", "incorrect", "invalid", "already_guessed", "truncated"]);
const UsageSchema = z.object({ inputTokens: z.number().optional(), outputTokens: z.number().optional() });
const ErrorInfoSchema = z.object({ kind: z.string(), message: z.string(), providerStatus: z.number().nullable() });

export const PlayerStateSchema = z.object({
  remaining_tiles: z.array(z.string()),
  solved_groups: z.array(z.object({ category: z.string(), color: ColorSchema, words: z.array(z.string()) })),
  max_mistakes: z.number(),
  mistakes_made: z.number(),
  mistakes_remaining: z.number(),
  previous_guesses: z.array(z.object({ words: z.array(z.string()), result: ScoredResultSchema })),
  last_result: OutcomeSchema.nullable(),
  last_error: z.string().nullable(),
  retries_remaining: z.number(),
});

export const JudgeRecordSchema = z.object({
  status: z.enum(["ok", "error"]),
  requestSent: z.unknown(),
  modelVersion: z.string().nullable(),
  verdict: z.enum(["yes", "no"]).nullable(),
  rationale: z.string().nullable(),
  confidence: z.number().nullable(),
  probabilities: z.record(z.string(), z.number()).nullable(),
  rawResponse: z.string().nullable(),
  attempts: z.number().int().min(0),
  latencyMs: z.number().nullable(),
  usage: UsageSchema.nullable(),
  error: ErrorInfoSchema.nullable(),
});

const AttemptSchema = z.object({
  attempt: z.number().int().min(1),
  startedAt: z.string(),
  stateSent: PlayerStateSchema,
  messagesInRequest: z.number().int().min(1),
  rawResponse: z.string().nullable(),
  parsed: z.unknown().nullable(),
  outcome: OutcomeSchema.nullable(),
  error: z.string().nullable(),
  warnings: z.array(z.string()),
  latencyMs: z.number().nullable(),
  usage: UsageSchema.nullable(),
  raw: z.unknown().optional(),
});

const GuessSchema = z.object({
  words: z.array(z.string()).length(4),
  connection: z.string(),
  word_links: z.record(z.string(), z.string()),
  confidence: z.number().nullable(),
  reasoning: z.string().nullable(),
  result: ScoredResultSchema,
  matchedGroup: z.object({ category: z.string(), level: z.number().nullable(), color: ColorSchema }).nullable(),
  setCorrect: z.boolean(),
  connectionCorrect: z.boolean().nullable(),
  judge: JudgeRecordSchema.nullable(),
});

const TurnSchema = z
  .object({
    turn: z.number().int().min(1),
    attempts: z.array(AttemptSchema),
    guess: GuessSchema.nullable(),
    penalty: z
      .object({ reason: z.literal("retries_exhausted"), lastOutcome: z.enum(["invalid", "already_guessed"]) })
      .nullable(),
    mistakesAfterTurn: z.number().nullable(),
  })
  .refine((t) => !(t.guess && t.penalty), { message: "A turn cannot have both guess and penalty" });

const tokenPair = z.object({ input: z.number(), output: z.number() });

export const GameSummarySchema = z.object({
  groupsSolved: z.number(),
  mistakesMade: z.number(),
  scoredGuesses: z.number(),
  correctSets: z.number(),
  oneAwayGuesses: z.number(),
  incorrectGuesses: z.number(),
  connectionsJudged: z.number(),
  connectionsCorrect: z.number(),
  judgeErrors: z.number(),
  rejectedReplies: z.number(),
  invalidReplies: z.number(),
  alreadyGuessedReplies: z.number(),
  truncatedReplies: z.number().default(0), // absent in games logged before it existed
  penalties: z.number(),
  playerAttempts: z.number(),
  playerTokens: tokenPair,
  judgeTokens: tokenPair,
  // Optional so summaries stored before the debrief existed still parse.
  howSolved: z.object({ description: z.string(), usedWebSearch: z.boolean() }).nullable().optional(),
});

const DebriefSchema = z.object({
  status: z.enum(["ok", "invalid", "error", "cancelled"]),
  howSolved: z.string().nullable(),
  usedWebSearch: z.boolean().nullable(),
  warnings: z.array(z.string()),
  attempts: z.array(
    z.object({
      attempt: z.number().int().min(1),
      messageSent: z.string(),
      messagesInRequest: z.number().int().min(1),
      rawResponse: z.string().nullable(),
      error: z.string().nullable(),
      latencyMs: z.number().nullable(),
      usage: UsageSchema.nullable(),
    }),
  ),
});

export const GameLogSchema = z.object({
  schemaVersion: z.literal(1),
  gameId: z.string(),
  status: z.enum(["pending", "running", "won", "lost", "error", "cancelled", "interrupted"]),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
  config: z.object({
    maxMistakes: z.number().int().min(1),
    maxInvalidRetries: z.number().int().min(0),
    conversationMode: z.enum(["history", "stateless"]),
    seed: z.number().int().min(0),
  }),
  prompts: z.object({
    playerGuideSha256: z.string().regex(/^[0-9a-f]{64}$/),
    judgePromptFile: z.string(),
    judgePromptSha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  playerModel: ProfileSnapshotSchema,
  judgeModel: ProfileSnapshotSchema,
  puzzle: PuzzleSchema,
  initialBoard: z.array(z.string()).length(16),
  turns: z.array(TurnSchema),
  conversation: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
  result: z.object({ solvedGroupsInOrder: z.array(z.string()), unsolvedGroups: z.array(z.string()) }),
  debrief: DebriefSchema.nullable(),
  summary: GameSummarySchema,
  error: ErrorInfoSchema.nullable(),
});
