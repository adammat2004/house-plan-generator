import { describe, expect, it } from "vitest";
import type { PhotoReading } from "@/domain/agent/photoMatch";
import type { ClaudeClient } from "@/server/designInterpreter";
import { readHousePhoto } from "@/server/housePhotoReader";

const photo = { mediaType: "image/jpeg" as const, data: "A".repeat(400) };

function stub(answer: () => unknown) {
  const calls: Array<Record<string, unknown>> = [];
  const client = { beta: { messages: { parse: async (params: Record<string, unknown>) => (calls.push(params), answer()) } } } as unknown as ClaudeClient;
  return { client, calls };
}

describe("reading a photo of a house", () => {
  it("sends the photo with a fixed schema and returns the reading", async () => {
    const reading = { isHouse: true, summary: "A cottage." } as PhotoReading;
    const { client, calls } = stub(() => ({ stop_reason: "end_turn", parsed_output: reading, model: "m" }));
    const result = await readHousePhoto(photo, client);
    expect(result).toEqual({ ok: true, reading, model: "m" });
    const content = (calls[0].messages as Array<{ content: Array<{ type: string; source?: { data: string } }> }>)[0].content;
    expect(content[0]).toMatchObject({ type: "image", source: { data: photo.data } });
    expect(calls[0].output_config).toMatchObject({ format: expect.anything() });
  });

  it("says plainly when it can't", async () => {
    expect(await readHousePhoto(photo, stub(() => ({ stop_reason: "refusal", parsed_output: null })).client)).toMatchObject({ ok: false, status: 422 });
    expect(await readHousePhoto(photo, stub(() => ({ stop_reason: "max_tokens", parsed_output: null })).client)).toMatchObject({ ok: false, status: 502 });
  });
});
