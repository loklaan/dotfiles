// repo — repo-root resolution for repo-only (support/) tools.
//
// WHY: support tools are never deployed, so unlike the shipped tools in
// chezmoi/src/private_dot_local/bin they cannot ask `chezmoi source-path` (which
// would also resolve the main checkout when run from a worktree). They also must
// not depend on the process cwd, because a check should report the same result
// from a subdirectory or a script. The only stable anchor is the module's own
// location: `support/lib/repo.ts` always sits two levels below the repository
// root, which is the directory holding `.chezmoiroot`.
//
// REQUIREMENTS: FileSystem and Path only. Nothing runs at import, so importing
// this module under `deno test` stays permission-free; the CLI needs
// --allow-read.
//
// Effect v4 import paths verified against effect@4.1.7.

import { Effect, Schema } from "npm:effect@4.1.7";
import { FileSystem } from "npm:effect@4.1.7/FileSystem";
import { Path } from "npm:effect@4.1.7/Path";

export class RepoRootError
  extends Schema.TaggedError<RepoRootError>()("RepoRootError", {
    message: Schema.String,
  }) {}

/** Directory holding this module (`<repo>/support/lib`), without FS access. */
const moduleDir = import.meta.dirname ?? ".";

const isDirectory = (
  path: string,
): Effect.Effect<boolean, never, FileSystem> =>
  FileSystem.pipe(
    Effect.flatMap((fs) =>
      fs.stat(path).pipe(
        Effect.map((info) => info.type === "Directory"),
        Effect.orElseSucceed(() => false),
      )
    ),
  );

const isFile = (path: string): Effect.Effect<boolean, never, FileSystem> =>
  FileSystem.pipe(
    Effect.flatMap((fs) =>
      fs.stat(path).pipe(
        Effect.map((info) => info.type === "File"),
        Effect.orElseSucceed(() => false),
      )
    ),
  );

/**
 * Absolute path to the dotfiles repo root (the git work-tree top level).
 *
 * An explicit override wins; otherwise the module's own directory is walked up
 * until it holds `.chezmoiroot`. This is location-independent and correct in a
 * linked worktree, where `chezmoi source-path` is not.
 *
 * @param override value of the tool's `--repo-root` flag ("" when unset)
 */
export const resolveRepoRoot = (
  override = "",
): Effect.Effect<string, RepoRootError, FileSystem | Path> =>
  Effect.gen(function* () {
    const path = yield* Path;
    const explicit = override.trim();

    if (explicit !== "") {
      const ok = yield* isDirectory(explicit);
      return ok ? explicit : yield* Effect.fail(
        new RepoRootError({
          message: `--repo-root is not a directory: ${explicit}`,
        }),
      );
    }

    let dir = moduleDir;
    let parent = path.dirname(dir);
    while (parent !== dir) {
      // `.chezmoiroot` is a regular file at the repository root. A `mkdir`-less
      // fixture can omit it; the walk then fails loudly rather than picking a
      // random ancestor.
      const hasRoot = yield* isFile(path.join(dir, ".chezmoiroot"));
      if (hasRoot) return dir;
      dir = parent;
      parent = path.dirname(dir);
    }

    return yield* Effect.fail(
      new RepoRootError({
        message: `no .chezmoiroot found above ${moduleDir}; pass --repo-root`,
      }),
    );
  });
