// Import Node.js Dependencies
import assert from "node:assert";
import { describe, it, beforeEach, afterEach } from "node:test";

// Import Third-party Dependencies
import { GithubClient } from "@openally/github.sdk";
import AdmZip from "adm-zip";
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher, type Dispatcher } from "undici";

// Import Internal Dependencies
import { WorkflowPermissionAnalyzer } from "../src/workflowPermissionAnalyzer.ts";

const kGithubOrigin = "https://api.github.com";
const kArtifactOrigin = "https://artifacts.example.com";
const kToken = "test-token";

function makeZipBuffer(data: Record<string, unknown>): Buffer {
  const zip = new AdmZip();
  zip.addFile("permissions.json", Buffer.from(JSON.stringify(data), "utf8"));

  return zip.toBuffer();
}

describe("WorkflowPermissionAnalyzer.analyze()", () => {
  let mockAgent: MockAgent;
  let originalDispatcher: Dispatcher;

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
  });

  afterEach(async() => {
    await mockAgent.close();
    setGlobalDispatcher(originalDispatcher);
  });

  it("returns empty permissions when there are no successful runs", async() => {
    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({ workflow_runs: [] }), {
        headers: { "content-type": "application/json" }
      });

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml"
    });

    assert.strictEqual(result.permissions.size, 0);
    assert.strictEqual(result.hasUnknown, false);
  });

  it("skips runs with conclusion !== 'success'", async() => {
    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [
          { id: 1, conclusion: "failure", head_branch: "main" },
          { id: 2, conclusion: "cancelled", head_branch: "main" }
        ]
      }), { headers: { "content-type": "application/json" } });

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml"
    });

    assert.strictEqual(result.permissions.size, 0);
    assert.strictEqual(result.hasUnknown, false);
  });

  it("filters runs by branch option", async() => {
    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [
          { id: 1, conclusion: "success", head_branch: "feature" },
          { id: 2, conclusion: "success", head_branch: "main" }
        ]
      }), { headers: { "content-type": "application/json" } });

    // Run 2 is on main — will need jobs and artifacts calls
    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/2/jobs",
        method: "GET"
      })
      .reply(200, JSON.stringify({ jobs: [] }), {
        headers: { "content-type": "application/json" }
      });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/2/artifacts",
        method: "GET"
      })
      .reply(200, JSON.stringify({ artifacts: [] }), {
        headers: { "content-type": "application/json" }
      });

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml",
      branch: "main"
    });

    // Only run 2 (main branch) should be processed, run 1 (feature) skipped
    assert.strictEqual(result.permissions.size, 0);
  });

  it("respects count limit and stops after N successful runs", async() => {
    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [
          { id: 1, conclusion: "success", head_branch: "main" },
          { id: 2, conclusion: "success", head_branch: "main" },
          { id: 3, conclusion: "success", head_branch: "main" }
        ]
      }), { headers: { "content-type": "application/json" } });

    // Only runs 1 and 2 should be processed (count: 2)
    for (const runId of [1, 2]) {
      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/runs/${runId}/jobs`,
          method: "GET"
        })
        .reply(200, JSON.stringify({ jobs: [] }), {
          headers: { "content-type": "application/json" }
        });

      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/runs/${runId}/artifacts`,
          method: "GET"
        })
        .reply(200, JSON.stringify({ artifacts: [] }), {
          headers: { "content-type": "application/json" }
        });
    }

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml",
      count: 2
    });

    assert.strictEqual(result.permissions.size, 0);
  });

  it("identifies artifact names from magic string pattern in job logs", async() => {
    const artifactName = "my-job-permissions-a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [{ id: 1, conclusion: "success", head_branch: "main" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/jobs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        jobs: [{ id: 101, conclusion: "success" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/artifacts",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        artifacts: [
          {
            id: 201,
            name: artifactName,
            archive_download_url: `${kArtifactOrigin}/zip`
          }
        ]
      }), { headers: { "content-type": "application/json" } });

    // Job logs contain the magic artifact name pattern
    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/jobs/101/logs",
        method: "GET"
      })
      .reply(200, `Uploading artifact ${artifactName} to storage`, {
        headers: { "content-type": "text/plain" }
      });

    const zipBuffer = makeZipBuffer({ "my-job": { contents: "read" } });
    mockAgent
      .get(kArtifactOrigin)
      .intercept({ path: "/zip", method: "GET" })
      .reply(200, zipBuffer, { headers: { "content-type": "application/zip" } });

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml"
    });

    assert.strictEqual(result.permissions.size, 1);
    assert.ok(result.permissions.has("my-job"));
    assert.strictEqual(result.permissions.get("my-job")!.get("contents"), "read");
  });

  it("downloads artifact ZIP and extracts permissions", async() => {
    const artifactName = "build-permissions-deadbeef12345678deadbeef12345678";

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [{ id: 1, conclusion: "success", head_branch: "main" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/jobs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        jobs: [{ id: 101, conclusion: "success" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/artifacts",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        artifacts: [{
          id: 201,
          name: artifactName,
          archive_download_url: `${kArtifactOrigin}/zip`
        }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/jobs/101/logs",
        method: "GET"
      })
      .reply(200, `Found artifact ${artifactName}`, {
        headers: { "content-type": "text/plain" }
      });

    const zipBuffer = makeZipBuffer({
      build: { contents: "read", packages: "write" }
    });
    mockAgent
      .get(kArtifactOrigin)
      .intercept({ path: "/zip", method: "GET" })
      .reply(200, zipBuffer, { headers: { "content-type": "application/zip" } });

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml"
    });

    assert.ok(result.permissions.has("build"));
    const buildPerms = result.permissions.get("build")!;
    assert.strictEqual(buildPerms.get("contents"), "read");
    assert.strictEqual(buildPerms.get("packages"), "write");
    assert.strictEqual(result.hasUnknown, false);
  });

  it("merges permissions across runs: write wins over read", async() => {
    const artifactName = "job-permissions-aaaabbbbccccddddeeeeffffaaaabbbb";

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [
          { id: 1, conclusion: "success", head_branch: "main" },
          { id: 2, conclusion: "success", head_branch: "main" }
        ]
      }), { headers: { "content-type": "application/json" } });

    for (const [runId, level] of [[1, "read"], [2, "write"]] as const) {
      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/runs/${runId}/jobs`,
          method: "GET"
        })
        .reply(200, JSON.stringify({
          jobs: [{ id: runId * 100, conclusion: "success" }]
        }), { headers: { "content-type": "application/json" } });

      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/runs/${runId}/artifacts`,
          method: "GET"
        })
        .reply(200, JSON.stringify({
          artifacts: [{
            id: runId * 200,
            name: artifactName,
            archive_download_url: `${kArtifactOrigin}/zip${runId}`
          }]
        }), { headers: { "content-type": "application/json" } });

      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/jobs/${runId * 100}/logs`,
          method: "GET"
        })
        .reply(200, `artifact ${artifactName}`, {
          headers: { "content-type": "text/plain" }
        });

      const zipBuffer = makeZipBuffer({ myjob: { contents: level } });
      mockAgent
        .get(kArtifactOrigin)
        .intercept({ path: `/zip${runId}`, method: "GET" })
        .reply(200, zipBuffer, { headers: { "content-type": "application/zip" } });
    }

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml",
      count: 2
    });

    assert.ok(result.permissions.has("myjob"));
    assert.strictEqual(result.permissions.get("myjob")!.get("contents"), "write");
  });

  it("write from a later run does not get downgraded to read", async() => {
    const artifactName = "job-permissions-11112222333344445555666677778888";

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [
          { id: 1, conclusion: "success", head_branch: "main" },
          { id: 2, conclusion: "success", head_branch: "main" }
        ]
      }), { headers: { "content-type": "application/json" } });

    // Run 1 sets write, run 2 sets read — write should survive
    for (const [runId, level] of [[1, "write"], [2, "read"]] as const) {
      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/runs/${runId}/jobs`,
          method: "GET"
        })
        .reply(200, JSON.stringify({
          jobs: [{ id: runId * 100, conclusion: "success" }]
        }), { headers: { "content-type": "application/json" } });

      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/runs/${runId}/artifacts`,
          method: "GET"
        })
        .reply(200, JSON.stringify({
          artifacts: [{
            id: runId * 200,
            name: artifactName,
            archive_download_url: `${kArtifactOrigin}/zipdown${runId}`
          }]
        }), { headers: { "content-type": "application/json" } });

      mockAgent
        .get(kGithubOrigin)
        .intercept({
          path: `/repos/owner/repo/actions/jobs/${runId * 100}/logs`,
          method: "GET"
        })
        .reply(200, `artifact ${artifactName}`, {
          headers: { "content-type": "text/plain" }
        });

      const zipBuffer = makeZipBuffer({ myjob: { contents: level } });
      mockAgent
        .get(kArtifactOrigin)
        .intercept({ path: `/zipdown${runId}`, method: "GET" })
        .reply(200, zipBuffer, { headers: { "content-type": "application/zip" } });
    }

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml",
      count: 2
    });

    assert.ok(result.permissions.has("myjob"));
    assert.strictEqual(result.permissions.get("myjob")!.get("contents"), "write");
  });

  it("sets hasUnknown = true when a job uses an unknown permission kind", async() => {
    const artifactName = "job-permissions-ffffeeeeddddccccbbbbaaaa00001111";

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [{ id: 1, conclusion: "success", head_branch: "main" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/jobs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        jobs: [{ id: 101, conclusion: "success" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/artifacts",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        artifacts: [{
          id: 201,
          name: artifactName,
          archive_download_url: `${kArtifactOrigin}/zip`
        }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/jobs/101/logs",
        method: "GET"
      })
      .reply(200, `artifact ${artifactName}`, {
        headers: { "content-type": "text/plain" }
      });

    const zipBuffer = makeZipBuffer({
      myjob: { contents: "read", unknown: "write" }
    });
    mockAgent
      .get(kArtifactOrigin)
      .intercept({ path: "/zip", method: "GET" })
      .reply(200, zipBuffer, { headers: { "content-type": "application/zip" } });

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml"
    });

    assert.strictEqual(result.hasUnknown, true);
    assert.ok(result.permissions.has("myjob"));
    // unknown key should NOT be in the map
    assert.strictEqual(result.permissions.get("myjob")!.has("unknown"), false);
    assert.strictEqual(result.permissions.get("myjob")!.get("contents"), "read");
  });

  it("skips artifacts not referenced in any job log", async() => {
    const referencedName = "referenced-permissions-aaaabbbbccccddddeeeeffffaaaabbbb";
    const unreferencedName = "unreferenced-permissions-11112222333344445555666677778888";

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/workflows/ci.yml/runs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        workflow_runs: [{ id: 1, conclusion: "success", head_branch: "main" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/jobs",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        jobs: [{ id: 101, conclusion: "success" }]
      }), { headers: { "content-type": "application/json" } });

    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/runs/1/artifacts",
        method: "GET"
      })
      .reply(200, JSON.stringify({
        artifacts: [
          {
            id: 201,
            name: referencedName,
            archive_download_url: `${kArtifactOrigin}/zip-ref`
          },
          {
            id: 202,
            name: unreferencedName,
            archive_download_url: `${kArtifactOrigin}/zip-unref`
          }
        ]
      }), { headers: { "content-type": "application/json" } });

    // Job log only mentions the referenced artifact
    mockAgent
      .get(kGithubOrigin)
      .intercept({
        path: "/repos/owner/repo/actions/jobs/101/logs",
        method: "GET"
      })
      .reply(200, `artifact ${referencedName}`, {
        headers: { "content-type": "text/plain" }
      });

    const zipBuffer = makeZipBuffer({ myjob: { contents: "read" } });
    mockAgent
      .get(kArtifactOrigin)
      .intercept({ path: "/zip-ref", method: "GET" })
      .reply(200, zipBuffer, { headers: { "content-type": "application/zip" } });

    // If /zip-unref is fetched, disableNetConnect() will throw — proving the unreferenced artifact is skipped

    const analyzer = new WorkflowPermissionAnalyzer(new GithubClient(), kToken);
    const result = await analyzer.analyze({
      owner: "owner",
      repo: "repo",
      workflowId: "ci.yml"
    });

    assert.ok(result.permissions.has("myjob"));
    assert.strictEqual(result.permissions.get("myjob")!.get("contents"), "read");
  });
});
