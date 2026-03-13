// Import Node.js Dependencies
import assert from "node:assert";
import { describe, it } from "node:test";

// Import Internal Dependencies
import { parseGitHubActions } from "../src/utils.ts";
import type { WorkflowFileEntries } from "../src/workflowLoader.ts";

describe("parseGitHubActions()", () => {
  it("returns empty Map for empty entries", () => {
    const result = parseGitHubActions([]);
    assert.strictEqual(result.size, 0);
  });

  it("parses 'uses: actions/checkout@v3'", () => {
    const entries: WorkflowFileEntries = [
      ["/path/to/file.yml", ["uses: actions/checkout@v3"]]
    ];
    const result = parseGitHubActions(entries);

    assert.ok(result.has("actions/checkout"));
    const [usage] = result.get("actions/checkout")!;
    assert.strictEqual(usage.version, "v3");
    assert.strictEqual(usage.pinned, false);
  });

  it("parses dash-prefix form '- uses: actions/checkout@v3'", () => {
    const entries: WorkflowFileEntries = [
      ["/path/to/file.yml", ["      - uses: actions/checkout@v3"]]
    ];
    const result = parseGitHubActions(entries);

    assert.ok(result.has("actions/checkout"));
    const [usage] = result.get("actions/checkout")!;
    assert.strictEqual(usage.version, "v3");
    assert.strictEqual(usage.pinned, false);
  });

  it("marks SHA pin (>10 chars, no dot) as pinned=true", () => {
    const entries: WorkflowFileEntries = [
      ["/path/to/file.yml", ["uses: actions/checkout@abc1234567890abcdef"]]
    ];
    const result = parseGitHubActions(entries);

    const [usage] = result.get("actions/checkout")!;
    assert.strictEqual(usage.version, "abc1234567890abcdef");
    assert.strictEqual(usage.pinned, true);
  });

  it("marks semver pin with dot as pinned=false", () => {
    const entries: WorkflowFileEntries = [
      ["/path/to/file.yml", ["uses: actions/checkout@v3.2.1"]]
    ];
    const result = parseGitHubActions(entries);

    const [usage] = result.get("actions/checkout")!;
    assert.strictEqual(usage.version, "v3.2.1");
    assert.strictEqual(usage.pinned, false);
  });

  it("extracts version without inline comment", () => {
    const entries: WorkflowFileEntries = [
      ["/path/to/file.yml", ["uses: actions/checkout@abc1234567890abcdef # v3"]]
    ];
    const result = parseGitHubActions(entries);

    const [usage] = result.get("actions/checkout")!;
    assert.strictEqual(usage.version, "abc1234567890abcdef");
    assert.strictEqual(usage.pinned, true);
  });

  it("parses multiple different actions into separate Map keys", () => {
    const entries: WorkflowFileEntries = [
      ["/path/to/file.yml", [
        "uses: actions/checkout@v3",
        "uses: actions/setup-node@v4"
      ]]
    ];
    const result = parseGitHubActions(entries);

    assert.strictEqual(result.size, 2);
    assert.ok(result.has("actions/checkout"));
    assert.ok(result.has("actions/setup-node"));
  });

  it("accumulates multiple usages of the same action under one key", () => {
    const entries: WorkflowFileEntries = [
      ["/path/a.yml", ["uses: actions/checkout@v3"]],
      ["/path/b.yml", ["uses: actions/checkout@v4"]]
    ];
    const result = parseGitHubActions(entries);

    assert.strictEqual(result.size, 1);
    assert.strictEqual(result.get("actions/checkout")!.length, 2);
  });

  it("skips non-uses lines", () => {
    const entries: WorkflowFileEntries = [
      ["/path/to/file.yml", ["run: echo hello"]]
    ];
    const result = parseGitHubActions(entries);

    assert.strictEqual(result.size, 0);
  });

  it("records correct absolutePath and index for a single usage", () => {
    const absPath = "/path/to/workflow.yml";
    const entries: WorkflowFileEntries = [
      [absPath, ["name: build", "uses: actions/checkout@v3"]]
    ];
    const result = parseGitHubActions(entries);

    const [usage] = result.get("actions/checkout")!;
    assert.strictEqual(usage.absolutePath, absPath);
    assert.strictEqual(usage.index, 1);
  });
});
