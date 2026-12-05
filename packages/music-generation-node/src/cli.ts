import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { reportCliError, runOpenMusicCli } from "./openmusic-cli.ts";

export { help } from "./openmusic-cli.ts";

export function main(argv = process.argv.slice(2)) {
  return runOpenMusicCli(argv, {
    runtime: "source",
    skillPath: () => resolve(import.meta.dirname, "../../../skills/open-music"),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(reportCliError);
}
