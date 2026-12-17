import { agentPhotoSchema } from "@/domain/agent/request";
import { readHousePhoto } from "@/server/housePhotoReader";
import { createDailyCap, createRateLimiter, visitorOf } from "@/server/rateLimit";

/**
 * Reads a photo of a house into the exterior model (roof, walls, details),
 * for Home to build a house that looks like it. Limited like the other AI
 * routes: each call spends from the project's API key.
 */

/** Claude's call stops at 40 s, so the route answers before this. */
export const maxDuration = 45;

const limiter = createRateLimiter({ windowMs: 10 * 60 * 1000, limit: 10 });
const daily = createDailyCap(() => Number(process.env.CLAUDE_DAILY_LIMIT ?? 0));

export async function POST(request: Request) {
  if (!limiter.allow(visitorOf(request))) return Response.json({ error: "Too many photos at once. Try again in a few minutes." }, { status: 429 });
  if (daily.full()) return Response.json({ error: "Today's AI requests have all been used. Try again tomorrow." }, { status: 429 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send JSON." }, { status: 400 });
  }
  const parsed = agentPhotoSchema.safeParse((body as { photo?: unknown } | null)?.photo);
  if (!parsed.success) return Response.json({ error: "That photo isn't in the expected shape, or it's too large." }, { status: 400 });
  const result = await readHousePhoto(parsed.data);
  if (!result.ok) return Response.json({ error: result.message }, { status: result.status });
  daily.record();
  return Response.json({ reading: result.reading, model: result.model });
}
