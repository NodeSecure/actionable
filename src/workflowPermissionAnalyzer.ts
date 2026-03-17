// Import Third-party Dependencies
import type { GithubClient } from "@openally/github.sdk";
import AdmZip from "adm-zip";

export interface AnalyzeOptions {
  owner: string;
  repo: string;
  workflowId: string | number;
  branch?: string;
  count?: number;
}

export interface WorkflowAnalysisResult {
  permissions: Map<string, Map<string, string>>;
  hasUnknown: boolean;
}

export class WorkflowPermissionAnalyzer {
  #githubClient: GithubClient;
  #token: string;

  constructor(
    githubClient: GithubClient,
    token: string
  ) {
    this.#githubClient = githubClient;
    this.#token = token;
  }

  async analyze(
    options: AnalyzeOptions
  ): Promise<WorkflowAnalysisResult> {
    const {
      owner,
      repo,
      workflowId,
      branch,
      count = 10
    } = options;

    const successfulRuns: any[] = [];
    for await (const run of this.#githubClient.repos[owner][repo].workflowRuns(workflowId)) {
      if (run.conclusion !== "success") {
        continue;
      }
      if (
        branch !== undefined &&
        run.head_branch !== branch
      ) {
        continue;
      }

      successfulRuns.push(run);
      if (successfulRuns.length === count) {
        break;
      }
    }

    const permissions: Map<string, Map<string, string>> = new Map();
    let hasUnknown = false;

    for (const run of successfulRuns) {
      const [jobs, artifacts] = await Promise.all([
        this.#githubClient.repos[owner][repo].runJobs(run.id).all(),
        this.#githubClient.repos[owner][repo].runArtifacts(run.id).all()
      ]);

      const referencedArtifactNames = new Set<string>();
      for (const job of jobs) {
        if (job.conclusion !== "success") {
          continue;
        }
        const logs = await this.#fetchJobLogs(owner, repo, job.id);
        const matches = logs.matchAll(/([^ "']+-permissions-[a-z0-9]{32})/g);
        for (const [, name] of matches) {
          referencedArtifactNames.add(name);
        }
      }

      for (const artifact of artifacts) {
        if (!referencedArtifactNames.has(artifact.name)) {
          continue;
        }
        const zipBuffer = await this.#downloadArtifact(artifact.archive_download_url);
        const data = this.#extractPermissions(zipBuffer);
        if (data !== null) {
          hasUnknown = this.#mergePermissions(permissions, data) || hasUnknown;
        }
      }
    }

    return { permissions, hasUnknown };
  }

  async #fetchJobLogs(
    owner: string,
    repo: string,
    jobId: number
  ): Promise<string> {
    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/jobs/${jobId}/logs`,
      { headers: { Authorization: `token ${this.#token}` } }
    );

    return response.text();
  }

  async #downloadArtifact(
    url: string
  ): Promise<Buffer> {
    const response = await fetch(url, {
      headers: { Authorization: `token ${this.#token}` }
    });

    return Buffer.from(await response.arrayBuffer());
  }

  #extractPermissions(
    zipBuffer: Buffer
  ): Record<string, Record<string, string>> | null {
    const zip = new AdmZip(zipBuffer);
    const entry = zip.getEntries().find((e) => e.entryName.endsWith(".json"));
    if (entry === undefined) {
      return null;
    }

    try {
      return JSON.parse(entry.getData().toString("utf8")) as Record<string, Record<string, string>>;
    }
    catch {
      return null;
    }
  }

  #mergePermissions(
    permissions: Map<string, Map<string, string>>,
    source: Record<string, Record<string, string>>
  ): boolean {
    let hasUnknown = false;

    for (const [jobName, perms] of Object.entries(source)) {
      if (!permissions.has(jobName)) {
        permissions.set(jobName, new Map());
      }
      const jobMap = permissions.get(jobName)!;
      for (const [kind, level] of Object.entries(perms)) {
        if (kind === "unknown") {
          hasUnknown = true;
          continue;
        }
        if (!jobMap.has(kind) || level === "write") {
          jobMap.set(kind, level);
        }
      }
    }

    return hasUnknown;
  }
}
