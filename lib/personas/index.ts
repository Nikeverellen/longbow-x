// Persona-to-tier mapping for the Slack front door (VX-01).
//
// Four personas from the test brief §3. Each one talks to Longbow only in a
// 1:1 DM with the bot; no channel mixes tiers. Everything here is pure and
// deterministic: no model call, no database.

export type Tier = "brand" | "distributor" | "wholesaler";

export type PersonaId = "marco" | "sandra" | "nicolas" | "brand_x";

export interface Persona {
  readonly id: PersonaId;
  /** Name in the demo. */
  readonly name: string;
  /** Role, as the reply names it. */
  readonly role: string;
  readonly tier: Tier;
  /** What the persona's walls are scoped to (used by later tasks for RLS). */
  readonly scope: string;
  /** Sends field notes that become signals (VX-05). */
  readonly reportsNotes: boolean;
  /** For a wholesaler's account manager: the wholesaler whose outlets she may name. */
  readonly wholesalerId: string | null;
  readonly language: "en";
}

export const PERSONAS: Readonly<Record<PersonaId, Persona>> = {
  marco: {
    id: "marco",
    name: "Marco",
    role: "Sales rep",
    tier: "distributor",
    scope: "Zug & Luzern",
    reportsNotes: true,
    wholesalerId: null,
    language: "en",
  },
  sandra: {
    id: "sandra",
    name: "Sandra",
    role: "Account manager",
    tier: "wholesaler",
    scope: "AutoTeile Mitte AG",
    reportsNotes: true,
    wholesalerId: "autoteile-mitte",
    language: "en",
  },
  nicolas: {
    id: "nicolas",
    name: "Nicolas",
    role: "Territory owner",
    tier: "distributor",
    scope: "Switzerland × PCMO",
    reportsNotes: false,
    wholesalerId: null,
    language: "en",
  },
  brand_x: {
    id: "brand_x",
    name: "Brand X",
    role: "Brand manager",
    tier: "brand",
    scope: "OEM range",
    reportsNotes: false,
    wholesalerId: null,
    language: "en",
  },
};

/** Slack user ID → persona ID, as configured for the demo workspace. */
export type PersonaDirectory = Readonly<Record<string, PersonaId>>;

/**
 * Reads the Slack user ID → persona map from `LONGBOW_SLACK_PERSONAS`,
 * a JSON object such as `{"U0123ABCD":"marco"}`. Unknown persona IDs,
 * duplicates of one persona, and malformed JSON are rejected, so a typo
 * never gives someone the wrong tier.
 */
export function parsePersonaDirectory(raw: string | undefined): PersonaDirectory {
  if (!raw || raw.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("LONGBOW_SLACK_PERSONAS is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("LONGBOW_SLACK_PERSONAS must be a JSON object of Slack user ID → persona ID");
  }
  const directory: Record<string, PersonaId> = {};
  const seen = new Set<PersonaId>();
  for (const [userId, personaId] of Object.entries(parsed)) {
    if (!/^[UW][A-Z0-9]+$/.test(userId)) {
      throw new Error(`LONGBOW_SLACK_PERSONAS: "${userId}" is not a Slack user ID`);
    }
    if (typeof personaId !== "string" || !(personaId in PERSONAS)) {
      throw new Error(`LONGBOW_SLACK_PERSONAS: unknown persona "${String(personaId)}"`);
    }
    const id = personaId as PersonaId;
    if (seen.has(id)) {
      throw new Error(`LONGBOW_SLACK_PERSONAS: persona "${id}" is mapped twice`);
    }
    seen.add(id);
    directory[userId] = id;
  }
  return directory;
}

export function resolvePersona(
  directory: PersonaDirectory,
  slackUserId: string | undefined,
): Persona | undefined {
  if (!slackUserId) return undefined;
  const id = directory[slackUserId];
  return id ? PERSONAS[id] : undefined;
}

const GREETING = /^\s*(hello|hi|hey|hallo|grüezi|gruezi|good (morning|afternoon|evening))\b/i;

export function isGreeting(text: string): boolean {
  return GREETING.test(text);
}

const TIER_LABEL: Readonly<Record<Tier, string>> = {
  brand: "Brand",
  distributor: "Distributor",
  wholesaler: "Wholesaler",
};

export function greetingReply(persona: Persona): string {
  return (
    `Hello ${persona.name}. You're set up as *${persona.role}* ` +
    `(${TIER_LABEL[persona.tier]} tier, ${persona.scope}). ` +
    `This DM is just between you and Longbow.`
  );
}

/** What each persona can do, for a message Longbow didn't recognise as a command, note or question. */
export const HELP_REPLY: Readonly<Record<PersonaId, string>> = {
  marco: "Send me a note about an outlet (text or voice), ask a question ending with \"?\", or ask for \"briefing for tomorrow, <outlet>\".",
  sandra: "Send me a note about one of your outlets (text or voice), ask a question ending with \"?\", or ask for your \"weekly summary\".",
  nicolas: "I didn't catch a command. Try \"build plan\", \"patterns\", \"listed\", \"monday brief\", or ask a question ending with \"?\".",
  brand_x: "Ask me a question ending with \"?\" and I'll answer with territory totals.",
};
/** @deprecated kept for older tests; the reply is now HELP_REPLY per persona. */
export const HOLDING_REPLY = HELP_REPLY.nicolas;

export const DM_ONLY_REPLY =
  "Longbow only works in a direct message, so nothing is shared across tiers. Send me a DM instead.";

/** What the Slack channel does with one inbound message. */
export type DmDecision =
  | { readonly kind: "ignore"; readonly reason: "bot" | "edit" | "unknown_user" }
  | { readonly kind: "reply"; readonly text: string; readonly persona?: Persona };

export interface InboundMessage {
  readonly userId: string | undefined;
  readonly isBot: boolean;
  readonly isEdit: boolean;
  /** Slack `channel_type`: `im` for a 1:1 DM. */
  readonly channelType: string | undefined;
  readonly text: string;
}

/**
 * Decides what Longbow does with a Slack message. Only a known persona in a
 * 1:1 DM gets an answer about themselves. A mention in any shared place gets
 * a pointer to the DM and nothing else, so no tier's data reaches a channel.
 */
export function decide(directory: PersonaDirectory, message: InboundMessage): DmDecision {
  if (message.isBot) return { kind: "ignore", reason: "bot" };
  if (message.isEdit) return { kind: "ignore", reason: "edit" };
  if (message.channelType !== "im") return { kind: "reply", text: DM_ONLY_REPLY };
  const persona = resolvePersona(directory, message.userId);
  if (!persona) return { kind: "ignore", reason: "unknown_user" };
  if (isGreeting(message.text)) return { kind: "reply", text: greetingReply(persona), persona };
  return { kind: "reply", text: HELP_REPLY[persona.id], persona };
}

/**
 * Where a reply goes. In a 1:1 DM, a top-level message gets a top-level reply
 * in the conversation; a message someone wrote inside a thread is answered in
 * that thread. Anywhere else (a mention in a channel) the pointer to the DM
 * stays in a thread under the mention, so it doesn't clutter the channel.
 */
export function replyPlacement(
  channelType: string | undefined,
  ts: string,
  threadTs: string | undefined,
): "conversation" | "thread" {
  if (channelType !== "im") return "thread";
  return !threadTs || threadTs === ts ? "conversation" : "thread";
}
