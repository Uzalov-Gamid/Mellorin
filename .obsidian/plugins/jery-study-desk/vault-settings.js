// Local settings live outside the plugin so updates never replace vault-specific data.
const fs = require("node:fs");
const path = require("node:path");

function readSettings(vaultDir) {
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(path.join(vaultDir, "JERY", "local-config.json"), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new Error("Could not read JERY/local-config.json. Check its JSON syntax and permissions.");
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings))
    throw new Error("JERY/local-config.json must contain a JSON object.");
  return settings;
}

const vaultDir = path.resolve(__dirname, "../../..");
const settings = readSettings(vaultDir);
const timeZone = settings.profile?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
function localPath(key, fallback) {
  const value = settings.paths?.[key] || fallback;
  if (value.startsWith("~/")) return path.join(require("node:os").homedir(), value.slice(2));
  return path.resolve(vaultDir, value);
}
module.exports = {readSettings, settings, timeZone, localPath};
