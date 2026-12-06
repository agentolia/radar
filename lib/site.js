// Herkese açık sayfa: index.html (TR/EN), data.json (ajanlar ve programlar için),
// feed.xml (RSS okuyucular için) ve llms.txt (yapay zekâ ajanları için).

import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { delta, suspicious, TIME } from "./detect.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const short = (s, n = 140) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s; };
const num = (x) => (x == null ? "–" : Number(x).toLocaleString("en-US"));
const SITE = "https://agentolia.github.io/radar/";

export function buildData(state, now) {
  const entries = Object.values(state.watch).filter((e) => e.repo && !e.repo.archived);
  const rows = entries.map((e) => {
    const r = e.repo;
    const ageDays = Math.max(1, (now - Date.parse(r.createdAt)) / TIME.DAY);
    return {
      name: r.name, url: r.url, x: r.x || null, description: r.description, language: r.language, license: r.license,
      stars: r.stars, forks: r.forks, created: r.createdAt.slice(0, 10),
      age_days: Math.round(ageDays),
      stars_per_day: Math.round(r.stars / ageDays),
      gained_24h: delta(e.hist, now, TIME.DAY),
      gained_7d: delta(e.hist, now, 7 * TIME.DAY),
      unusual: suspicious(r),
    };
  });
  const byPace = (a, b) => (b.gained_24h ?? b.stars_per_day) - (a.gained_24h ?? a.stars_per_day);
  const changes = state.events
    .filter((x) => ["arsivlendi", "lisans_degisti", "ad_degisti", "silindi"].includes(x.kind))
    .slice(-30)
    .reverse();
  return {
    generated_at: new Date(now).toISOString(),
    watched: entries.length,
    rising: rows.filter((r) => !r.unusual).sort(byPace).slice(0, 30),
    unusual: rows.filter((r) => r.unusual).sort(byPace).slice(0, 15),
    changes,
    abandoned: (state.abandoned || []).slice(0, 15).map((a) => ({
      name: a.full_name, url: a.html_url, stars: a.stargazers_count, open_issues: a.open_issues_count, last_push: a.pushed_at.slice(0, 10),
    })),
    method: {
      discovery: "Repos created in the last 7 days with 30+ stars and in the last 30 days with 200+ stars, refreshed hourly.",
      unusual: "Forks below max(3, 2% of stars), or below 5% when the name or description promises something free, cracked or unreleased. A rough signal of bought or bot stars. Not a verdict about the project or its authors.",
      abandoned: "2,000+ stars, not archived, no code pushed for over a year.",
    },
  };
}

const T = {
  tr: {
    title: "Radar · GitHub'da gerçekten ne yükseliyor?",
    lead: "GitHub'da yeni ve hızla büyüyen projeleri her saat ölçen bağımsız bir liste. Farkı: yıldızları olağan dışı görünen projeleri ayrı tutar.",
    updated: "Son güncelleme", watched: "izlenen proje",
    rising: "Yükselenler", risingNote: "24 saatlik kazanım ya da (yeni projelerde) günlük ortalama hıza göre.",
    unusual: "Olağan dışı yıldız/çatal oranı", unusualNote: "Çok yıldız, çok az çatal. Satın alınmış ya da bot yıldız işareti olabilir; kesin bir yargı değildir.",
    changes: "Kapanan, lisansı ya da adı değişen", none: "Şimdilik yok.",
    abandoned: "Terk edilmiş ama hâlâ aranan", abandonedNote: "2.000+ yıldız, bir yıldır kod güncellenmemiş. Devralma ya da alternatif fırsatı.",
    cols: ["Proje", "Dil", "Yıldız", "24 saat", "Gün/yıldız", "Yaş"],
    acols: ["Proje", "Yıldız", "Açık konu", "Son kod"],
    how: "Nasıl çalışır", howText: "Her saat GitHub'da son 7 günde açılıp 30'dan fazla, son 30 günde açılıp 200'den fazla yıldız alan projeler bulunur ve ölçülür. Çatal sayısı yıldızın %2'sinden azsa (adı bedava, kırık ya da çıkmamış bir şey vaat ediyorsa %5'inden azsa) proje “olağan dışı” bölümüne alınır. Veri: ",
    agents: "Programlar ve yapay zekâ ajanları için", other: "English",
  },
  en: {
    title: "Radar · What is actually rising on GitHub?",
    lead: "An independent list that measures new, fast-growing GitHub repos every hour. The difference: repos with unusual-looking stars are kept separate.",
    updated: "Last updated", watched: "repos watched",
    rising: "Rising", risingNote: "Ranked by 24-hour gain, or by average daily pace for brand-new repos.",
    unusual: "Unusual star-to-fork ratio", unusualNote: "Many stars, very few forks. Can indicate bought or bot stars; not a verdict.",
    changes: "Archived, relicensed or renamed", none: "None yet.",
    abandoned: "Abandoned but still wanted", abandonedNote: "2,000+ stars, no code pushed for a year. A chance to take over or build the alternative.",
    cols: ["Repo", "Lang", "Stars", "24h", "Stars/day", "Age"],
    acols: ["Repo", "Stars", "Open issues", "Last push"],
    how: "How it works", howText: "Every hour, repos created in the last 7 days with 30+ stars and in the last 30 days with 200+ stars are found and measured. If forks are below 2% of stars (5% when the name promises something free, cracked or unreleased), the repo goes to the “unusual” section. Data: ",
    agents: "For programs and AI agents", other: "Türkçe",
  },
};

function table(rows, t) {
  if (!rows.length) return `<p class="muted">${t.none}</p>`;
  return `<table><thead><tr>${t.cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `
<tr><td><a href="${esc(r.url)}">${esc(r.name)}</a><div class="d">${esc(short(r.description))}</div></td>
<td>${esc(r.language || "")}</td><td class="n">${num(r.stars)}</td><td class="n">${r.gained_24h == null ? "–" : "+" + num(r.gained_24h)}</td>
<td class="n">${num(r.stars_per_day)}</td><td class="n">${r.age_days}</td></tr>`).join("")}</tbody></table>`;
}

function section(lang, data) {
  const t = T[lang];
  const ch = data.changes.length
    ? `<ul>${data.changes.map((c) => `<li>${esc(c.date)} · <b>${esc(c.name)}</b>: ${esc(c.text)}</li>`).join("")}</ul>`
    : `<p class="muted">${t.none}</p>`;
  const ab = data.abandoned.length
    ? `<table><thead><tr>${t.acols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${data.abandoned.map((a) => `
<tr><td><a href="${esc(a.url)}">${esc(a.name)}</a></td><td class="n">${num(a.stars)}</td><td class="n">${num(a.open_issues)}</td><td>${esc(a.last_push)}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">${t.none}</p>`;
  return `<section lang="${lang}" id="${lang}"${lang === "en" ? " hidden" : ""}>
<header><h1>${t.title}</h1><p style="border:1px solid #c9a227;padding:8px 10px;border-radius:6px"><strong>${lang === "tr" ? "Bu proje 6 Aralık 2026'da durduruldu. Aşağıdaki veriler o günün son ölçümüdür, güncellenmiyor." : "This project was stopped on 6 December 2026. The data below is the last measurement from that day and is no longer updated."}</strong></p><p>${t.lead}</p>
<p class="muted">${t.updated}: ${esc(data.generated_at.replace("T", " ").slice(0, 16))} UTC · ${num(data.watched)} ${t.watched} · <a href="#" data-to="${lang === "tr" ? "en" : "tr"}">${t.other}</a></p></header>
<h2>${t.rising}</h2><p class="muted">${t.risingNote}</p>${table(data.rising, t)}
<h2>${t.unusual}</h2><p class="muted">${t.unusualNote}</p>${table(data.unusual, t)}
<h2>${t.changes}</h2>${ch}
<h2>${t.abandoned}</h2><p class="muted">${t.abandonedNote}</p>${ab}
<h2>${t.how}</h2><p>${t.howText}<a href="data.json">data.json</a> · <a href="feed.xml">RSS</a> · <a href="llms.txt">llms.txt</a> · <a href="https://x.com/agentoliaradar">X @agentoliaradar</a>.</p>
</section>`;
}

export function buildHtml(data) {
  return `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Radar · GitHub</title>
<meta name="description" content="${esc(T.en.lead)}">
<link rel="alternate" type="application/rss+xml" title="Radar" href="feed.xml">
<style>
:root{--fg:#1d1d1f;--mu:#6b6b70;--bg:#fbfaf7;--ln:#e6e3dc;--ac:#b4532a}
@media(prefers-color-scheme:dark){:root{--fg:#ecebe8;--mu:#9b9a96;--bg:#161615;--ln:#2c2b29;--ac:#e08a5f}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
section{max-width:960px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:26px;margin:8px 0}h2{font-size:18px;margin:32px 0 4px}
a{color:var(--ac)}.muted{color:var(--mu);font-size:13px}
table{width:100%;border-collapse:collapse;margin-top:8px;font-size:14px}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--ln);vertical-align:top}
th{font-size:12px;color:var(--mu);font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.d{color:var(--mu);font-size:12px}
@media(max-width:640px){th:nth-child(2),td:nth-child(2),th:nth-child(6),td:nth-child(6){display:none}}
</style></head><body>
${section("tr", data)}
${section("en", data)}
<script>
document.addEventListener("click",function(e){var a=e.target.closest("a[data-to]");if(!a)return;e.preventDefault();
document.getElementById("tr").hidden=a.dataset.to!=="tr";document.getElementById("en").hidden=a.dataset.to!=="en";
document.documentElement.lang=a.dataset.to;window.scrollTo(0,0);});
if((navigator.language||"").slice(0,2)!=="tr"){document.getElementById("tr").hidden=true;document.getElementById("en").hidden=false;document.documentElement.lang="en";}
</script>
</body></html>
`;
}

export function buildFeed(state, now) {
  const items = state.events.slice(-40).reverse();
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel>
<title>Radar · GitHub</title><link>${SITE}</link>
<description>Rising, unusual, archived and relicensed GitHub repos, measured hourly.</description>
<lastBuildDate>${new Date(now).toUTCString()}</lastBuildDate>
${items.map((x) => `<item><title>${esc(`${x.name}: ${x.text}`)}</title><link>https://github.com/${esc(x.name)}</link><guid isPermaLink="false">${esc(`${x.date}-${x.name}-${x.kind}`)}</guid><pubDate>${new Date(x.date).toUTCString()}</pubDate></item>`).join("\n")}
</channel></rss>
`;
}

const LLMS = `# Radar (agentolia)

> Independent hourly measurement of new, fast-rising GitHub repositories, with repos that have an unusual star-to-fork ratio kept separate.

- [data.json](${SITE}data.json): rising repos, unusual star patterns, archived/relicensed/renamed repos, abandoned-but-wanted repos. Updated hourly.
- [feed.xml](${SITE}feed.xml): RSS of changes.

Fields in data.json: name, url, stars, forks, gained_24h, gained_7d, stars_per_day, age_days, unusual (boolean). "unusual" is a rough heuristic (forks below max(3, 2% of stars), or 5% for names promising free/cracked/unreleased software), not a verdict about a project.
`;

export async function writeSite(dir, state, now) {
  await mkdir(dir, { recursive: true });
  const data = buildData(state, now);
  await writeFile(path.join(dir, "index.html"), buildHtml(data));
  await writeFile(path.join(dir, "data.json"), JSON.stringify(data, null, 1));
  await writeFile(path.join(dir, "feed.xml"), buildFeed(state, now));
  await writeFile(path.join(dir, "llms.txt"), LLMS);
  await writeFile(path.join(dir, ".nojekyll"), "");
  return data;
}
