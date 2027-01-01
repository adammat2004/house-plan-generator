import { roomDesignRequestSchema, type RoomDesignReply } from "@/domain/interior/designRequest";
import { designRoom } from "@/server/interiorDesigner";
import { createDailyCap, createRateLimiter, visitorOf } from "@/server/rateLimit";

/**
 * Designs the inside of one room with Claude. A house is many of these, asked
 * for by the browser a few at a time (editor/state/interiorJobs.ts), so each
 * visitor gets enough for a mansion. The server keeps nothing between rooms.
 */

/** designRoom stops at 50 s, inside this. */
export const maxDuration = 60;

const MAX_BODY_BYTES = 200_000;
const limiter = createRateLimiter({ windowMs: 10 * 60 * 1000, limit: 120 });
const daily = createDailyCap(() => Number(process.env.CLAUDE_DAILY_LIMIT ?? 0));

const answer = (reply: RoomDesignReply, status = 200) => Response.json(reply, { status });

export async function POST(request: Request) {
  if (!limiter.allow(visitorOf(request))) return answer({ ok: false, next: "stop", message: "That's a lot of rooms at once. Carry on in a few minutes." }, 429);
  if (daily.full()) return answer({ ok: false, next: "stop", message: "Today's AI requests have all been used. Carry on tomorrow." }, 429);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return answer({ ok: false, next: "skip", message: "That room is too big to send." }, 413);
  const body = roomDesignRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return answer({ ok: false, next: "skip", message: "That room couldn't be read." }, 400);
  const reply = await designRoom(body.data, undefined, request.signal);
  if (reply.ok) daily.record();
  return answer(reply);
}
