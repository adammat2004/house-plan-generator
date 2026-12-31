import { describe, expect, it } from "vitest";
import { roomsIdeas } from "@/domain/brief/ideas";
import { BRIEF_PRESETS } from "@/domain/brief/rooms";
import { DEFAULT_BRIEF, houseBriefSchema, withPicks } from "@/domain/brief/schema";

describe("ideas for the list of rooms", () => {
  for (const preset of BRIEF_PRESETS) {
    it(`each changes the rooms, and isn't offered again once taken (${preset.id})`, () => {
      const brief = withPicks(DEFAULT_BRIEF, preset.picks);
      const ideas = roomsIdeas(brief, brief.rooms!);
      expect(ideas.length).toBeGreaterThanOrEqual(4);
      for (const idea of ideas) {
        expect(houseBriefSchema.safeParse(idea.next).success, idea.title).toBe(true);
        expect(idea.next).not.toEqual(brief);
        expect(roomsIdeas(idea.next, idea.next.rooms!).map((i) => i.id), idea.title).not.toContain(idea.id);
      }
    });
  }
});
