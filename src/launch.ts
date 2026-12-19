import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

interface RuntimeFiles { exists(Path: string): boolean; folders(Path: string): string[]; modified(Path: string): number; }
const Files: RuntimeFiles = {
	exists(Path) {
		try { const File = statSync(Path); return File.isFile() && File.size > 0; }
		catch { return false; }
	},
	folders: Path => readdirSync(Path, { withFileTypes: true }).filter(D => D.isDirectory()).map(D => D.name),
	modified: Path => statSync(Path).mtimeMs
};
const RuntimePrograms = ["codex.exe", "codex-code-mode-host.exe", "codex-command-runner.exe", "codex-windows-sandbox-setup.exe"];
export const complete_runtime = (Directory: string, Host: RuntimeFiles = Files) => RuntimePrograms.every(Name => Host.exists(join(Directory, Name)));

function newest_complete_runtime(Root: string, Host: RuntimeFiles): string | undefined
{
	try
	{
		const Candidates: { Directory: string; Modified: number }[] = [];
		for(const Name of Host.folders(Root))
		{
			if(!/^[0-9a-f]{16}$/i.test(Name)) { continue; }
			const Directory = join(Root, Name);
			try
			{
				if(complete_runtime(Directory, Host)) { Candidates.push({ Directory, Modified: Host.modified(Directory) }); }
			}
			catch { /* The updater may remove one sibling during discovery. */ }
		}
		for(const { Directory } of Candidates.sort((A, B) => B.Modified - A.Modified))
		{
			if(complete_runtime(Directory, Host)) { return join(Directory, "codex.exe"); }
		}
	}
	catch { /* The application may not have created its runtime cache yet. */ }
}

export function discover_app_codex(LocalAppData: string | undefined, Host: RuntimeFiles = Files): string | undefined
{
	return LocalAppData ? newest_complete_runtime(join(LocalAppData, "OpenAI", "Codex", "bin"), Host) : undefined;
}

export function app_runtime(Cli: string): boolean
{
	return /\/OpenAI\/Codex\/bin\/[0-9a-f]{16}\/codex\.exe$/i.test(Cli.replace(/\\/g, "/"));
}

export function resolve_codex_executable(Cli: string, Host: RuntimeFiles = Files): string
{
	if(!app_runtime(Cli)) { return Cli; }
	if(complete_runtime(dirname(Cli), Host)) { return Cli; }
	const Replacement = newest_complete_runtime(dirname(dirname(Cli)), Host);
	if(Replacement) { return Replacement; }
	throw Object.assign(new Error("Codex 运行包不完整，暂未找到可用的替代版本。请等待 Codex 更新完成后重连，或在插件设置中选择包含 codex-code-mode-host.exe 等配套文件的完整运行包。"),{name:"IncompleteCodexRuntime"});
}
