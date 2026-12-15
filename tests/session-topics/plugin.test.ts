// Test harness for the session-topics global plugin. Uses a mock plugin
// context and temporary project directories; no real project config is touched.

import { strict as assert } from "node:assert";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pluginModule from "../../chezmoi/src/private_dot_config/opencode/plugins/session-topics.ts";

type Topic = { name: string; description: string };
type Stored = { topic: string; assignedAt: string };
type TopicsDocument = { version: number; topics: Topic[] };
type ModelRef = { providerID: string; id: string; variant?: string };
type TextPart = { type: string; text: string };
type UserMessage = { role: string; content: TextPart[] };
type TitleEvent = {
  sessionID: string;
  model: ModelRef;
  system: TextPart[];
  messages: UserMessage[];
  options: Record<string, unknown>;
};
type Classifier = (
  args: { model: ModelRef | undefined; prompt: string },
) => Promise<{ text: string }>;
type MockContext = {
  location?: {
    project: { id: string; directory: string; canonical: string };
    directory: string;
  };
  session: {
    hook(
      name: string,
      callback: (event: TitleEvent) => unknown,
    ): Promise<{ dispose: () => Promise<void> }>;
  };
  storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
  };
  experimental: {
    generate: {
      text(
        args: { model?: ModelRef; prompt: string },
      ): Promise<{ text: string }>;
    };
  };
};
type PluginDefinition = {
  id: string;
  setup(ctx: MockContext): Promise<() => Promise<void>>;
};

const plugin = pluginModule as unknown as PluginDefinition;

const SEED = [
  {
    name: "Client",
    description:
      "Paid freelance design, web development, and digital work for a client's website.",
  },
  {
    name: "Career",
    description: "Career planning, job search, and professional development.",
  },
  {
    name: "Tooling",
    description: "Local development tooling, editor and agent configuration.",
  },
];

const classifyAs = (text: string): Classifier => () =>
  Promise.resolve({ text });

function createHarness(
  options: {
    topics?: unknown;
    rawTopics?: string;
    classifier?: Classifier;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "session-topics-"));
  const configDir = join(dir, ".opencode");
  const topicsFile = join(configDir, "session-topics.json");
  if (options.rawTopics !== undefined) {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(topicsFile, options.rawTopics);
  } else if (options.topics !== undefined) {
    mkdirSync(configDir, { recursive: true });
    const document = Array.isArray(options.topics)
      ? { version: 1, topics: options.topics }
      : options.topics;
    writeFileSync(topicsFile, JSON.stringify(document, null, 2) + "\n");
  }

  const state: {
    classifier: Classifier;
    prompts: string[];
    models: Array<ModelRef | undefined>;
  } = {
    classifier: options.classifier ??
      (() => Promise.reject(new Error("classifier not configured"))),
    prompts: [],
    models: [],
  };

  const handlers = new Map<string, (event: TitleEvent) => unknown>();
  const store = new Map<string, unknown>();
  const disposed: string[] = [];
  // The plugin's in-process fallback map is keyed by project + session, so a
  // unique session id per harness keeps tests isolated.
  const sessionID = "ses_" + Math.random().toString(36).slice(2, 10);

  const ctx: MockContext = {
    location: {
      project: { id: "test", directory: dir, canonical: dir },
      directory: dir,
    },
    session: {
      hook(name: string, callback: (event: TitleEvent) => unknown) {
        handlers.set(name, callback);
        return Promise.resolve({
          dispose: () => {
            disposed.push(name);
            handlers.delete(name);
            return Promise.resolve();
          },
        });
      },
    },
    storage: {
      get: (key: string) => Promise.resolve(store.get(key)),
      set: (key: string, value: unknown) => {
        store.set(key, value);
        return Promise.resolve();
      },
      remove: (key: string) => {
        store.delete(key);
        return Promise.resolve();
      },
    },
    experimental: {
      generate: {
        text(args: { model?: ModelRef; prompt: string }) {
          state.prompts.push(args.prompt);
          state.models.push(args.model);
          return state.classifier({ model: args.model, prompt: args.prompt });
        },
      },
    },
  };

  function titleEvent(
    text: string,
    eventSessionID = sessionID,
  ): TitleEvent {
    return {
      sessionID: eventSessionID,
      model: { providerID: "test-provider", id: "test-model" },
      system: [{ type: "text", text: "existing system part" }],
      messages: [{ role: "user", content: [{ type: "text", text }] }],
      options: {},
    };
  }

  function readTopicsFile(): TopicsDocument {
    return JSON.parse(readFileSync(topicsFile, "utf8")) as TopicsDocument;
  }

  function rawTopicsFile(): string {
    return readFileSync(topicsFile, "utf8");
  }

  function stored(): Stored | undefined {
    return store.get(`session-topic:v1:test:${sessionID}`) as
      | Stored
      | undefined;
  }

  return {
    dir,
    configDir,
    topicsFile,
    sessionID,
    storeKey: () => `session-topic:v1:test:${sessionID}`,
    ctx,
    state,
    store,
    disposed,
    handlers,
    titleEvent,
    readTopicsFile,
    rawTopicsFile,
    stored,
    setClassifier(classifier: Classifier) {
      state.classifier = classifier;
    },
    async start() {
      return await plugin.setup(ctx);
    },
    async run(event: TitleEvent) {
      const handler = handlers.get("title");
      if (!handler) throw new Error("title hook was not registered");
      await handler(event);
      return event;
    },
    lastInstruction(event: TitleEvent): string {
      assert.ok(event.system.length > 1, "expected an added instruction part");
      const last = event.system[event.system.length - 1];
      assert.equal(last.type, "text");
      return last.text;
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function withHarness<T>(
  options: Parameters<typeof createHarness>[0],
  fn: (harness: ReturnType<typeof createHarness>) => Promise<T>,
): Promise<T> {
  const harness = createHarness(options);
  try {
    return await fn(harness);
  } finally {
    harness.cleanup();
  }
}

Deno.test("exports the dotfiles plugin id, registers one title hook, and cleans it up", async () => {
  assert.equal(plugin.id, "dotfiles:session-topics");
  await withHarness({ topics: SEED }, async (harness) => {
    const cleanup = await harness.start();
    assert.deepEqual([...harness.handlers.keys()], ["title"]);
    assert.equal(typeof cleanup, "function");
    await cleanup();
    assert.deepEqual(harness.disposed, ["title"]);
    assert.equal(harness.handlers.size, 0);
  });
});

Deno.test("matches an existing topic and prefixes with the canonical spelling", async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs('{"topic":"Client"}'),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent(
      "three.js wireframe character for the client website",
    );
    await harness.run(event);
    const instruction = harness.lastInstruction(event);

    assert.deepEqual(event.system[0], {
      type: "text",
      text: "existing system part",
    });
    assert.ok(instruction.includes("Session title rule (mandatory):"));
    assert.ok(instruction.includes('"Client: "'));
    assert.ok(
      instruction.includes(
        "Parent topics (reference only; the parent topic is fixed to Client):",
      ),
    );
    assert.ok(instruction.includes("- Client: Paid freelance design"));
    assert.ok(instruction.includes("- Career: Career planning"));
    assert.ok(instruction.includes("- Tooling: Local development tooling"));

    const stored = harness.stored();
    assert.ok(stored);
    assert.match(stored.topic, /^Client$/);
    assert.equal(typeof stored.assignedAt, "string");
    assert.equal(Number.isNaN(Date.parse(stored.assignedAt)), false);

    // Classifier saw the existing topics, the message, and the title model.
    assert.equal(harness.state.prompts.length, 1);
    assert.ok(harness.state.prompts[0].includes("- Client:"));
    assert.ok(
      harness.state.prompts[0].includes("three.js wireframe character"),
    );
    assert.deepEqual(harness.state.models, [
      { providerID: "test-provider", id: "test-model" },
    ]);
    // Config untouched by an existing-topic match.
    assert.equal(harness.readTopicsFile().topics.length, 3);
  });
});

Deno.test("creates a new topic, persists it, and prefixes with it", async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs(
      '{"topic":null,"newTopic":{"name":"Garden","description":"Garden planning and planting work."}}',
    ),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent("plan a vegetable garden bed layout");
    await harness.run(event);
    const instruction = harness.lastInstruction(event);

    assert.ok(instruction.includes('"Garden: "'));
    assert.ok(
      instruction.includes("- Garden: Garden planning and planting work."),
    );

    const file = harness.readTopicsFile();
    assert.equal(file.version, 1);
    assert.ok(file.topics.map((topic) => topic.name).includes("Garden"));
    assert.equal(file.topics.length, 4);
    assert.equal(harness.stored()?.topic, "Garden");
    assert.deepEqual(readdirSync(harness.dir), [".opencode"]);
    assert.deepEqual(readdirSync(harness.configDir), ["session-topics.json"]);
  });
});

Deno.test("reuses the stored mapping without reclassifying", async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs('{"topic":"Client"}'),
  }, async (harness) => {
    await harness.start();

    const first = harness.titleEvent("wireframe character rig for the site");
    await harness.run(first);
    const firstInstruction = harness.lastInstruction(first);
    assert.equal(harness.state.prompts.length, 1);

    harness.setClassifier(() =>
      Promise.reject(new Error("classifier must not be called again"))
    );

    const second = harness.titleEvent("wireframe character rig for the site");
    await harness.run(second);
    const secondInstruction = harness.lastInstruction(second);

    assert.equal(harness.state.prompts.length, 1);
    assert.equal(secondInstruction, firstInstruction);
    assert.ok(secondInstruction.includes('"Client: "'));
    assert.equal(harness.stored()?.topic, "Client");
  });
});

Deno.test("falls back to the unassigned instruction on malformed classifier output", async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs("Sorry, I cannot classify this session."),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent("something vague");
    await harness.run(event);
    const instruction = harness.lastInstruction(event);

    assert.ok(instruction.includes("Session title rule (mandatory):"));
    assert.ok(instruction.includes('"<Chosen topic>: "'));
    assert.ok(
      instruction.includes(
        "Choose the single best-matching parent topic from the list below.",
      ),
    );
    assert.ok(
      instruction.includes(
        "If none fits well enough, create a new short topic name and use it as the prefix.",
      ),
    );
    assert.ok(instruction.includes("- Client: Paid freelance design"));
    // Fail-open: nothing is persisted.
    assert.equal(harness.store.size, 0);
    assert.equal(harness.readTopicsFile().topics.length, 3);
  });
});

Deno.test("classifies only the framed message body", async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs('{"topic":"Client"}'),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent(
      "Here is the first message from the user:\n<message>three.js wireframe for the client site</message>\nUse it to title the session.",
    );
    await harness.run(event);

    assert.equal(harness.state.prompts.length, 1);
    const prompt = harness.state.prompts[0];
    assert.ok(prompt.includes("three.js wireframe for the client site"));
    assert.ok(!prompt.includes("Here is the first message"));
    assert.ok(!prompt.includes("Use it to title the session"));
  });
});

Deno.test("classifies the original request from a conversation-framed title prompt", async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs('{"topic":"Client"}'),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent(
      "Here is the conversation so far:\n\n<conversation>\nOriginal request:\nthree.js wireframe for the client site\n\nUser: make it spin\nAssistant: done\n</conversation>\n\nReply with only the title.",
    );
    await harness.run(event);

    assert.equal(harness.state.prompts.length, 1);
    const prompt = harness.state.prompts[0];
    assert.ok(prompt.includes("three.js wireframe for the client site"));
    assert.ok(!prompt.includes("Here is the conversation so far"));
    assert.ok(!prompt.includes("Original request:"));
    assert.ok(!prompt.includes("make it spin"));
  });
});

Deno.test("reuses an existing spelling for a case-only new-topic duplicate", async () => {
  await withHarness({
    topics: [{ name: "Client", description: "Client website work." }],
    classifier: classifyAs(
      '{"topic":null,"newTopic":{"name":"client","description":"Duplicated by case."}}',
    ),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent("pricing page for the website");
    await harness.run(event);
    const instruction = harness.lastInstruction(event);

    assert.ok(instruction.includes('"Client: "'));
    const file = harness.readTopicsFile();
    assert.equal(file.topics.length, 1);
    assert.equal(file.topics[0].name, "Client");
    assert.equal(file.topics[0].description, "Client website work.");
    assert.equal(harness.stored() !== undefined, true);
    assert.equal(harness.stored()?.topic, "Client");
  });
});

Deno.test('treats a "none" answer as no match, not a new topic', async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs('{"topic":"none"}'),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent("something unrelated to every topic");
    await harness.run(event);
    const instruction = harness.lastInstruction(event);

    assert.ok(
      instruction.includes(
        "Choose the single best-matching parent topic from the list below.",
      ),
    );
    assert.equal(harness.readTopicsFile().topics.length, 3);
    assert.equal(harness.store.size, 0);
  });
});

Deno.test("never throws when the classifier rejects", async () => {
  await withHarness({
    topics: SEED,
    classifier: () => Promise.reject(new Error("provider exploded")),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent("anything");
    await harness.run(event);
    assert.ok(
      harness.lastInstruction(event).includes(
        "Choose the single best-matching parent topic from the list below.",
      ),
    );
  });
});

Deno.test("does nothing without a resolvable project location", async () => {
  await withHarness({
    topics: SEED,
    classifier: classifyAs(
      '{"topic":null,"newTopic":{"name":"Garden","description":"Garden planning."}}',
    ),
  }, async (harness) => {
    delete harness.ctx.location;
    await harness.start();

    const event = harness.titleEvent("plan a vegetable garden");
    await harness.run(event);

    assert.equal(event.system.length, 1);
    assert.equal(harness.state.prompts.length, 0);
    assert.equal(harness.store.size, 0);
    assert.equal(harness.readTopicsFile().topics.length, 3);
  });
});

Deno.test("missing .opencode/session-topics.json is left alone: no system part, no file, no classifier call", async () => {
  await withHarness({
    classifier: classifyAs(
      '{"topic":null,"newTopic":{"name":"Homelab","description":"Home server and networking work."}}',
    ),
  }, async (harness) => {
    assert.equal(existsSync(harness.topicsFile), false);
    assert.equal(existsSync(harness.configDir), false);
    await harness.start();

    const event = harness.titleEvent("set up a new proxmox node");
    await harness.run(event);

    assert.equal(event.system.length, 1);
    assert.deepEqual(event.system[0], {
      type: "text",
      text: "existing system part",
    });
    assert.equal(existsSync(harness.topicsFile), false);
    assert.equal(existsSync(harness.configDir), false);
    assert.equal(harness.state.prompts.length, 0);
    assert.equal(harness.store.size, 0);
  });
});

Deno.test("malformed .opencode/session-topics.json is not clobbered: no system part, file untouched, no classifier call", async () => {
  const broken = "{ this is not valid json\n";
  await withHarness({
    rawTopics: broken,
    classifier: classifyAs(
      '{"topic":null,"newTopic":{"name":"Garden","description":"Garden planning."}}',
    ),
  }, async (harness) => {
    await harness.start();

    const originalError = console.error;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    try {
      const event = harness.titleEvent("plan a vegetable garden");
      await harness.run(event);

      assert.equal(event.system.length, 1);
      assert.deepEqual(event.system[0], {
        type: "text",
        text: "existing system part",
      });
      assert.equal(harness.rawTopicsFile(), broken);
      assert.equal(harness.state.prompts.length, 0);
      assert.equal(harness.store.size, 0);
      assert.equal(logged.length, 1);
    } finally {
      console.error = originalError;
    }
  });
});

Deno.test("valid empty topics list is classified and a new topic is written", async () => {
  await withHarness({
    topics: [],
    classifier: classifyAs(
      '{"topic":null,"newTopic":{"name":"Garden","description":"Garden planning and planting work."}}',
    ),
  }, async (harness) => {
    await harness.start();

    const event = harness.titleEvent("plan a vegetable garden bed layout");
    await harness.run(event);
    const instruction = harness.lastInstruction(event);

    assert.ok(instruction.includes('"Garden: "'));
    assert.equal(harness.state.prompts.length, 1);
    const file = harness.readTopicsFile();
    assert.equal(file.version, 1);
    assert.deepEqual(file.topics, [
      { name: "Garden", description: "Garden planning and planting work." },
    ]);
    assert.equal(harness.stored()?.topic, "Garden");
  });
});
