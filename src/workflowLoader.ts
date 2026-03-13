// Import Node.js Dependencies
import path from "node:path";
import fs from "node:fs";

// Import Third-party Dependencies
import { walkSync } from "@nodesecure/fs-walk";

export type WorkflowFileEntries = (readonly [string, string[]])[];

export class WorkflowLoader {
  static readonly Directory = ".github/workflows";

  #location: string;

  constructor(
    location = path.join(
      process.cwd(),
      WorkflowLoader.Directory
    )
  ) {
    this.#location = location;
  }

  exists(): boolean {
    return fs.existsSync(this.#location);
  }

  loadAll(): WorkflowFileEntries {
    if (this.exists() === false) {
      return [];
    }

    const workflowsFilesPath = [
      ...walkSync(this.#location, {
        extensions: new Set([".yml"])
      })
    ];
    const workflowFilesLines = workflowsFilesPath.map(([, absolutePath]) => {
      const content = fs.readFileSync(absolutePath, "utf8");
      const lines = content.split(/\r?\n/);

      return [absolutePath, lines] as const;
    });

    return workflowFilesLines;
  }
}
