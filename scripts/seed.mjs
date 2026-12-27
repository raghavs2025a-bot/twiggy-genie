// Run: node --env-file=.env.local scripts/seed.mjs   (needs: npm i pg)
import fs from "node:fs";
import pg from "pg";

const read = (f) => fs.readFileSync(f, "utf8");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query(read("db/schema.sql"));

for (const table of ["restaurants", "dishes"]) { // restaurants first: dishes reference them
  await db.query(
    `insert into ${table} select * from json_populate_recordset(null::${table}, $1)
     on conflict (id) do nothing`,
    [read(`data/${table}.json`)]
  );
  const { rows } = await db.query(`select count(*) from ${table}`);
  console.log(table, rows[0].count);
}
await db.end();
