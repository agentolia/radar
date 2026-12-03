#!/usr/bin/env node
// Agentolia Radar: GitHub'da yükselenleri, kapananları ve terk edilenleri izler.
//
// Kullanım:
//   node radar/radar.js            -> otomatik (saatlik ölçüm; saati gelince günlük ve haftalık iş)
//   node radar/radar.js saatlik    -> sadece ölçüm ve uyarı
//   node radar/radar.js gunluk     -> ölçüm + günlük tablo + terk taraması
//   node radar/radar.js haftalik   -> ölçüm + haftalık rapor
//
// Ortam: GITHUB_TOKEN (zorunlu), GITHUB_REPOSITORY (uyarı konuları için),
//        RADAR_ISSUES=1 (konu aç), RADAR_STATE (durum dosyası), RADAR_NOW (test için zaman).

import { readFile, writeFile, mkdir, appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClient } from "./lib/github.js";
import { RULES, TIME, pushHist, spikes, changes, abandonScore, risers } from "./lib/detect.js";
import { alertIssue, dailyCsv, weeklyReport, isoWeek } from "./lib/report.js";
import { writeSite } from "./lib/site.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_WATCH = 3000;
const MAX_ISSUES = 5; // bir çalıştırmada en fazla bu kadar ayrı konu; fazlası tek konuda toplanır
const DAILY_HOUR = 3;   // UTC 03 = İstanbul 06
const WEEKLY_DAY = 1;   // Pazartesi
const WEEKLY_HOUR = 5;  // UTC 05 = İstanbul 08

const day = (ts) => new Date(ts).toISOString().slice(0, 10);
const daysAgo = (now, d) => day(now - d * TIME.DAY);

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, "utf8")); } catch { return fallback; }
}

export async function run({
  client,
  now = Date.now(),
  mode = "auto",
  stateFile = path.join(HERE, ".durum", "state.json"),
  outDir = path.join(HERE, "veri"),
  reportDir = path.join(HERE, "raporlar"),
  repoFull = null,
  openIssues = false,
  siteDir = null,
  log = console.log,
} = {}) {
  const hour = new Date(now).getUTCHours();
  const doDaily = mode === "gunluk" || (mode === "auto" && hour === DAILY_HOUR);
  const doWeekly = mode === "haftalik" || (mode === "auto" && new Date(now).getUTCDay() === WEEKLY_DAY && hour === WEEKLY_HOUR);

  const state = await readJson(stateFile, { watch: {}, events: [], abandoned: [], alerted: {} });
  const summary = { olculen: 0, yeni: 0, uyarilar: [], olaylar: [] };

  // 1) Keşif: yeni ve hızlı büyüyen projeleri izleme listesine al.
  const queries = [
    `created:>${daysAgo(now, 7)} stars:>30 fork:false`,
    `created:>${daysAgo(now, 30)} stars:>200 fork:false`,
  ];
  for (const q of queries) {
    const items = await client.search(q);
    for (const it of items) {
      if (!state.watch[it.node_id]) {
        state.watch[it.node_id] = { hist: [], firstSeen: now };
        summary.yeni++;
      }
    }
  }

  // Liste çok büyürse en az yıldızlı, en eski eklenenleri bırak.
  const ids = Object.keys(state.watch);
  if (ids.length > MAX_WATCH) {
    ids
      .sort((a, b) => (state.watch[a].repo?.stars ?? 0) - (state.watch[b].repo?.stars ?? 0))
      .slice(0, ids.length - MAX_WATCH)
      .forEach((id) => delete state.watch[id]);
  }

  // 2) Ölçüm: hepsini tek seferde oku.
  const fresh = await client.reposByIds(Object.keys(state.watch));
  const record = async (repo, ev) => {
    const rec = { date: day(now), name: repo.name, ...ev };
    state.events.push(rec);
    summary.olaylar.push(rec);
    await mkdir(outDir, { recursive: true });
    await appendFile(path.join(outDir, "olaylar.jsonl"), JSON.stringify(rec) + "\n");
  };

  for (const [id, cur] of fresh) {
    const entry = state.watch[id];
    if (!cur) {
      entry.missing = (entry.missing || 0) + 1;
      if (entry.missing >= RULES.missingRuns && entry.repo) {
        const ev = { kind: "silindi", text: "erişilemiyor" };
        await record(entry.repo, ev);
        summary.uyarilar.push({ repo: entry.repo, alert: ev });
        delete state.watch[id];
      }
      continue;
    }
    entry.missing = 0;
    for (const ev of changes(entry.repo, cur)) {
      const text = { arsivlendi: "arşivlendi", lisans_degisti: `lisans ${ev.from || "yok"} → ${ev.to || "yok"}`, ad_degisti: `ad ${ev.from} → ${ev.to}` }[ev.kind];
      await record(cur, { ...ev, text });
      summary.uyarilar.push({ repo: cur, alert: ev });
    }
    entry.repo = cur;
    entry.hist = pushHist(entry.hist, now, cur.stars);
    summary.olculen++;

    for (const al of spikes(entry, now)) {
      const last = state.alerted[`${id}:${al.kind}`] || 0;
      if (now - last < RULES.realertDays * TIME.DAY) continue;
      state.alerted[`${id}:${al.kind}`] = now;
      if (al.kind === "yeni_dogan") {
        entry.newbornAlerted = true;
        state.alerted[`${id}:yukselis`] = now; // aynı proje için hemen ardından ikinci uyarı gelmesin
      }
      await record(cur, { kind: al.kind, text: al.kind === "yukselis" ? `+${al.d24} / 24 saat` : `${al.days} günde ${cur.stars} yıldız` });
      summary.uyarilar.push({ repo: cur, alert: al });
    }
  }

  // Eski olayları ve uyarı hafızasını buda.
  state.events = state.events.filter((e) => Date.parse(e.date) >= now - 35 * TIME.DAY);
  for (const k of Object.keys(state.alerted)) if (now - state.alerted[k] > 30 * TIME.DAY) delete state.alerted[k];

  // 3) Uyarıları GitHub konusu olarak aç (sahibine bildirim gider).
  const open = async (iss) => {
    if (!openIssues || !repoFull) return;
    try { await client.openIssue(repoFull, iss.title, iss.body, iss.labels); }
    catch { await client.openIssue(repoFull, iss.title, iss.body); }
  };
  const all = summary.uyarilar.map(({ repo, alert }) => alertIssue(repo, alert));
  all.forEach((iss) => log(`UYARI ${iss.title}`));
  for (const iss of all.slice(0, MAX_ISSUES)) await open(iss);
  if (all.length > MAX_ISSUES) {
    const rest = all.slice(MAX_ISSUES);
    await open({
      title: `Radar: ${rest.length} uyarı daha (${day(now)})`,
      body: rest.map((i) => `- ${i.title.replace(/^Radar: /, "")}`).join("\n"),
      labels: ["radar"],
    });
  }

  // 4) Günlük: tablo ve terk taraması.
  if (doDaily) {
    await mkdir(path.join(outDir, "gunluk"), { recursive: true });
    await writeFile(path.join(outDir, "gunluk", `${day(now)}.csv`), dailyCsv(Object.values(state.watch).filter((e) => e.repo)));
    const items = await client.search(`stars:>2000 pushed:<${daysAgo(now, 365)} archived:false fork:false`);
    state.abandoned = items
      .map((it) => ({ ...it, score: abandonScore(it, now) }))
      .filter((it) => it.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 20)
      .map(({ full_name, html_url, description, stargazers_count, open_issues_count, pushed_at, score }) =>
        ({ full_name, html_url, description, stargazers_count, open_issues_count, pushed_at, score }));
    log(`Günlük: ${Object.keys(state.watch).length} proje tabloya yazıldı, ${state.abandoned.length} terk adayı.`);
  }

  // 5) Haftalık rapor.
  if (doWeekly) {
    const entries = Object.values(state.watch).filter((e) => e.repo);
    const top = risers(entries, now, 7, 10);
    let issues = {};
    try { issues = await client.topIssues(top.map((x) => x.e.repo.name)); } catch (e) { log(`Konular okunamadı: ${e.message}`); }
    const week = isoWeek(now);
    const md = weeklyReport({
      week,
      risers: top,
      issues,
      events: state.events.filter((e) => Date.parse(e.date) >= now - 7 * TIME.DAY && !["yukselis", "yeni_dogan"].includes(e.kind)),
      abandoned: state.abandoned.slice(0, 10),
      watched: entries.length,
    });
    await mkdir(reportDir, { recursive: true });
    const file = path.join(reportDir, `${week}.md`);
    await writeFile(file, md);
    log(`Haftalık rapor yazıldı: ${path.relative(process.cwd(), file)}`);
    if (openIssues && repoFull) {
      await client.openIssue(repoFull, `Radar haftalık özet · ${week}`, md).catch((e) => log(`Rapor konusu açılamadı: ${e.message}`));
    }
  }

  // 6) Herkese açık sayfa.
  if (siteDir) {
    const d = await writeSite(siteDir, state, now);
    log(`Sayfa yazıldı: ${d.rising.length} yükselen, ${d.unusual.length} olağan dışı.`);
  }

  await mkdir(path.dirname(stateFile), { recursive: true });
  await writeFile(stateFile, JSON.stringify(state));
  log(`Ölçülen ${summary.olculen}, yeni eklenen ${summary.yeni}, uyarı ${summary.uyarilar.length}.`);
  return summary;
}

// Komut satırından çalıştırıldıysa:
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.error("GITHUB_TOKEN gerekli.");
    process.exit(1);
  }
  run({
    client: makeClient({ token }),
    now: process.env.RADAR_NOW ? Date.parse(process.env.RADAR_NOW) : Date.now(),
    mode: process.argv[2] || "auto",
    stateFile: process.env.RADAR_STATE || undefined,
    repoFull: process.env.GITHUB_REPOSITORY || null,
    openIssues: process.env.RADAR_ISSUES === "1",
    siteDir: process.env.RADAR_SITE || null,
  }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
