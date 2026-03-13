
// Import Node.js Dependencies
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, after } from "node:test";

// Import Internal Dependencies
import { WorkflowLoader } from "../src/workflowLoader.ts";

describe("WorkflowLoader", () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "actionable-test-")
    );
    tempDirs.push(dir);

    return dir;
  }

  after(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("WorkflowLoader.Directory is '.github/workflows'", () => {
    assert.strictEqual(WorkflowLoader.Directory, ".github/workflows");
  });

  describe("exists()", () => {
    it("returns false when path does not exist", () => {
      const loader = new WorkflowLoader("/non/existent/path/that/cannot/exist");
      assert.strictEqual(loader.exists(), false);
    });

    it("returns true when path exists", () => {
      const dir = makeTempDir();
      const loader = new WorkflowLoader(dir);
      assert.strictEqual(loader.exists(), true);
    });
  });

  describe("loadAll()", () => {
    it("returns [] when path does not exist", () => {
      const loader = new WorkflowLoader("/non/existent/path/that/cannot/exist");
      assert.deepStrictEqual(loader.loadAll(), []);
    });

    it("returns [] for an empty directory", () => {
      const dir = makeTempDir();
      const loader = new WorkflowLoader(dir);
      assert.deepStrictEqual(loader.loadAll(), []);
    });

    it("returns tuple [absPath, lines] for a single yml file", () => {
      const dir = makeTempDir();
      const filePath = path.join(dir, "workflow.yml");
      fs.writeFileSync(filePath, "uses: actions/foo@v1\n");

      const loader = new WorkflowLoader(dir);
      const result = loader.loadAll();

      assert.strictEqual(result.length, 1);
      const [absPath, lines] = result[0];
      assert.strictEqual(absPath, filePath);
      assert.deepStrictEqual(lines, ["uses: actions/foo@v1", ""]);
    });

    it("handles CRLF line endings by stripping \\r", () => {
      const dir = makeTempDir();
      const filePath = path.join(dir, "workflow.yml");
      fs.writeFileSync(filePath, "line1\r\nline2\r\n");

      const loader = new WorkflowLoader(dir);
      const [[, lines]] = loader.loadAll();

      assert.deepStrictEqual(lines, ["line1", "line2", ""]);
    });

    it("ignores non-yml files", () => {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, "workflow.yml"), "uses: actions/foo@v1\n");
      fs.writeFileSync(path.join(dir, "config.json"), '{"key": "value"}\n');

      const loader = new WorkflowLoader(dir);
      const result = loader.loadAll();

      assert.strictEqual(result.length, 1);
      assert.ok(result[0][0].endsWith(".yml"));
    });
  });
});
