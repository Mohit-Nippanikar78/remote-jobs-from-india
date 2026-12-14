// Rebuilds the job table in README.md from IsItRemote's public job search.
// Node 22, no dependencies. Needs SUPABASE_URL and SUPABASE_KEY (the public, read-only publishable key).
import { readFile, writeFile } from "node:fs/promises";

const REPO = "remote-jobs-from-india";
const MAX_ROWS = 150;
const POSTED_DAYS = 14;
const SITE = "https://isitremote.com";
const UTM = `utm_source=github&utm_medium=list&utm_campaign=${REPO}`;

const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;
if (!URL_ || !KEY) throw new Error("Set SUPABASE_URL and SUPABASE_KEY");

// Same as web/lib/format.ts on isitremote.com, so links land on the canonical job page.
function slugify(s, max = 70) {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}
const jobUrl = (j) => `${SITE}/job/${j.id}-${slugify(`${j.title} at ${j.company}`)}?${UTM}`;

async function search(args) {
  const res = await fetch(`${URL_}/rest/v1/rpc/search_jobs`, {
    method: "POST",
    headers: { apikey: KEY, authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ p_workplace: 3, p_sort: "new", p_posted_days: POSTED_DAYS, ...args }),
  });
  if (!res.ok) throw new Error(`search_jobs ${res.status}: ${await res.text()}`);
  return res.json();
}

// Pages through results until `want` unique (company + title) jobs are collected.
async function collect(args, want) {
  const seen = new Set();
  const out = [];
  for (let offset = 0; out.length < want && offset < 2000; offset += 100) {
    const { rows, has_more } = await search({ ...args, p_limit: 100, p_offset: offset });
    for (const j of rows) {
      const key = `${j.company}|${j.title}`.toLowerCase().replace(/\s+/g, " ").trim();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(j);
      if (out.length >= want) break;
    }
    if (!has_more) break;
  }
  return out;
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
function countryName(code) {
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}
function where(j) {
  if (j.worldwide) return "Worldwide";
  const names = (j.allowed ?? []).map(countryName);
  if (names.length === 0) return "Remote";
  return names.length > 4 ? `${names.slice(0, 4).join(", ")} +${names.length - 4} more` : names.join(", ");
}
const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").trim();
const day = (iso) => (iso ? iso.slice(0, 10) : "");

function table(jobs) {
  const lines = ["| Company | Role | Where you can work from | Posted |", "| --- | --- | --- | --- |"];
  for (const j of jobs) lines.push(`| ${cell(j.company)} | [${cell(j.title)}](${jobUrl(j)}) | ${cell(where(j))} | ${day(j.posted)} |`);
  return lines.join("\n");
}

const jobs = await collect({ p_open_to: "IN" }, MAX_ROWS);
const today = new Date().toISOString().slice(0, 10);

const body = `<!-- LIST:START -->
**${jobs.length} remote jobs you can do from India**, posted in the last ${POSTED_DAYS} days, newest first.

This list is rebuilt every day from jobs that [IsItRemote](${SITE}/?${UTM}) reads straight from company career pages, not from reposts. A job is listed here when its posting says it is open to people in India, or open worldwide. How we decide that is explained on [how it works](${SITE}/how-it-works?${UTM}).

Want filters (role, level, salary) or more than ${MAX_ROWS} jobs? See the full live board: **[remote jobs open to India](${SITE}/remote-jobs?from=IN&${UTM})**.

${table(jobs)}

_Last updated: ${today}._
<!-- LIST:END -->`;

const readme = await readFile("README.md", "utf8");
const next = readme.replace(/<!-- LIST:START -->[\s\S]*<!-- LIST:END -->/, body);
if (next === readme && !readme.includes("<!-- LIST:START -->")) throw new Error("README.md has no LIST markers");

// Skip the write when only the date changed, so the workflow does not commit an empty update.
const strip = (s) => s.replace(/_Last updated: [^_]*_/, "");
if (strip(next) !== strip(readme)) {
  await writeFile("README.md", next);
  console.log(`README.md updated: ${jobs.length} jobs`);
} else {
  console.log(`No change (${jobs.length} jobs)`);
}
