// Import Internal Dependencies
import type { WorkflowFileEntries } from "./workflowLoader.ts";

export interface GithubActionUsage {
  absolutePath: string;
  line: string;
  index: number;
  version: string;
  pinned: boolean;
}

export function parseGitHubActions(
  workflowsFilesLines: WorkflowFileEntries
): Map<string, GithubActionUsage[]> {
  const githubActions = new Map<string, GithubActionUsage[]>();

  for (const [absolutePath, lines] of workflowsFilesLines) {
    const linesWithGitHubAction = lines
      .map((line, index) => [line, index] as const)
      .filter(([line]) => {
        const withoutWhiteSpace = line.replace(/\s/g, "");

        return withoutWhiteSpace.startsWith("uses:") || withoutWhiteSpace.startsWith("-uses:");
      });

    for (const [line, index] of linesWithGitHubAction) {
      const [, gaWithVersion] = line.split(":");

      // remove possible comment ("foo/bar@baz # v3.3.3" -> "foo/bar@baz")
      const [ga, version] = gaWithVersion
        .replace(/\s/g, "")
        .replace("#", " #")
        .split(" ")[0]
        .split("@");

      const usage: GithubActionUsage = {
        absolutePath,
        line,
        index,
        version,
        pinned: isPinned(version)
      };

      if (githubActions.has(ga)) {
        const parsedGitHubActions = githubActions.get(ga)!;
        githubActions.set(ga, [...parsedGitHubActions, usage]);
      }
      else {
        githubActions.set(ga, [usage]);
      }
    }
  }

  return githubActions;
}

function isPinned(
  version: string
): boolean {
  if (!version.includes(".")) {
    // even if version does not contain a dot, it can be "v3" which is not a pinned version
    // length 10 makes it safe
    return version.length > 10;
  }

  return false;
}
