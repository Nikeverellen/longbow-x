// VX-01: each persona says hello in a 1:1 DM and gets a reply naming their
// role; no channel mixes tiers. (VX-01 has no test ID in the brief; this
// file covers its "done when".)
import { describe, expect, it } from "vitest";
import {
  DM_ONLY_REPLY,
  HELP_REPLY,
  PERSONAS,
  decide,
  parsePersonaDirectory,
  replyPlacement,
  type InboundMessage,
} from "../lib/personas";

// Fake Slack user IDs for the test only.
const directory = parsePersonaDirectory(
  JSON.stringify({ U0MARCO: "marco", U0SANDRA: "sandra", U0NICOLAS: "nicolas", U0BRANDX: "brand_x" }),
);

const dm = (userId: string, text = "hello"): InboundMessage => ({
  userId,
  isBot: false,
  isEdit: false,
  channelType: "im",
  text,
});

describe("hello in a DM names the persona's role", () => {
  const cases = [
    ["U0MARCO", "Marco", "Sales rep", "Distributor tier"],
    ["U0SANDRA", "Sandra", "Account manager", "Wholesaler tier"],
    ["U0NICOLAS", "Nicolas", "Territory owner", "Distributor tier"],
    ["U0BRANDX", "Brand X", "Brand manager", "Brand tier"],
  ] as const;

  for (const [userId, name, role, tier] of cases) {
    it(`${name} gets ${role}`, () => {
      const d = decide(directory, dm(userId));
      expect(d.kind).toBe("reply");
      if (d.kind !== "reply") return;
      expect(d.text).toContain(`Hello ${name}.`);
      expect(d.text).toContain(role);
      expect(d.text).toContain(tier);
    });
  }

  it("each reply names only its own persona", () => {
    const d = decide(directory, dm("U0SANDRA"));
    if (d.kind !== "reply") throw new Error("expected a reply");
    for (const other of ["Marco", "Nicolas", "Brand X", "Grossist Ost"]) {
      expect(d.text).not.toContain(other);
    }
  });

  it("accepts the usual greetings", () => {
    for (const text of ["Hello", "hi!", "Hey Longbow", "Grüezi", "good morning"]) {
      const d = decide(directory, dm("U0MARCO", text));
      expect(d.kind === "reply" && d.text.startsWith("Hello Marco.")).toBe(true);
    }
  });
});

describe("no channel mixes tiers", () => {
  it("a mention in a channel only points to the DM", () => {
    for (const channelType of ["channel", "group", "mpim"]) {
      const d = decide(directory, { ...dm("U0NICOLAS"), channelType });
      expect(d).toEqual({ kind: "reply", text: DM_ONLY_REPLY });
    }
  });

  it("the channel pointer carries no persona data", () => {
    for (const p of Object.values(PERSONAS)) {
      expect(DM_ONLY_REPLY).not.toContain(p.name);
      expect(DM_ONLY_REPLY).not.toContain(p.scope);
    }
  });
});

describe("who gets an answer", () => {
  it("ignores people who are not one of the four personas", () => {
    expect(decide(directory, dm("U0STRANGER"))).toEqual({ kind: "ignore", reason: "unknown_user" });
  });

  it("ignores bots and edits", () => {
    expect(decide(directory, { ...dm("U0MARCO"), isBot: true }).kind).toBe("ignore");
    expect(decide(directory, { ...dm("U0MARCO"), isEdit: true }).kind).toBe("ignore");
  });

  it("anything else gets what that persona can do, never a model turn", () => {
    const d = decide(directory, dm("U0MARCO", "Garage Müller wants 0W-20"));
    expect(d).toMatchObject({ kind: "reply", text: HELP_REPLY.marco });
    expect(decide(directory, dm("U0NICOLAS", "ok thanks"))).toMatchObject({ text: expect.stringContaining("build plan") });
  });
});

describe("persona directory", () => {
  it("is empty when unset", () => {
    expect(parsePersonaDirectory(undefined)).toEqual({});
  });

  it("rejects unknown personas, duplicates, bad IDs and bad JSON", () => {
    expect(() => parsePersonaDirectory('{"U0A":"ceo"}')).toThrow(/unknown persona/);
    expect(() => parsePersonaDirectory('{"U0A":"marco","U0B":"marco"}')).toThrow(/mapped twice/);
    expect(() => parsePersonaDirectory('{"marco":"marco"}')).toThrow(/not a Slack user ID/);
    expect(() => parsePersonaDirectory("{")).toThrow(/not valid JSON/);
  });

  it("maps each persona to the tier in the test brief", () => {
    expect(PERSONAS.marco.tier).toBe("distributor");
    expect(PERSONAS.sandra.tier).toBe("wholesaler");
    expect(PERSONAS.nicolas.tier).toBe("distributor");
    expect(PERSONAS.brand_x.tier).toBe("brand");
  });
});

describe("where the reply goes", () => {
  it("a top-level DM gets a reply in the DM itself, not a thread", () => {
    expect(replyPlacement("im", "1700000000.000100", "1700000000.000100")).toBe("conversation");
    expect(replyPlacement("im", "1700000000.000100", undefined)).toBe("conversation");
  });
  it("a message written inside a DM thread is answered in that thread", () => {
    expect(replyPlacement("im", "1700000000.000200", "1700000000.000100")).toBe("thread");
  });
  it("a mention in a channel keeps the DM pointer in a thread", () => {
    expect(replyPlacement("channel", "1700000000.000100", "1700000000.000100")).toBe("thread");
  });
});
