export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { createProfile, listProfiles } from "@/services/profiles";
import { encryptionAvailable } from "@/services/crypto";
import { handle, json, readJson } from "@/services/http";

export const GET = handle(() => json({ models: listProfiles(), encryptionAvailable: encryptionAvailable() }));
export const POST = handle(async (req: Request) => json(createProfile(await readJson(req)), 201));
