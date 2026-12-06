// Ağsız testler: sahte GitHub istemcisiyle radarın gözlerini dener.
// Çalıştır: node radar/test.js
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { run } from "./radar.js";
import { abandonScore, pushHist, delta, spikes, suspicious, movedElsewhere, TIME } from "./lib/detect.js";
import { isoWeek } from "./lib/report.js";

const T0 = Date.parse("2026-12-01T10:00:00Z");

function fakeClient(world) {
  const issues = [];
  return {
    issues,
    async search(q) {
      if (q.startsWith("stars:>2000 pushed:<")) return world.abandoned;
      return Object.values(world.repos).filter((r) => !r.gone).map((r) => ({ node_id: r.id }));
    },
    async reposByIds(ids) {
      return new Map(ids.map((id) => {
        const r = world.repos[id];
        return [id, !r || r.gone ? null : { ...r }];
      }));
    },
    async topIssues(names) {
      return Object.fromEntries(names.map((n) => [n, [{ title: `${n} için Türkçe destek`, url: "https://x/1", comments: 42 }]]));
    },
    async openIssue(repo, title, body) { issues.push({ repo, title, body }); },
  };
}

const repo = (id, name, stars, extra = {}) => ({
  id, name, url: `https://github.com/${name}`, description: `${name} açıklaması`,
  stars, forks: 100, pushedAt: "2026-11-30T00:00:00Z", createdAt: "2026-10-01T00:00:00Z",
  archived: false, license: "MIT", language: "TypeScript", ...extra,
});

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

await test("yardımcılar: geçmiş, fark, hafta, terk puanı", async () => {
  let h = [];
  h = pushHist(h, T0, 10);
  h = pushHist(h, T0 + 10 * 60e3, 12); // 50 dakikadan kısa: üzerine yazar
  assert.equal(h.length, 1);
  h = pushHist(h, T0 + TIME.DAY, 50);
  assert.equal(delta(h, T0 + TIME.DAY, TIME.DAY), 38);
  assert.equal(isoWeek(Date.parse("2026-12-03T12:00:00Z")), "2026-W49");
  const now = Date.parse("2026-12-03T00:00:00Z");
  assert.equal(abandonScore({ pushed_at: "2026-11-01T00:00:00Z", stargazers_count: 9000, open_issues_count: 300 }, now), 0);
  assert.ok(abandonScore({ pushed_at: "2024-01-01T00:00:00Z", stargazers_count: 9000, open_issues_count: 300 }, now) > 0);
  // Taşınmış projeler terk edilmiş sayılmaz.
  assert.ok(movedElsewhere("This is the repo for Vue 2. For Vue 3, go to https://github.com/vuejs/core"));
  assert.ok(movedElsewhere("This project has moved to a new organization"));
  assert.ok(!movedElsewhere("A fast JSON parser that moves data efficiently"));
  assert.equal(abandonScore({ pushed_at: "2024-01-01T00:00:00Z", stargazers_count: 200000, open_issues_count: 300, description: "For Vue 3, go to https://github.com/vuejs/core" }, now), 0);
});

await test("süzgeç: ilk görüşte ve şüpheli yıldızda uyarı yok", async () => {
  const now = Date.parse("2026-12-03T00:00:00Z");
  const baby = { id: "X", name: "a/b", stars: 5000, forks: 200, createdAt: "2026-12-01T00:00:00Z" };
  assert.deepEqual(spikes({ repo: baby, hist: [[now, 5000]], firstSeen: now }, now), [], "ilk görüşte sessiz");
  assert.equal(spikes({ repo: baby, hist: [[now - TIME.DAY, 4000], [now, 5000]], firstSeen: now - TIME.DAY }, now)[0].kind, "yeni_dogan");
  const fake = { ...baby, forks: 2 };
  assert.ok(suspicious(fake));
  // Yem adı: %3 çatal normalde geçer, "free ... api" adıyla olağan dışı sayılır.
  assert.ok(!suspicious({ name: "a/normal-tool", description: "", stars: 1000, forks: 30 }));
  assert.ok(suspicious({ name: "x/mit-institute-free-ai-api", description: "", stars: 1000, forks: 30 }));
  assert.ok(suspicious({ name: "y/Gta6-port", description: "", stars: 320, forks: 10 }));
  assert.ok(!suspicious({ name: "erkamyaman/rust-anything", description: "Port any app to Rust", stars: 14131, forks: 1192 }));
  assert.deepEqual(spikes({ repo: fake, hist: [[now - TIME.DAY, 4000], [now, 5000]], firstSeen: now - TIME.DAY }, now), []);
});

await test("radar: yükseliş, yeni doğan, arşiv, lisans, silinme ve haftalık rapor", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-"));
  const opts = {
    stateFile: path.join(dir, "state.json"),
    outDir: path.join(dir, "veri"),
    reportDir: path.join(dir, "raporlar"),
    repoFull: "agentolia/agentolia",
    openIssues: true,
    log: () => {},
  };
  const world = {
    repos: {
      A: repo("A", "acme/sakin", 1000),
      B: repo("B", "acme/roket", 500),
      C: repo("C", "acme/kapanan", 3000),
      D: repo("D", "acme/kaybolan", 800),
      E: repo("E", "yeni/bebek", 200, { createdAt: "2026-11-29T00:00:00Z" }),
    },
    abandoned: [
      { full_name: "eski/proje", html_url: "https://github.com/eski/proje", stargazers_count: 12000, open_issues_count: 400, pushed_at: "2024-06-01T00:00:00Z" },
    ],
  };
  const client = fakeClient(world);

  // 6 gün sakin büyüme: günde +10.
  for (let d = 0; d < 7; d++) {
    world.repos.A.stars += 10;
    world.repos.B.stars += 10;
    world.repos.C.stars += 5;
    world.repos.E.stars += 50;
    await run({ ...opts, client, now: T0 + d * TIME.DAY, mode: "saatlik" });
  }
  assert.equal(client.issues.length, 0, "sakin dönemde uyarı olmamalı");

  // 7. gün: B patlıyor, E bin yıldızı geçiyor, C arşivleniyor ve lisans değişiyor, D kayboluyor.
  world.repos.B.stars += 900;
  world.repos.E.stars = 1500;
  world.repos.E.createdAt = new Date(T0 + 2 * TIME.DAY).toISOString();
  world.repos.C.archived = true;
  world.repos.C.license = "BUSL-1.1";
  world.repos.D.gone = true;
  const now7 = T0 + 7 * TIME.DAY;
  let s = await run({ ...opts, client, now: now7, mode: "saatlik" });
  const kinds = s.uyarilar.map((u) => `${u.repo.name}:${u.alert.kind}`).sort();
  assert.deepEqual(kinds, ["acme/kapanan:arsivlendi", "acme/kapanan:lisans_degisti", "acme/roket:yukselis", "yeni/bebek:yeni_dogan"]);
  assert.ok(client.issues.some((i) => i.title.includes("acme/roket hızla yükseliyor")));

  // Aynı uyarı hemen tekrar etmez; D üç ölçüm sonra "silindi" olur.
  s = await run({ ...opts, client, now: now7 + TIME.HOUR, mode: "saatlik" });
  assert.ok(!s.uyarilar.some((u) => u.alert.kind === "yukselis"));
  s = await run({ ...opts, client, now: now7 + 2 * TIME.HOUR, mode: "saatlik" });
  assert.ok(s.uyarilar.some((u) => u.repo.name === "acme/kaybolan" && u.alert.kind === "silindi"));

  // Günlük tablo ve terk taraması, ardından haftalık rapor.
  await run({ ...opts, client, now: now7 + 3 * TIME.HOUR, mode: "gunluk" });
  const days = await readdir(path.join(dir, "veri", "gunluk"));
  assert.equal(days.length, 1);
  const csv = await readFile(path.join(dir, "veri", "gunluk", days[0]), "utf8");
  assert.match(csv, /^depo,yildiz,catal,son_kod,arsiv,lisans,dil\n/);
  assert.match(csv, /acme\/kapanan,\d+,100,[^,]+,1,BUSL-1.1/);

  await run({ ...opts, client, now: now7 + 4 * TIME.HOUR, mode: "haftalik" });
  const reports = await readdir(path.join(dir, "raporlar"));
  const md = await readFile(path.join(dir, "raporlar", reports[0]), "utf8");
  assert.match(md, /## 1\. En hızlı yükselenler/);
  assert.match(md, /1\. \[yeni\/bebek\][^\n]*\+1\.250/, "en çok kazanan birinci olmalı");
  assert.match(md, /2\. \[acme\/roket\][^\n]*\+960/);
  assert.match(md, /acme\/roket için Türkçe destek/);
  assert.match(md, /acme\/kapanan: lisans MIT → BUSL-1.1/);
  assert.match(md, /eski\/proje/);
  // Herkese açık sayfa: kaçış, olağan dışı ayrımı, makine okunur veri.
  world.repos.A.description = "<script>alert(1)</script>";
  world.repos.F = repo("F", "sahte/yildiz", 5000, { forks: 2, createdAt: new Date(now7).toISOString() });
  await run({ ...opts, client, now: now7 + 5 * TIME.HOUR, mode: "saatlik", siteDir: path.join(dir, "site") });
  const html = await readFile(path.join(dir, "site", "index.html"), "utf8");
  assert.ok(!html.includes("<script>alert(1)"), "açıklama kaçışlanmalı");
  assert.ok(html.includes("&lt;script&gt;"));
  const data = JSON.parse(await readFile(path.join(dir, "site", "data.json"), "utf8"));
  assert.ok(data.unusual.some((r) => r.name === "sahte/yildiz"));
  assert.ok(!data.rising.some((r) => r.name === "sahte/yildiz"));
  assert.ok(!data.rising.some((r) => r.name === "acme/kapanan"), "arşivlenen yükselenlerde olmamalı");
  assert.ok(data.changes.some((c) => c.name === "acme/kapanan"));
  assert.match(await readFile(path.join(dir, "site", "feed.xml"), "utf8"), /<rss version="2.0">/);

  const log = await readFile(path.join(dir, "veri", "olaylar.jsonl"), "utf8");
  assert.ok(log.trim().split("\n").length >= 5);
});

console.log(`\n${passed} test geçti.`);
