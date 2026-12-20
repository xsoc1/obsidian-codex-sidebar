import { build } from "esbuild";
import { readFileSync } from "node:fs";

// Both BRAT and a manual installation receive main.js, not the repository.
const notice = file => readFileSync(new URL(file, import.meta.url), "utf8").trimEnd().replaceAll("\r\n", "\n");
const License = notice("./LICENSE") + "\n\nOffline math vectors: BAAI/bge-small-zh-v1.5 (MIT).\n" +
	notice("./scripts/encoding/BGE-LICENSE.txt");
if(License.includes("*/")) { throw Error("License notice cannot be embedded as a block comment."); }

await build({
	entryPoints: ["src/main.ts"],
	banner: { js: "/*!\n" + License + "\n*/" },
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "es2022",
	external: ["obsidian", "electron", "@codemirror/state", "@codemirror/view"],
	outfile: "main.js",
	sourcemap: "external",
	logLevel: "info"
});
