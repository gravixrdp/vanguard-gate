import { describe, expect, it } from "vitest";
import { parseChannelReference } from "../src/domain/chat.js";
import { escapeHtml, percent, renderCard, truncate } from "../src/telegram/format.js";
import { extractRefFromUrl } from "../src/services/invites.js";

describe("parseChannelReference", () => {
  it("accepts usernames with and without a prefix", () => {
    expect(parseChannelReference("@vanguard_news")).toMatchObject({ ref: "@vanguard_news", username: "vanguard_news" });
    expect(parseChannelReference("vanguard_news")).toMatchObject({ ref: "@vanguard_news" });
    expect(parseChannelReference("https://t.me/vanguard_news")).toMatchObject({ ref: "@vanguard_news" });
  });

  it("accepts numeric channel ids", () => {
    expect(parseChannelReference("-1001234567890")).toMatchObject({ channelId: -1001234567890 });
  });

  it("accepts private invite links", () => {
    expect(parseChannelReference("https://t.me/+AbCdEf123")).toMatchObject({ ref: "+AbCdEf123" });
  });

  it("rejects nonsense", () => {
    expect(parseChannelReference("   ")).toBeNull();
    expect(parseChannelReference("!!!")).toBeNull();
  });
});

describe("formatting helpers", () => {
  it("escapes HTML so member content cannot break markup", () => {
    expect(escapeHtml("<b>Ada & Co</b>")).toBe("&lt;b&gt;Ada &amp; Co&lt;/b&gt;");
  });

  it("truncates with an ellipsis", () => {
    expect(truncate("Vanguard Founders Club", 10)).toBe("Vanguard …");
    expect(truncate("short", 10)).toBe("short");
  });

  it("formats percentages safely", () => {
    expect(percent(1, 4)).toBe("25%");
    expect(percent(5, 0)).toBe("0%");
  });

  it("renders a card with brand, title and footer", () => {
    const card = renderCard({
      title: "Access is paused",
      subtitle: "Your access is limited",
      blocks: [{ heading: "Channel gate", lines: ["alpha COMPLETE"] }],
      footnote: "Only you can see this",
    });
    expect(card).toContain("<b>VANGUARD</b>");
    expect(card).toContain("Access is paused");
    expect(card).toContain("CHANNEL GATE");
    expect(card).toContain("<i>Only you can see this</i>");
  });
});

describe("extractRefFromUrl", () => {
  it("reads invite link codes", () => {
    expect(extractRefFromUrl("https://t.me/+AbC_123-x")).toBe("AbC_123-x");
    expect(extractRefFromUrl("https://t.me/vanguard_news")).toBeNull();
  });
});
