import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { createCompositionWorkflow } from "@local-score/music-generation/workflow";
import { publishComposition } from "./artifacts.ts";

type Options = Omit<Parameters<typeof createCompositionWorkflow>[0], "checkpointer" | "publish"> & {
  outputDirectory: string;
} & ({ database: SqliteSaver["db"] } | { checkpointer: SqliteSaver });

/** The desktop owns the project database. The CLI owns a persistent saver. */
export function createNodeCompositionWorkflow(options: Options) {
  return createCompositionWorkflow({
    model: options.model,
    signal: options.signal,
    onProgress: options.onProgress,
    checkpointer: "database" in options ? new SqliteSaver(options.database) : options.checkpointer,
    publish: (composition, quality) =>
      publishComposition(composition, options.outputDirectory, quality),
  });
}
