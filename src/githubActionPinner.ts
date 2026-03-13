// Import Third-party Dependencies
import type { GithubClient } from "@openally/github.sdk";

// Import Internal Dependencies
import type { WorkflowFileEntries } from "./workflowLoader.ts";
import { parseGitHubActions } from "./utils.ts";

export interface OutdatedGithubAction {
  absolutePath: string;
  index: number;
  newLine: string;
}

/**
 * Checking if the GitHub Actions used in the workflows are pinned to a specific version and,
 * if not, providing the updated line with the latest tag SHA.
 */
export class GithubActionPinner {
  #githubClient: GithubClient;
  #tagCache: Map<string, [string, string] | null> = new Map();

  constructor(
    githubClient: GithubClient
  ) {
    this.#githubClient = githubClient;
  }

  async getOutdated(
    entries: WorkflowFileEntries = []
  ): Promise<OutdatedGithubAction[]> {
    if (entries.length === 0) {
      return [];
    }

    const outdated: OutdatedGithubAction[] = [];

    for (const [ga, usages] of parseGitHubActions(entries)) {
      // format foo/bar/baz -> foo/bar
      const repository = ga.split("/").slice(0, 2).join("/");

      const lastTag = await this.#getLastTagSha(repository);
      if (lastTag === null) {
        continue;
      }
      const [name, sha] = lastTag;

      for (const { absolutePath, line, index } of usages) {
        const version = line.split("@")[1];
        const newLine = `${line.replace(version, sha)} # ${name}`;

        if (line === newLine) {
          continue;
        }

        outdated.push({ absolutePath, index, newLine });
      }
    }

    return outdated;
  }

  async #getLastTagSha(
    repository: string
  ): Promise<[string, string] | null> {
    if (this.#tagCache.has(repository)) {
      return this.#tagCache.get(repository)!;
    }

    const [owner, repo] = repository.split("/");
    const tags = await this.#githubClient.repos[owner][repo].tags().all();

    if (tags.length === 0) {
      this.#tagCache.set(repository, null);

      return null;
    }

    const result: [string, string] = [tags[0].name, tags[0].commit.sha];
    this.#tagCache.set(repository, result);

    return result;
  }
}
