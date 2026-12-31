import { describe, expect, it } from "vitest";
import { briefFromWords } from "@/domain/brief/fromWords";
import { freeName, houseName } from "@/domain/brief/houseName";

describe("the basics of a description, read without the AI", () => {
  it("picks out bedrooms, bathrooms, storeys, shape, size and extra rooms", () => {
    const { brief, understood } = briefFromWords("A six-bed, 3 bathroom two storey L-shaped house with a garage and a home office, about 2,600 sq ft")!;
    expect(brief).toMatchObject({ bedrooms: 6, bathrooms: 3, storeys: 2, houseShape: "L", targetArea: 242 });
    expect(brief.requiredSpaces).toEqual(expect.arrayContaining(["kitchen", "living", "garage", "office"]));
    expect(understood).toEqual(["6 bedrooms", "3 bathrooms", "two storeys", "an L shape", "an office", "a garage", "about 242 m²"]);
  });

  it("takes the whole house's count, not a part's", () => {
    expect(briefFromWords("5 beds, one bedroom downstairs, single-storey extension, two storey")!.brief).toMatchObject({ bedrooms: 5, storeys: 2 });
  });

  it("knows a bungalow is on one floor, and that no garage means none", () => {
    const { brief } = briefFromWords("4 bed bungalow with no garage")!;
    expect(brief.storeys).toBeUndefined();
    expect(brief.requiredSpaces).not.toContain("garage");
  });

  it("says when there was nothing about the rooms, and keeps to what can be planned", () => {
    expect(briefFromWords("White render and slate, with a porch")).toBeNull();
    expect(briefFromWords("a 20 bedroom mansion on 4 floors")!.brief).toMatchObject({ bedrooms: 12, storeys: 3 });
  });
});

describe("a described house's name", () => {
  it.each([
    ["I want a modern farmhouse with 5 beds", "5-bed modern farmhouse"],
    ["A six bedroom two-storey house with a garage", "6-bed two-storey house"],
    ["A 4 bed dormer bungalow, white render and slate", "4-bed dormer bungalow"],
    ["I'd like a stone cottage by the sea", "Stone cottage"],
    ["3bed red-brick Georgian house", "3-bed red-brick Georgian house"],
    ["like this, with four bedrooms", "4-bed house"],
    ["White render and slate, with a porch", "White render and slate, with a porch"],
  ])("%s", (words, name) => expect(houseName(words)).toBe(name));

  it("goes by the rooms the house has, when they're known", () => {
    expect(houseName("a modern house for a family of five", 4)).toBe("4-bed modern house");
  });

  it("is short, and nothing when nothing was said", () => {
    expect(houseName("Something calm for my mother near the river, with a view and lots of light")!.length).toBeLessThanOrEqual(41);
    expect(houseName("a house")).toBeNull();
    expect(houseName("  ")).toBeNull();
  });

  it("is numbered when it's taken", () => {
    expect(freeName("Stone cottage", ["My house"])).toBe("Stone cottage");
    expect(freeName("Stone cottage", ["stone cottage", "Stone cottage 2"])).toBe("Stone cottage 3");
  });
});
