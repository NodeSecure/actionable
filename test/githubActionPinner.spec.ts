// Import Node.js Dependencies
import assert from "node:assert";
import { describe, it, beforeEach, afterEach } from "node:test";

// Import Third-party Dependencies
import { GithubClient } from "@openally/github.sdk";
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher, type Dispatcher } from "undici";

// Import Internal Dependencies
import { GithubActionPinner } from "../src/githubActionPinner.ts";
import type { WorkflowFileEntries } from "../src/workflowLoader.ts";

const kGithubOrigin = "https://api.github.com";

describe("GithubActionPinner.getOutdated()", () => {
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

  it("returns [] for empty entries", async() => {
    const pinner = new GithubActionPinner(new GithubClient());

    const result = await pinner.getOutdated([]);
    assert.deepStrictEqual(result, []);
  });

  it("skips action when repo has no tags", async() => {
    mockAgent
      .get(kGithubOrigin)
      .intercept({ path: "/repos/actions/foo/tags", method: "GET" })
      .reply(200, JSON.stringify([]), { headers: { "content-type": "application/json" } });
    const pinner = new GithubActionPinner(new GithubClient());

    const entries: WorkflowFileEntries = [
      ["/file.yml", ["uses: actions/foo@v1"]]
    ];

    const result = await pinner.getOutdated(entries);
    assert.deepStrictEqual(result, []);
  });

  it("skips action that is already up-to-date (line matches sha and name)", async() => {
    const sha = "abc1234567890abcdef";
    const name = "v4";
    mockAgent
      .get(kGithubOrigin)
      .intercept({ path: "/repos/actions/foo/tags", method: "GET" })
      .reply(200, JSON.stringify([{ name, commit: { sha } }]), { headers: { "content-type": "application/json" } });
    const pinner = new GithubActionPinner(new GithubClient());

    // The line must exactly match what newLine would produce: `uses: actions/foo@<sha> # <name>`
    const line = `uses: actions/foo@${sha} # ${name}`;
    const entries: WorkflowFileEntries = [["/file.yml", [line]]];

    const result = await pinner.getOutdated(entries);
    assert.deepStrictEqual(result, []);
  });

  it("returns outdated entry when action uses an old version tag", async() => {
    const sha = "deadbeefdeadbeef01";
    const name = "v4";
    mockAgent
      .get(kGithubOrigin)
      .intercept({ path: "/repos/actions/foo/tags", method: "GET" })
      .reply(200, JSON.stringify([{ name, commit: { sha } }]), { headers: { "content-type": "application/json" } });
    const pinner = new GithubActionPinner(new GithubClient());

    const entries: WorkflowFileEntries = [
      ["/file.yml", ["uses: actions/foo@v3"]]
    ];

    const result = await pinner.getOutdated(entries);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].absolutePath, "/file.yml");
    assert.strictEqual(result[0].index, 0);
  });

  it("produces correct newLine format: 'uses: actions/foo@<sha> # <name>'", async() => {
    const sha = "deadbeefdeadbeef01";
    const name = "v4";
    mockAgent
      .get(kGithubOrigin)
      .intercept({ path: "/repos/actions/foo/tags", method: "GET" })
      .reply(200, JSON.stringify([{ name, commit: { sha } }]), { headers: { "content-type": "application/json" } });
    const pinner = new GithubActionPinner(new GithubClient());

    const entries: WorkflowFileEntries = [
      ["/file.yml", ["uses: actions/foo@v3"]]
    ];

    const [outdated] = await pinner.getOutdated(entries);
    assert.strictEqual(outdated.newLine, `uses: actions/foo@${sha} # ${name}`);
  });

  it("returns two outdated entries for two usages of the same action", async() => {
    const sha = "deadbeefdeadbeef01";
    const name = "v4";
    // Two files reference the same repo — only one HTTP call is made (same ga key)
    mockAgent
      .get(kGithubOrigin)
      .intercept({ path: "/repos/actions/foo/tags", method: "GET" })
      .reply(200, JSON.stringify([{ name, commit: { sha } }]), { headers: { "content-type": "application/json" } });
    const pinner = new GithubActionPinner(new GithubClient());

    const entries: WorkflowFileEntries = [
      ["/file1.yml", ["uses: actions/foo@v3"]],
      ["/file2.yml", ["uses: actions/foo@v3"]]
    ];

    const result = await pinner.getOutdated(entries);
    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].absolutePath, "/file1.yml");
    assert.strictEqual(result[1].absolutePath, "/file2.yml");
  });

  it("calls the tags API only once for the same repo (caching)", async() => {
    const sha = "deadbeefdeadbeef01";
    const name = "v4";
    // Only one intercept is registered — a second HTTP call would throw with disableNetConnect()
    mockAgent
      .get(kGithubOrigin)
      .intercept({ path: "/repos/actions/foo/tags", method: "GET" })
      .reply(200, JSON.stringify([{ name, commit: { sha } }]), { headers: { "content-type": "application/json" } });
    const pinner = new GithubActionPinner(new GithubClient());
    const entries: WorkflowFileEntries = [
      ["/file.yml", ["uses: actions/foo@v3"]]
    ];

    await pinner.getOutdated(entries);
    // Second call must hit the cache, not the network
    await assert.doesNotReject(pinner.getOutdated(entries));
  });

  it("resolves composite action path foo/bar/baz to repo foo/bar", async() => {
    const sha = "cafebabe12345678ab";
    const name = "v2";
    mockAgent
      .get(kGithubOrigin)
      .intercept({ path: "/repos/foo/bar/tags", method: "GET" })
      .reply(200, JSON.stringify([{ name, commit: { sha } }]), { headers: { "content-type": "application/json" } });
    const pinner = new GithubActionPinner(new GithubClient());

    const entries: WorkflowFileEntries = [
      ["/file.yml", ["uses: foo/bar/baz@v1"]]
    ];

    const result = await pinner.getOutdated(entries);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].newLine, `uses: foo/bar/baz@${sha} # ${name}`);
  });
});
