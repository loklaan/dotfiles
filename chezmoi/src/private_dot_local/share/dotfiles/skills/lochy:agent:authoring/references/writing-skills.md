# Writing Skills

## What are Agent Skills?

Agent Skills are modular capabilities that extend a code agent's functionality. They package expertise into discoverable, reusable components through organized folders containing:
- A `SKILL.md` file with instructions
- Optional supporting files in a `references/` subdirectory

**Key distinction**: By default, skills are both **model-invoked** (the agent autonomously loads them when relevant) and **user-invoked** (via `/skill-name`). Use `disable-model-invocation: true` or `user-invocable: false` to restrict to one mode.

## Design Principles

### Knowledge Delta

A good skill contains only what the agent does not already know. Before writing any content, classify each piece of information:

- **Expert**—the agent genuinely does not know this (project-specific APIs, internal conventions, proprietary workflows). Must keep.
- **Activation**—the agent knows this but may not think to apply it unprompted (e.g., "always run linting after generation"). Keep if brief.
- **Redundant**—the agent definitely knows this (how to write a for-loop, what JSON is). Delete—it wastes tokens.

Target composition: >70% Expert, <20% Activation, <10% Redundant. If most of your skill reads like a tutorial, you are paying tokens to tell the agent things it already knows.

**Exception—activation-dominant skills.** When a skill is >80% Activation, that is not a smell to fix—it means the skill belongs in the **MVS (Minimal Viable Skill)** lane: 1-2 sentences where every word pulls weight. The agent already has the competence; the skill's job is to direct it. The craft shifts from structuring knowledge to choosing the right phrasing. See `lochy:env:devil` (4 lines of body, zero structure, pure activation) and `lochy:sweep` (one sentence) for living examples.

### Skill Types

Choose the right structure based on what the skill delivers:

| Type | Purpose | Structure | Typical Size |
|------|---------|-----------|-------------|
| **Technique** | Concrete method with repeatable steps | Sequential or conditional workflow with code examples | ~200-300 lines |
| **Pattern** | Mental model for thinking about a class of problems | Principles, decision criteria, and illustrative examples | ~50-150 lines |
| **Reference** | API docs, syntax guides, tool documentation | Structured tables, signatures, and lookup-friendly formatting | ~30 lines (hub) + references |

Most skills are Techniques. Patterns are useful for judgment-heavy tasks (code review criteria, architectural tradeoffs). References suit tool integrations or specification-heavy domains. Size is a rough guide—if a skill significantly exceeds its type's typical size, consider whether content should move to `references/` or whether the skill is trying to do too much.

MVS is orthogonal to skill type—it is a prose density lane, not a fourth type. You can have an MVS Pattern (a 2-sentence mental model) or an MVS Technique (a single directive activating a known workflow). The Typical Size column above represents structured-lane sizes; MVS skills are typically 1-10 lines of body.

### Context Window Efficiency

The context window is a shared resource across the system prompt, conversation history, skill metadata, and the user's request. Every paragraph must justify its token cost.

- SKILL.md should be under **500 lines / ~5,000 tokens**. If it exceeds this, move heavy content to `references/`.
- **One excellent code example beats many mediocre ones.** Choose the most representative scenario and show it well rather than covering every edge case.
- Use cross-references (`see references/api.md`) instead of repeating content that lives elsewhere.
- Do not duplicate what the agent already knows. A skill about error handling should not explain what try/catch does.
- **MVS floor:** When the agent already has the competence, the most efficient skill is the shortest one that activates the right mode. Adding structure to an MVS skill wastes tokens on scaffolding with zero knowledge delta.

### Specificity Matching

Not all instructions need the same level of prescription:

- **High freedom** (prose instructions)—multiple approaches are valid, decisions depend on context. Example: "Write a clear error message explaining what went wrong."
- **Medium freedom** (pseudocode, parameterised templates)—a preferred pattern exists but some variation is acceptable. Example: a report template with flexible sections.
- **Low freedom** (exact scripts, strict templates)—operations are fragile, consistency is critical, or a specific sequence must be followed. Example: a CMS content model migration pipeline with schema validation steps.

## Creating Skills

### Storage Locations

Skills are authored in shared `.agents` directories first. Vendor-specific skill directories may symlink or copy from there when a tool cannot autoload `.agents` directly. This dotfiles registry materialises real files rather than linking into the source store, so an agent never resolves a skill outside its allowed roots.

| Location           | Path                                              | Scope                        |
|--------------------|---------------------------------------------------|------------------------------|
| **Enterprise**     | Managed settings (deployed by IT/DevOps)          | All users in an organization |
| **Personal shared**| `~/.agents/skills/skill-name/`                    | All your projects            |
| **Project shared** | `.agents/skills/skill-name/`                      | Current project only         |
| **Vendor adapter** | `~/.config/opencode/skills/`                 | Tool-specific autoload paths |
| **Plugin**         | Bundled with agent plugins                        | Where plugin is enabled      |

If a coding assistant cannot discover `.agents/`, point to it from `AGENTS.md` or that tool's equivalent instruction file.

### Naming Convention

Skill names use a colon-separated namespace hierarchy:

```
owner:domain:skill-name
```

- **Owner**—who the skill belongs to (e.g., `lochy`, a team name)
- **Domain**—the broad category (e.g., `coding`, `env`, `pm`)
- **Skill name**—the specific capability

The directory name MUST match the `name:` field in frontmatter exactly.

**Examples from this repo:**

| Name                                       | Domain             | Purpose                    |
|--------------------------------------------|--------------------|----------------------------|
| `lochy:env:coding`                         | env                | Coding conventions and practices |
| `lochy:env:architecture`                   | env                | System design environment  |
| `lochy:env:autonomous`                     | env                | Autonomous work frame      |
| `lochy:env:devil`                          | env                | Devil's advocate frame     |
| `lochy:coding:effect-ts`                   | coding             | Effect TypeScript patterns |
| `lochy:coding:errors`                      | coding             | Error message review       |
| `lochy:coding:frontend-design`             | coding             | Frontend design quality    |
| `lochy:coding:shell`                       | coding             | Bash script patterns       |
| `lochy:agent:authoring`                    | agent              | Authoring agent extensions |
| `lochy:agent:costs`                        | agent              | OpenCode cost reporting    |
| `lochy:agent:extract`                      | agent              | Session transcript extraction |
| `lochy:pm`                                 | pm                 | Milestones, tickets, and facilitated scoping |
| `lochy:agent:workflows`                    | agent              | Durable agent workflows    |
| `lochy:challenge`                          | (top-level)        | Adversarial self-review    |
| `lochy:writing`                            | (top-level)        | Tone of voice for writing  |
| `lochy:compress`                           | (top-level)        | Information compression    |
| `lochy:handoff`                            | (top-level)        | Session context handoff    |
| `lochy:patch`                              | (top-level)        | Fast root-cause patch advice |
| `lochy:paydown`                            | (top-level)        | Tech debt paydown gate     |
| `lochy:productionise-vibe-tools`           | (top-level)        | Brownfield tool formalisation |
| `lochy:prompts`                            | (top-level)        | Prompt artifact delivery   |
| `lochy:sweep`                              | (top-level)        | End-of-task observations   |
| `lochy:tmux-panes`                         | (top-level)        | Visible tmux process panes |

**Rules:**
- The Agent Skills standard allows lowercase letters, numbers, and hyphens only—no colons, no consecutive hyphens, must not start or end with a hyphen
- Some agents additionally accept colons, which enables the namespace hierarchy shown above
- The `name` field has a max of 64 characters and must match the directory name
- Top-level skills (no domain) are fine when the skill doesn't fit a broader category
- The `agent:` domain is for agent extensibility, session tooling, and agent operations

### Directory Structure

Every skill has one required file (`SKILL.md`) and an optional `references/` subdirectory for supporting documents.

**Simple skill** (single file):
```
lochy:env:devil/
└── SKILL.md
```

**Skill with references:**
```
lochy:writing/
├── SKILL.md
└── references/
    ├── tone-of-voice.md
    ├── technical-writing-voice.md
    ├── slack-comms.md
    └── doc-coauthoring.md
```

**Convention:** All supporting files go in subdirectories—never loose alongside SKILL.md. The Agent Skills standard defines `references/`, `scripts/`, and `assets/` as optional directories. Your code agent may allow other directory names. This guide uses `references/` for documentation files.

**Do not include** extraneous files like README.md, CHANGELOG.md, INSTALLATION_GUIDE.md, or QUICK_REFERENCE.md. Skills are for an agent to do a job—not for user-facing documentation, setup procedures, or process history. These should exist within the skill's parent project directory!

### SKILL.md Format

SKILL.md uses YAML frontmatter followed by markdown content:

```yaml
---
name: lochy:coding:errors
description: >-
  Build clear, actionable error messages with structured context.
  Covers error hierarchies, user-facing copy, and log correlation.
  Use when writing throw/raise statements, designing error types,
  or when error messages are unclear or missing context.
---

# Error Messages

## Instructions
Guidance for the agent goes here.
```

#### Frontmatter Fields

| Field | Required | Description |
|-------|----------|-------------|
| `name` | Yes* | Unique identifier matching directory name (max 64 chars, lowercase + hyphens/colons) |
| `description` | Yes* | What it does and when to use it (max 1024 chars) |
| `disable-model-invocation` | No | `true` to prevent the agent from auto-loading. Default: `false` |
| `user-invocable` | No | `false` to hide from `/` menu. Default: `true` |
| `allowed-tools` | No | Tools the agent can use without permission when skill is active |
| `model` | No | Model to use when this skill is active |
| `context` | No | `fork` to run in a forked subagent context |
| `agent` | No | Subagent type to use when `context: fork` is set |
| `hooks` | No | Lifecycle hooks scoped to this skill |
| `argument-hint` | No | Hint during autocomplete (e.g., `[issue-number]`) |
| `compatibility` | No | Environment requirements (max 500 chars) |
| `license` | No | License name or reference to bundled file |
| `metadata` | No | Arbitrary key-value mapping |

\* The Agent Skills standard requires both. Some agents relax this—`name` defaults to directory name, `description` falls back to the first paragraph. Always set both explicitly.

Full field specs: [Agent Skills standard](https://agentskills.io/specification)

#### Writing the Description

The description is the **most critical field** in a skill. It is the ONLY thing the agent sees before deciding whether to load the skill body. A weak description means the skill never gets used, no matter how good the content is.

**Three questions every description must answer:**

1. **WHAT** does this skill do? (capabilities and features)
2. **WHEN** should it be used? (triggering scenarios)
3. **KEYWORDS** for discovery (error messages, domain terms, tool names)

**Structure:** Two paragraphs, 200-350 characters total (hard max 1024 chars per spec—use the extra space when a skill needs more activation keywords).

- **Paragraph 1:** What you can do—capabilities and key features in active voice.
- **Paragraph 2:** "Use when:" followed by triggering scenarios and discoverable keywords.

**CRITICAL anti-pattern—workflow summaries in descriptions.** When a description summarizes the skill's step-by-step workflow, the agent may follow the description INSTEAD of reading the full skill body. This produces shallow, incomplete results. Descriptions must contain triggering conditions only, never procedure summaries.

**Bad descriptions and why:**

```yaml
# Too vague—the agent cannot match this to any specific request
description: Helps with documents

# Workflow summary—the agent will follow these steps without loading the skill
description: >-
  First reads the schema file, then generates TypeScript types,
  then creates mapper functions, then runs validation tests.

# Passive voice, no triggers—describes what the skill is, not when to use it
description: >-
  This skill provides guidelines for writing error messages
  in application code.
```

**Good descriptions:**

```yaml
# Clear capability + specific triggers
description: >-
  Build clear, actionable error messages with structured context.
  Covers error hierarchies, user-facing copy, and log correlation.
  Use when writing throw/raise statements, designing error types,
  or when error messages are unclear or missing context.

# Active voice, keyword-rich, scenario-driven
description: >-
  Generate TypeScript mapper functions for CMS content models.
  Handles nested references, rich text, and asset transforms.
  Use when creating BFF mappers, content type mapping, or
  migrating between CMS schema versions.
```

#### Content Patterns

Skills follow one of two patterns depending on complexity:

**Self-contained**—All guidance lives in SKILL.md directly. Best for focused skills where the content fits in a single file.

**Hub-and-spoke**—SKILL.md acts as a lightweight entry point that delegates to focused reference docs. Best when the skill covers multiple sub-topics or formats.

```markdown
# Writing as Lochy

Write in Lochy's voice across different formats. The [tone of voice](references/tone-of-voice.md)
is the constant; the format determines structure and length.

## Formats

### Slack & Informal Comms
See [slack-comms.md](references/slack-comms.md) for format-specific guidance.
```

#### Instruction Patterns

**Sequential workflows**—break multi-step processes into numbered steps:

```markdown
Adding a content block involves these steps:

1. Define the schema (edit src/schemas/block.proto)
2. Generate types (run npx codegen)
3. Create the mapper (edit src/mappers/block.ts)
4. Run tests (run npm test)
```

**Conditional workflows**—guide through decision points:

```markdown
1. Determine the task type:
   **Creating new content?** → Follow "Creation workflow" below
   **Editing existing content?** → Follow "Editing workflow" below
```

**Thinking frameworks**—transfer expert judgment, not just steps. These are the highest-value content in a skill because they encode *how* to think, not just *what* to do:

```markdown
Before extracting content into a reference file, ask yourself:
- Will the SKILL.md body exceed 500 lines without it?
- Is this content needed every invocation, or only for specific sub-tasks?
- Does the content change at a different cadence than the core instructions?

If needed every invocation → keep inline in SKILL.md
If only for specific sub-tasks → extract to references/ with a loading trigger
If different update cadence → extract so the core stays stable
```

**Decision trees**—when a procedure branches based on conditions, make the branching explicit rather than burying it in prose:

```markdown
Is the field optional in the schema?
├── Yes → Use `| undefined` in the type, guard before access
└── No → Is it a reference to another content type?
    ├── Yes → Resolve the reference before mapping
    └── No → Map directly
```

**Gotchas**—environment-specific facts that defy reasonable assumptions. These are the highest-value content in many skills because they correct mistakes the agent will make without being told otherwise. Keep gotchas in the SKILL.md body (not references) so the agent reads them before encountering the situation:

```markdown
## Gotchas

- The `users` table uses soft deletes. Queries must include
  `WHERE deleted_at IS NULL` or results will include deactivated accounts.
- The user ID is `user_id` in the database, `uid` in the auth service,
  and `accountId` in the billing API. All three refer to the same value.
```

When an agent makes a mistake you have to correct, add the correction as a gotcha. This is one of the most direct ways to improve a skill iteratively.

**Anti-patterns / NEVER lists**—document what NOT to do and WHY. Unlike gotchas (which correct assumptions), anti-patterns prohibit specific actions with concrete consequences:

```markdown
NEVER mutate the schema object after registration — the validator
caches compiled schemas, so mutations silently produce stale
validation results. Clone before modifying.
```

Every anti-pattern follows: **NEVER** [specific action] **because** [concrete consequence]. Vague warnings ("be careful with edge cases") add no value. The content should be domain-specific knowledge the agent lacks—not textbook best practices it already knows.

**Output templates**—provide format examples when consistent output matters. Use strict templates (`ALWAYS use this structure`) for fragile formats, flexible templates (`sensible default, use your judgment`) when adaptation is useful.

**Input/output examples**—when output quality depends on style or nuance, show pairs:

```markdown
**Example:**
Input: Added user authentication with JWT tokens
Output: feat(auth): implement JWT-based authentication
```

Examples communicate desired style more effectively than descriptions alone.

**Defaults over menus**—when multiple tools or approaches could work, pick a default and mention alternatives briefly. Presenting equal options causes decision paralysis:

```markdown
<!-- Wrong: menu of equals -->
You can use pypdf, pdfplumber, PyMuPDF, or pdf2image...

<!-- Right: clear default with escape hatch -->
Use pdfplumber for text extraction. For scanned PDFs requiring OCR,
use pdf2image with pytesseract instead.
```

**Procedures over declarations**—teach the agent *how to approach* a class of problems, not *what to produce* for a specific instance. A skill that encodes a specific answer only helps for that exact task; a skill that encodes the method generalises:

```markdown
<!-- Specific answer — only useful for this exact task -->
Join `orders` to `customers` on `customer_id`, filter `region = 'EMEA'`.

<!-- Reusable method — works for any analytical query -->
1. Read the schema from `references/schema.yaml` to find relevant tables
2. Join tables using the `_id` foreign key convention
3. Apply filters from the user's request as WHERE clauses
```

**Validation loops**—instruct the agent to validate its own work before moving on. The pattern is: do the work, run a validator, fix issues, repeat until clean. This is distinct from a one-shot quality checklist—the loop is the key:

```markdown
1. Make your edits
2. Run validation: `python scripts/validate.py output/`
3. If validation fails, review the error, fix, and re-validate
4. Only proceed when validation passes
```

**Plan-validate-execute**—for batch or destructive operations, have the agent create an intermediate plan in a structured format, validate it against a source of truth, and only then execute. The validation step between plan and execution is what prevents errors from propagating:

```markdown
1. Extract form fields: `scripts/analyze.py input.pdf` → `fields.json`
2. Create `values.json` mapping each field to its intended value
3. Validate: `scripts/validate.py fields.json values.json`
4. If validation fails, revise `values.json` and re-validate
5. Fill the form: `scripts/fill.py input.pdf values.json output.pdf`
```

### Reference Files

Reference files live in `references/` and follow these conventions:

- **Markdown only**—all reference files are `.md`
- **No frontmatter**—only SKILL.md has YAML frontmatter
- **Flat by default**—a single tier of files in `references/` is right for most skills. Nest only to isolate a sub-scope (see Second-Tier Spokes)
- **No colons in any path segment**—macOS Finder renders `:` as `/`, and Claude Desktop rejects a zip containing either. This is the one hard path constraint; depth is not
- **Linked from SKILL.md**—always reference via relative path: `[label](references/file.md)`
- **Descriptive names**—the filename should describe the content (e.g., `tone-of-voice.md`, `methodology.md`)
- **Supporting files only for tools or heavy reference**—if the content is short enough to live in SKILL.md without exceeding the 500-line target, keep it inline

#### Second-Tier Spokes

A reference file can itself be a hub when one sub-topic is large enough that loading all of it for every use wastes context. Give that sub-topic **its own subdirectory**, named for the scope, and keep the hub one level up as the single door in:

```
lochy:writing/
├── SKILL.md                                  hub: voice + formats + opt-in triggers
└── references/
    ├── tone-of-voice.md                      first-tier spoke
    ├── slack-comms.md                        first-tier spoke
    ├── simplified-technical-english.md       first-tier spoke, second-tier hub
    └── ste/                                  isolated sub-scope
        ├── rules.md                          second-tier spoke
        ├── examples.md                       second-tier spoke
        └── standard.md                       second-tier spoke
```

Conventions for the second tier:

- **The hub sits outside its directory**—an agent listing `references/` sees exactly one entry point for the sub-scope. Putting the hub inside `ste/` alongside its spokes makes "which file do I read first" ambiguous
- **The directory supplies the namespace**—name spokes `rules.md`, not `ste-rules.md`. `ste/ste-rules.md` stutters
- **Only SKILL.md links the tier-2 hub**—it never links the spokes directly, or the tier collapses
- **The tier-2 hub routes**—it holds the scope boundary, the decision the agent must make, and the procedure, then ends with a load table mapping job → spoke
- **Spokes link sideways sparingly**—a spoke may link a sibling for a definition it must not duplicate, and links back to the hub as `../hub-name.md`. The hub owns the routing
- **Split by load cadence, not by topic size**—what is needed on every invocation belongs in the hub; what is needed for one branch (worked examples, provenance, licence detail) becomes a spoke
- **No duplication across spokes**—one fact lives in exactly one file

Depth costs nothing mechanically: the Claude Desktop packing script stages with `cp -R`, hashes with `find -type f`, and zips with `zip -r`, so it is depth-agnostic, and progressive disclosure resolves through relative links at any depth. `lochy:coding:effect-ts` vendors a five-level docs tree and packs cleanly. Depth costs *comprehension*, so stop at two tiers—a third means the sub-topic wants to be its own skill.

### Restricting Tool Access

By default, skills have access to all tools. Only add `allowed-tools` when you need to **restrict** access—don't set it just to be explicit.

```yaml
---
name: lochy:agent:authoring
description: Guidelines for creating custom rules, custom skills, and custom subagents for code agents.
allowed-tools: Read
---
```

Use restrictions when:
- The skill should be read-only (e.g., reference-only guides)
- The skill should never modify files (e.g., code review, analysis)
- Security-sensitive workflows require a limited surface area

## Common Mistakes

### 1. Description too vague

**Before:** `description: Helps with shell scripts`

**After:** `description: >-
  Write portable POSIX shell scripts with strict error handling.
  Covers set -euo pipefail, trap cleanup, argument parsing,
  and process substitution. Use when writing bash/sh scripts,
  debugging shell errors, or when shellcheck reports warnings.`

The vague version matches almost nothing specifically. The improved version matches "shell script", "shellcheck", "bash", "set -e", and several error scenarios.

### 2. Duplicating the agent's knowledge

**Before:** A 200-line section explaining what TypeScript generics are, how Promise works, and the basics of async/await—followed by 30 lines of project-specific type patterns.

**After:** Just the 30 lines of project-specific type patterns. The agent already knows TypeScript.

### 3. Missing error keywords in description

If users will encounter specific error messages that this skill addresses, include those terms. A skill for fixing build failures should mention "build failed", "compilation error", "type error"—not just "helps with builds".

### 4. Overly rigid instructions

**Before:** `ALWAYS use exactly this 47-step process for every component`

**After:** Core steps that must be followed, with explicit flexibility where judgment applies. Over-constraining causes the agent to follow steps mechanically when the situation calls for adaptation.

### 5. No production validation

A skill that was never tested against real tasks will have blind spots. Write the skill, use it on actual work, then revise based on where it fell short.

## Testing Skills

Two tests validate that a skill works in practice:

**Discovery test:** Ask the agent a question that should trigger the skill, without mentioning the skill by name. Does the agent propose loading it? If not, the description needs better trigger terms.

```
# For a shell scripting skill, try:
"Help me write a bash script that processes CSV files"
# The agent should discover and propose the skill autonomously
```

**Functionality test:** Use the skill on a real task—not a toy example. After completion, ask: did you need to provide additional information that the skill should have contained? Did the agent do anything the skill should have prevented? Revise accordingly.

**Trace analysis:** Read execution traces, not just final outputs. If the agent wastes turns on unproductive steps, common causes are: instructions too vague (agent tries several approaches before finding one that works), instructions that don't apply to the current task (agent follows them anyway), or too many options without a clear default.

## Quality Checklist

Before considering a skill complete, verify every item:

- [ ] Name is lowercase with colons/hyphens, max 64 chars, matches directory name
- [ ] Description is 250-350 chars with "Use when:" triggers (no workflow summaries)
- [ ] SKILL.md is under 500 lines / ~5,000 tokens
- [ ] >70% of content is expert knowledge the agent does not already have (Structured)
- [ ] Includes thinking frameworks ("Before X, ask yourself..."), not just procedures (Structured: Techniques and Patterns)
- [ ] Anti-patterns are specific with concrete consequences (NEVER X because Y) (Structured: Techniques and Patterns)
- [ ] All code examples are tested and working (Structured)
- [ ] One strong example per concept (not many weak ones) (Structured)
- [ ] No narrative storytelling or filler prose
- [ ] Supporting files only in `references/` for heavy content or tool documentation
- [ ] Hub-and-spoke pattern used if SKILL.md would otherwise exceed 500 lines
- [ ] No extraneous files (README, CHANGELOG, etc.)
- [ ] MVS skills: body is ≤10 lines that activate the agent's existing competence
- [ ] MVS skills: description + body together produce correct behavior without additional structure

## Namespace Registry

When a domain grows to contain multiple related skills, use a single skill with format sections rather than proliferating separate skills. Document namespace ownership with HTML comments in this file.

<!-- lochy:writing namespace
     Writing skills that apply Lochy's tone of voice belong under the
     `lochy:writing` skill, NOT as separate skills. The tone of voice
     reference (references/tone-of-voice.md) is the shared constant;
     new formats (articles, blog posts, presentations, etc.) should be
     added as new sections in lochy:writing/SKILL.md with their own
     format-specific reference file under references/. Do not create
     separate lochy:writing-articles or lochy:ghostwriting skills.

     Current formats:
       - Slack & informal comms (references/slack-comms.md)
       - Pull request descriptions (references/pull-requests.md)
       - Documentation & long-form (references/doc-coauthoring.md) -->

<!-- lochy:env namespace
     Cognitive environment skills set *how* the agent should think for a
     session. They compose when already loaded, but references between them are
     not activation triggers. New env skills should follow the
     lochy:env:topic-name pattern. The coding env is loaded by default via the
     lochy:coding-loader rule. -->

<!-- lochy:coding namespace
     Coding skills are separate per topic (effect-ts, errors, shell,
     frontend-design) because each is a distinct, self-contained
     concern. Comment conventions currently live in lochy:env:coding rather
     than a separate code-commenting skill. New coding skills should follow the
     lochy:coding:topic-name pattern. -->

<!-- lochy:pm namespace
     Project management skills live under the single `lochy:pm`
     hub skill. New PM capabilities (e.g., estimation, retros)
     should be added as sections in lochy:pm/SKILL.md with their
     own reference file under references/. Do not create separate
     lochy:pm:topic-name skills. -->

<!-- lochy:agent namespace
     Skills about agent extensibility, sessions, and operations live under
     lochy:agent:. -->

## Completion Summary

After creating or updating a skill, print a summary table: SKILL.md first, then each reference file alphabetically, with a total row.

| File | Lines | ~Tokens |
|------|-------|---------|
| SKILL.md | 24 | 250 |
| tone-of-voice.md | 87 | 900 |
| Total | 111 | 1,150 |

**Lines** = `wc -l`. **~Tokens** = `wc -c / 3.5` (rounded to nearest 10).
