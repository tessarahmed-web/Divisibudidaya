import { readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, rm, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function localDatabase(filename = ".sites-preview.sqlite") {
  const database = new DatabaseSync(filename);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("CREATE TABLE IF NOT EXISTS _local_migrations (name TEXT PRIMARY KEY)");
  const migrationDir = new URL("../drizzle/", import.meta.url);
  const applied = database.prepare("SELECT name FROM _local_migrations WHERE name = ?");
  const mark = database.prepare("INSERT INTO _local_migrations (name) VALUES (?)");
  const alreadyHadRegistry = database.prepare("SELECT name FROM sqlite_master WHERE name = 'farmers'").get();
  if (alreadyHadRegistry && !applied.get("0000_registry.sql")) mark.run("0000_registry.sql");
  for (const name of readdirSync(migrationDir).filter((name) => name.endsWith(".sql")).sort()) {
    if (applied.get(name)) continue;
    database.exec("BEGIN");
    try {
      database.exec(readFileSync(new URL(name, migrationDir), "utf8"));
      mark.run(name);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      database.close();
      throw error;
    }
  }

  function prepare(query, bindings = []) {
    const statement = database.prepare(query);
    return {
      bind: (...values) => prepare(query, values),
      first(columnName) {
        const row = statement.get(...bindings);
        return columnName === undefined ? row ?? null : row?.[columnName] ?? null;
      },
      all() {
        return { success: true, results: statement.all(...bindings) };
      },
      run() {
        const result = statement.run(...bindings);
        return { success: true, meta: { changes: Number(result.changes) } };
      },
    };
  }

  return {
    prepare,
    batch(statements) {
      database.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.all());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => database.close(),
  };
}

export function localBucket(directory = ".sites-runtime/photos") {
  const path = (key) => join(directory, "object-" + encodeURIComponent(key));

  return {
    async put(key, value, options = {}) {
      await mkdir(directory, { recursive: true });
      const filename = path(key);
      const temporary = filename + "." + crypto.randomUUID();
      const metadata = Buffer.from(JSON.stringify(options.httpMetadata ?? {}) + "\n");
      try {
        const bytes = Buffer.from(await new Response(value).arrayBuffer());
        await writeFile(temporary, Buffer.concat([metadata, bytes]));
        await rename(temporary, filename);
      } finally {
        await rm(temporary, { force: true });
      }
    },
    async get(key) {
      let value;
      try {
        value = await readFile(path(key));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      const boundary = value.indexOf(10);
      const httpMetadata = JSON.parse(value.subarray(0, boundary).toString());
      const body = value.subarray(boundary + 1);
      return {
        body,
        size: body.length,
        httpMetadata,
        writeHttpMetadata(headers) {
          if (httpMetadata.contentType) headers.set("Content-Type", httpMetadata.contentType);
        },
      };
    },
    async delete(key) {
      await Promise.all([key].flat().map((item) => rm(path(item), { force: true })));
    },
  };
}
