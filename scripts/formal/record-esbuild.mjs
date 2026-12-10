import * as esbuild from "esbuild";

export const graphs = [];

export async function build(options) {
  const result = await esbuild.build({ ...options, metafile: true });
  graphs.push({ cwd: options.absWorkingDir ?? process.cwd(), graph: result.metafile });
  return result;
}
