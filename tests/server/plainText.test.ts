import { describe, expect, it } from "vitest";
import { plainText } from "@/server/agent/plainText";

describe("plain text replies", () => {
  it("takes out Markdown marks and keeps each item on its own line", () => {
    expect(plainText("Here's the new house:\n\n- **Ground floor:** an open plan\n- **First floor:** five *bright* bedrooms\n\n## Next\nUse `Undo`.")).toBe(
      "Here's the new house:\nGround floor: an open plan\nFirst floor: five bright bedrooms\nNext\nUse Undo.",
    );
  });

  it("leaves ordinary writing alone", () => {
    for (const text of ["It's 9.0 × 11.0 m, from 132 m² - a bit smaller.", "3 * 4 m and 2 * 5 m", "A well-lit room. Undo brings the old one back."]) expect(plainText(text)).toBe(text);
  });
});
