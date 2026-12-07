// tree — a work tree as an index, for the repo-only checks in support/tools.
//
// The checks need two things: every file path (to ask "does this reference
// resolve?") and selected file contents (to scan documentation and templates).
// Both are modelled as a plain value so the rules stay pure: tests build a Tree
// from an object literal with zero permission flags, and the CLI builds one from
// the filesystem with --allow-read.
//
// Requirement: FileSystem and Path. Nothing runs at import.

import { Effect } from "npm:effect@4.1.7";
import { FileSystem } from "npm:effect@4.1.7/FileSystem";
import { Path } from "npm:effect@4.1.7/Path";

/** The work tree as the rules see it: names always, contents on demand. */
export interface Tree {
  /** Repo-relative, `/`-separated file paths. */
  readonly files: ReadonlyArray<string>;
  /** File contents; "" when a path is not a loaded text file. */
  readonly read: (path: string) => string;
}

export interface Index {
  readonly files: ReadonlySet<string>;
  readonly dirs: ReadonlySet<string>;
}

/** Directories that never carry repository content worth checking. */
export const SKIP_DIRECTORIES = new Set([".git", "node_modules", "dist"]);

export const buildIndex = (tree: Tree): Index => {
  const files = new Set(tree.files);
  const dirs = new Set<string>();
  for (const file of tree.files) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) {
      dirs.add(parts.slice(0, i).join("/"));
    }
  }
  return { files, dirs };
};

/**
 * Does a recorded path string resolve? A trailing slash is tolerated, and a
 * chezmoi source name also matches with its `.tmpl` suffix, so docs can name the
 * deployed tool (`executable_foo`) or the source file (`executable_foo.tmpl`).
 */
export const resolves = (index: Index, raw: string): boolean => {
  const token = raw.replace(/\/+$/, "");
  if (token === "") return false;
  if (index.files.has(token) || index.files.has(`${token}.tmpl`)) return true;
  return index.dirs.has(token);
};

export const listFiles = (
  repoRoot: string,
): Effect.Effect<ReadonlyArray<string>, Error, FileSystem | Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const out: string[] = [];
    const walk = (relative: string): Effect.Effect<void, Error, never> =>
      Effect.gen(function* () {
        const absolute = relative === ""
          ? repoRoot
          : path.join(repoRoot, relative);
        const names = yield* fs.readDirectory(absolute).pipe(
          Effect.mapError(
            (cause) =>
              new Error(`failed to list ${relative}: ${String(cause)}`),
          ),
        );
        for (const name of names) {
          const child = relative === "" ? name : `${relative}/${name}`;
          // lstat, not stat: a symlinked directory (`.claude/rules` →
          // `.agents/rules`) would otherwise be walked twice, once under each
          // path, and its contents reported against the mirror path.
          const info = yield* fs.lstat(path.join(repoRoot, child)).pipe(
            Effect.mapError(
              (cause) => new Error(`failed to stat ${child}: ${String(cause)}`),
            ),
          );
          if (info.type === "Directory") {
            if (!SKIP_DIRECTORIES.has(name)) yield* walk(child);
          } else if (info.type === "File") {
            out.push(child);
          }
        }
      });
    yield* walk("");
    return out.sort();
  });

/** Read the tree, loading contents only for paths the caller will scan. */
export const loadTree = (
  repoRoot: string,
  shouldRead: (path: string) => boolean,
): Effect.Effect<Tree, Error, FileSystem | Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const files = yield* listFiles(repoRoot);
    const contents = new Map<string, string>();
    for (const file of files) {
      if (!shouldRead(file)) continue;
      const text = yield* fs.readFileString(path.join(repoRoot, file)).pipe(
        Effect.orElseSucceed(() => ""),
      );
      contents.set(file, text);
    }
    return { files, read: (file) => contents.get(file) ?? "" };
  });

/**
 * Line-by-line fenced-block tracker shared by the text scanners: pass each line
 * in order, get back whether it belongs to a fence (``` or ~~~), fence markers
 * included.
 */
export const fenceTracker = (): (line: string) => boolean => {
  let fence = "";
  return (line: string): boolean => {
    const opener = /^\s*(`{3,}|~{3,})/.exec(line);
    if (opener !== null) {
      const marker = opener[1]![0]!;
      if (fence === "") fence = marker;
      else if (fence === marker) fence = "";
      return true;
    }
    return fence !== "";
  };
};
