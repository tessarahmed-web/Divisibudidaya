import { readFileSync } from "node:fs";

// Share validation, authorization and business rules, excluding Google services and authentication.
export function simulationSource() {
  const source = readFileSync(new URL("./apps-script/Code.gs", import.meta.url), "utf8");
  function section(start, end) {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    if (from < 0 || to < 0) throw new Error("Missing simulation rules: " + start);
    return source.slice(from, to);
  }
  const rules = [
    section("var TZ =", "function doGet("),
    section("function ApiError(", "function route("),
    section("function dispatchApi(", "function secret("),
    section("function isActive(", "function login("),
    section("Db.prototype.stamp =", "Db.prototype.insert ="),
    section("function readPhoto(", "function savePhoto("),
    section("function hasOwn(", "function setup("),
  ].join("\n");
  if (/SpreadsheetApp|DriveApp|UrlFetchApp|PropertiesService|\bfetch\s*\(/.test(rules))
    throw new Error("Simulation rules must be offline");
  return rules + "\n" + readFileSync(new URL("./simulation-adapter.js", import.meta.url), "utf8");
}
