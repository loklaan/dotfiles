// Session topics: fit a session to a durable workstream, then make its generated
// title carry that topic as a fixed prefix. One `title` hook only: the event
// already carries the framed first user message, so no `prompt` hook and no extra
// model turn on admission.
//
// Global plugin safety: it loads in every project, so it is opt-in per project.
// A project with no `.opencode/session-topics.json` is left alone (no classifier
// call, no file, no system part), and a malformed config is never clobbered.

import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const TOPICS_VERSION = 1;
const MAX_NAME = 40;
const MAX_DESCRIPTION = 240;
const MAX_DERIVED = 160;
const CLASSIFY_TIMEOUT_MS = 20_000;

type Topic = { name: string; description: string };
type Stored = { topic: string; assignedAt: string };
type Classification = { name: string; description: string };
type AppendResult = { name: string; topics: Topic[] };
type TopicsState = { exists: boolean; valid: boolean; topics: Topic[] };

type ModelRef = { providerID: string; id: string; variant?: string };
type GenerateArgs = { model?: ModelRef; prompt: string };
type GenerateResponse = { text?: unknown };
type GenerateText = (
  args: GenerateArgs,
  options?: { signal?: AbortSignal },
) => Promise<GenerateResponse | undefined>;

type StorageLike = {
  get?(key: string): Promise<unknown> | unknown;
  set?(key: string, value: unknown): Promise<unknown> | unknown;
};

// Subset of the OpenCode 2 plugin context this plugin uses. Kept local (no
// runtime import) so the Deno test can load the module with no package
// resolution, matching tmux-resurrect.ts.
type PluginContext = {
  location?: {
    directory?: string;
    project?: { id?: string; directory?: string };
  };
  storage?: StorageLike;
  experimental?: { generate?: { text?: GenerateText } };
  session: {
    hook(
      name: "title",
      callback: (event: TitleEvent) => Promise<void>,
    ): Promise<{ dispose?: () => unknown } | undefined>;
  };
};

type TitleEvent = {
  sessionID?: string;
  model?: ModelRef;
  system?: unknown;
  messages?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// --- Hygiene ---------------------------------------------------------------

function cleanName(input: unknown): string {
  if (typeof input !== "string") return "";
  const unquoted = input
    .replace(/\s+/g, " ")
    .trim()
    .replace(
      /^["'`\u2018\u2019\u201c\u201d]+|["'`\u2018\u2019\u201c\u201d]+$/g,
      "",
    );
  // Models also like trailing colons: "Tooling:" -> "Tooling".
  return unquoted.replace(/[:\s]+$/, "").trim().slice(0, MAX_NAME).trim();
}

function cleanDescription(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.replace(/\s+/g, " ").trim().slice(0, MAX_DESCRIPTION).trim();
}

/** Fallback description for a topic that arrived without one. */
function deriveDescription(message: string): string {
  return cleanDescription(message).slice(0, MAX_DERIVED).trim();
}

// --- .opencode/session-topics.json -----------------------------------------

function normalizeEntry(entry: unknown): Topic | null {
  if (typeof entry === "string") {
    const name = cleanName(entry);
    return name ? { name, description: "" } : null;
  }
  if (!entry || typeof entry !== "object") return null;
  const record = entry as Record<string, unknown>;
  const name = cleanName(record.name ?? record.topic ?? record.title);
  return name
    ? { name, description: cleanDescription(record.description ?? record.desc) }
    : null;
}

/**
 * Tolerant read of `{ version, topics }` or a bare array. Distinguishes a
 * missing file (`exists: false`) from an unreadable/malformed one
 * (`exists: true, valid: false`) so callers never clobber a broken file.
 */
function readTopics(file: string): TopicsState {
  if (!existsSync(file)) return { exists: false, valid: false, topics: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { exists: true, valid: false, topics: [] };
  }
  const rawTopics = isRecord(parsed) ? parsed.topics : undefined;
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(rawTopics)
    ? rawTopics
    : null;
  if (!Array.isArray(list)) return { exists: true, valid: false, topics: [] };
  const topics: Topic[] = [];
  const seen = new Set<string>();
  for (const entry of list as unknown[]) {
    const topic = normalizeEntry(entry);
    if (!topic || seen.has(topic.name.toLowerCase())) continue;
    seen.add(topic.name.toLowerCase());
    topics.push(topic);
  }
  return { exists: true, valid: true, topics };
}

function findTopic(topics: Topic[], name: string): Topic | undefined {
  const key = cleanName(name).toLowerCase();
  return key
    ? topics.find((topic) => topic.name.toLowerCase() === key)
    : undefined;
}

// One in-process promise chain so concurrent sessions cannot lose an append.
let writeChain: Promise<unknown> = Promise.resolve();

function withTopicsLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.then(() => undefined, () => undefined);
  return next;
}

async function writeTopics(file: string, topics: Topic[]): Promise<void> {
  const body = JSON.stringify({ version: TOPICS_VERSION, topics }, null, 2) +
    "\n";
  await mkdir(dirname(file), { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${
    Math.random().toString(36).slice(2)
  }`;
  const temp = `${file}.${suffix}.tmp`;
  try {
    await writeFile(temp, body, "utf8");
    await rename(temp, file);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}

/** Append under the mutex, reusing the file's canonical spelling on a match. */
function appendTopic(
  file: string,
  name: string,
  description: string,
): Promise<AppendResult> {
  return withTopicsLock(async () => {
    const state = readTopics(file);
    if (!state.exists || !state.valid) return { name: "", topics: [] };
    const topics = state.topics;
    const existing = findTopic(topics, name);
    if (existing) return { name: existing.name, topics };
    const cleaned = cleanName(name);
    if (!cleaned) return { name: "", topics };
    topics.push({ name: cleaned, description: cleanDescription(description) });
    await writeTopics(file, topics);
    return { name: cleaned, topics };
  });
}

// --- Session -> topic mapping ----------------------------------------------

// Module-level mirror in case storage is unavailable or fails.
const fallbackStore = new Map<string, Stored>();
const storageKey = (projectID: string, sessionID: string) =>
  `session-topic:v1:${projectID}:${sessionID}`;

async function readStored(
  ctx: PluginContext,
  key: string,
): Promise<Stored | undefined> {
  try {
    const value = await ctx.storage?.get?.(key);
    if (isRecord(value) && value.topic) {
      return {
        topic: String(value.topic),
        assignedAt: String(value.assignedAt ?? ""),
      };
    }
  } catch {
    // Fall through to the mirror.
  }
  return fallbackStore.get(key);
}

async function writeStored(
  ctx: PluginContext,
  key: string,
  value: Stored,
): Promise<void> {
  fallbackStore.set(key, value);
  try {
    await ctx?.storage?.set?.(key, value);
  } catch {
    // The mirror is enough; a storage failure must not break titles.
  }
}

// --- Initial message + classification --------------------------------------

function extractInitialMessage(messages: unknown): string {
  if (!Array.isArray(messages)) return "";
  const user = messages.find((message) =>
    isRecord(message) && message.role === "user"
  );
  if (!isRecord(user) || !Array.isArray(user.content)) return "";
  const text = user.content
    .filter(isRecord)
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n")
    .trim();
  const framed = /<message>([\s\S]*?)<\/message>/i.exec(text);
  if (framed) return framed[1].trim();
  const conversation = /<conversation>([\s\S]*?)<\/conversation>/i.exec(text);
  if (conversation) {
    const original =
      /Original request:\s*([\s\S]*?)(?:\n\s*\n(?:User:|Assistant:|Recent conversation:)|\s*$)/i
        .exec(conversation[1]);
    return (original ? original[1] : conversation[1]).trim();
  }
  return text.trim();
}

function buildClassifierPrompt(message: string, topics: Topic[]): string {
  const list = topics
    .map((topic) =>
      `- ${topic.name}: ${topic.description || "(no description)"}`
    )
    .join("\n") || "(none yet)";
  return `You are assigning an OpenCode coding session to its parent topic.

A parent topic is a durable workstream, client, project, or long-running area of work, not the immediate technical subject of the session.
Example: a session researching a three.js wireframe character for a client's lawn business website belongs to the client's topic, not to a "three.js" topic.

Existing topics:
${list}

Rules:
- Use an existing topic only when it clearly and specifically covers this session's durable workstream.
- Otherwise create a new topic: a short name (prefer one word, max 40 characters) and a one-sentence description (max 240 characters).
- Never duplicate an existing topic; reuse its exact spelling.

The session's first user message:
<<<
${message}
>>>

Reply with JSON only. No prose, no code fences.
Existing topic fits: {"topic":"<exact existing name>"}
Nothing fits: {"topic":null,"newTopic":{"name":"<short name>","description":"<one sentence>"}}`;
}

const NO_TOPIC = new Set([
  "none",
  "null",
  "n/a",
  "na",
  "no match",
  "no topic",
  "unknown",
  "undetermined",
]);

function parseClassification(text: unknown): Classification | null {
  if (typeof text !== "string") return null;
  const body = text.trim().replace(/^```[a-zA-Z0-9_-]*\s*/, "").replace(
    /```\s*$/,
    "",
  ).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const fresh = isRecord(parsed.newTopic) ? parsed.newTopic : null;
  const freshName = fresh ? cleanName(fresh.name) : "";
  if (fresh && freshName) {
    return {
      name: freshName,
      description: cleanDescription(fresh.description),
    };
  }
  const topic = cleanName(parsed.topic);
  if (!topic || NO_TOPIC.has(topic.toLowerCase())) return null;
  return { name: topic, description: "" };
}

async function classify(
  ctx: PluginContext,
  event: TitleEvent,
  message: string,
  topics: Topic[],
): Promise<Classification | null> {
  const generate = ctx.experimental?.generate?.text;
  if (typeof generate !== "function") return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), CLASSIFY_TIMEOUT_MS);
  });
  try {
    const prompt = buildClassifierPrompt(message, topics);
    const call = Promise.resolve(generate({ model: event.model, prompt }));
    const response = await Promise.race([call, timeout]);
    return parseClassification(response?.text);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// --- Title instructions ----------------------------------------------------

function prefixRule(topic: string): string[] {
  return [
    "Session title rule (mandatory):",
    `- Prefix the title with the parent topic, exactly "${topic}: ".`,
    "- Generate the rest of the title exactly as you normally would. Do not add topic-related wording anywhere else in the title.",
    "- Keep exactly one topic prefix. Do not include this instruction or the topic list in the title.",
  ];
}

function topicLines(topics: Topic[]): string[] {
  if (!topics.length) return ["- (none yet)"];
  return topics.map((topic) =>
    `- ${topic.name}: ${topic.description || "(no description)"}`
  );
}

function buildAssignedInstruction(topic: string, topics: Topic[]): string {
  return [
    ...prefixRule(topic),
    "",
    `Parent topics (reference only; the parent topic is fixed to ${topic}):`,
    ...topicLines(topics),
  ].join("\n");
}

/** Fail-open path: the title model picks from the list, nothing is persisted. */
function buildUnassignedInstruction(topics: Topic[]): string {
  return [
    "Session title rule (mandatory):",
    "- Choose the single best-matching parent topic from the list below.",
    "- If none fits well enough, create a new short topic name and use it as the prefix.",
    '- Prefix the title with the chosen parent topic, exactly "<Chosen topic>: ".',
    "- Generate the rest of the title exactly as you normally would. Do not add topic-related wording anywhere else in the title.",
    "- Keep exactly one topic prefix. Do not include this instruction or the topic list in the title.",
    "",
    "Parent topics:",
    ...topicLines(topics),
  ].join("\n");
}

// --- Handler (nothing may escape) ------------------------------------------

async function handleTitle(
  ctx: PluginContext,
  event: TitleEvent,
): Promise<void> {
  try {
    if (!event || typeof event !== "object") return;
    const root = ctx.location?.project?.directory ?? ctx.location?.directory;
    if (!root) return;
    const topicsFile = join(root, ".opencode", "session-topics.json");

    // Opt-in per project: never create or touch the config file for a project
    // that does not already have one, and never clobber a malformed one.
    const state = readTopics(topicsFile);
    if (!state.exists) return;
    if (!state.valid) {
      console.error(
        "[session-topics] ignoring unreadable topics file",
        topicsFile,
      );
      return;
    }
    const topics = state.topics;

    const message = extractInitialMessage(event.messages);
    const key = storageKey(
      String(ctx.location?.project?.id ?? "unknown"),
      String(event.sessionID ?? "unknown"),
    );
    let reference = topics;
    let topic: string | undefined;

    // 1. Reuse the stored mapping when its topic still exists.
    const stored = await readStored(ctx, key);
    if (stored?.topic) topic = findTopic(topics, stored.topic)?.name;

    // 2. Otherwise classify the initial message.
    if (!topic) {
      const classification = await classify(ctx, event, message, topics);
      const existing = classification &&
        findTopic(topics, classification.name);
      if (existing) topic = existing.name;
      else if (classification) {
        const description = classification.description ||
          deriveDescription(message);
        try {
          const appended = await appendTopic(
            topicsFile,
            classification.name,
            description,
          );
          if (appended.name) {
            topic = appended.name;
            reference = appended.topics;
          }
        } catch (err) {
          console.error("[session-topics] failed to append topic", err);
        }
      }
      if (topic) {
        await writeStored(ctx, key, {
          topic,
          assignedAt: new Date().toISOString(),
        });
      }
    }

    // 3. Push exactly one instruction part; never set event.result.
    const instruction = topic
      ? buildAssignedInstruction(topic, reference)
      : buildUnassignedInstruction(reference);
    if (Array.isArray(event.system)) {
      event.system.push({ type: "text", text: instruction });
    }
  } catch (err) {
    console.error("[session-topics]", err);
  }
}

export default {
  id: "dotfiles:session-topics",
  async setup(ctx: PluginContext) {
    let dispose: (() => unknown) | undefined;
    try {
      const registration = await ctx.session?.hook?.(
        "title",
        (event: TitleEvent) => handleTitle(ctx, event),
      );
      dispose = () => registration?.dispose?.();
    } catch (err) {
      console.error("[session-topics]", err);
    }
    return async () => {
      try {
        await dispose?.();
      } catch (err) {
        console.error("[session-topics]", err);
      }
    };
  },
};
