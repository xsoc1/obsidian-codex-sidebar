export function safe_source_path(Path: string): string
{
	if(typeof Path !== "string" || !Path || Path !== Path.trim() || Path.length > 8000 || /[\\:\u0000-\u001f<>"|?*]/.test(Path) || Path.split("/").some(Part => !Part || Part === "." || Part === ".." || Part.startsWith("."))) { throw new Error("来源必须是当前 vault 内准确的普通文件路径"); }
	return Path;
}
