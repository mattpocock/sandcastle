import { homedir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeHostSessionPath } from "@ai-hero/sandcastle";

// Windows doesn't set HOME by default (Git Bash adds it; cmd and PowerShell
// don't). Session paths must still land in the user's home folder, not in a
// literal `~` folder relative to the current directory.

describe("host session paths when HOME is unset", () => {
  let savedHome: string | undefined;

  beforeEach(() => {
    savedHome = process.env.HOME;
    delete process.env.HOME;
  });

  afterEach(() => {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
  });

  it("puts a Claude session under the user's home folder", () => {
    const sessionPath = claudeHostSessionPath(process.cwd(), "abc");

    expect(path.isAbsolute(sessionPath)).toBe(true);
    expect(
      sessionPath.startsWith(path.join(homedir(), ".claude", "projects")),
    ).toBe(true);
  });
});
