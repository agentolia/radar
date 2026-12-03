// Türkçe metinler: uyarı konuları, günlük tablo, haftalık rapor.

const n = (x) => (x == null ? "?" : Number(x).toLocaleString("tr-TR"));
const line = (r) => `[${r.name}](${r.url})${r.language ? ` · ${r.language}` : ""} · ⭐ ${n(r.stars)}`;
const desc = (r) => (r.description ? `> ${r.description.replace(/\s+/g, " ").slice(0, 200)}` : "");

export function alertIssue(repo, alert) {
  if (alert.kind === "yukselis") {
    const base = alert.base == null ? "önceki veri yok" : `önceki günlük ortalama ~${n(Math.round(alert.base))}`;
    return {
      title: `Radar: ${repo.name} hızla yükseliyor (+${n(alert.d24)} / 24 saat)`,
      body: [
        `**Ne oldu:** Son 24 saatte ${n(alert.d24)} yıldız aldı (${base}).`,
        "",
        line(repo),
        desc(repo),
        "",
        "**Bakılacak:** Bu yönde ne eksik? Projenin en çok konuşulan açık konuları ve benzer projeler.",
      ].join("\n"),
      labels: ["radar", "yukselis"],
    };
  }
  if (alert.kind === "yeni_dogan") {
    return {
      title: `Radar: ${repo.name} ${alert.days} günde ${n(repo.stars)} yıldıza ulaştı`,
      body: [
        `**Ne oldu:** ${alert.days} günlük bir proje ${n(repo.stars)} yıldızı geçti.`,
        "",
        line(repo),
        desc(repo),
        "",
        "**Bakılacak:** Erken dönemde etrafında eklenti, Türkçe destek ya da kolay kurulum eksik mi?",
      ].join("\n"),
      labels: ["radar", "yeni-dogan"],
    };
  }
  const what = {
    arsivlendi: "arşivlendi (geliştirme durdu)",
    lisans_degisti: `lisansı değişti: ${alert.from || "yok"} → ${alert.to || "yok"}`,
    ad_degisti: `adı değişti: ${alert.from} → ${alert.to}`,
    silindi: "artık erişilemiyor (silinmiş ya da gizlenmiş olabilir)",
  }[alert.kind];
  return {
    title: `Radar: ${repo.name} ${what}`,
    body: [
      `**Ne oldu:** ${repo.name} ${what}.`,
      "",
      line(repo),
      desc(repo),
      "",
      "**Neden önemli:** Kullanıcıları ortada kalabilir. Devralma, çatallama ya da alternatif fırsatı olabilir.",
    ].join("\n"),
    labels: ["radar", "kapanma-lisans"],
  };
}

export function dailyCsv(entries) {
  const esc = (s) => (s == null ? "" : /[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
  const rows = entries
    .map((e) => e.repo)
    .sort((a, b) => b.stars - a.stars)
    .map((r) => [r.name, r.stars, r.forks, r.pushedAt, r.archived ? 1 : 0, r.license, r.language].map(esc).join(","));
  return ["depo,yildiz,catal,son_kod,arsiv,lisans,dil", ...rows].join("\n") + "\n";
}

export function weeklyReport({ week, risers, issues, events, abandoned, watched }) {
  const out = [`# Radar haftalık özet · ${week}`, "", `İzlenen proje sayısı: ${n(watched)}.`, ""];

  out.push("## 1. En hızlı yükselenler (7 gün)", "");
  if (!risers.length) out.push("Henüz yeterli geçmiş yok. İlk hafta dolunca bu bölüm dolacak.", "");
  risers.forEach(({ e, d }, i) => {
    out.push(`${i + 1}. ${line(e.repo)} · **+${n(d)}**`);
    if (e.repo.description) out.push(`   ${desc(e.repo)}`);
    const top = issues[e.repo.name] || [];
    if (top.length) {
      out.push("   En çok konuşulan açık konular (talep sinyali):");
      top.forEach((t) => out.push(`   - [${t.title}](${t.url}) · ${n(t.comments)} yorum`));
    }
    out.push("");
  });

  out.push("## 2. Kapanma, lisans ve ad değişiklikleri", "");
  if (!events.length) out.push("Bu hafta yok.", "");
  events.forEach((x) => out.push(`- ${x.date} · ${x.name}: ${x.text}`));
  if (events.length) out.push("");

  out.push("## 3. Terk edilmiş ama ilgi gören projeler (devralma adayları)", "");
  if (!abandoned.length) out.push("Bu hafta tarama yapılmadı.", "");
  abandoned.forEach((a, i) => {
    out.push(`${i + 1}. [${a.full_name}](${a.html_url}) · ⭐ ${n(a.stargazers_count)} · açık konu ${n(a.open_issues_count)} · son kod ${a.pushed_at.slice(0, 10)}`);
  });
  if (abandoned.length) out.push("");

  out.push(
    "## 4. Boşluk notu",
    "",
    "Bu bölüm otomatik değildir. Yukarıdaki sinyallere bakılarak doldurulur: **Yön şu. Bu yönde yapılmayan şu. Bunu yaparsak ilk biz oluruz.**",
    "",
  );
  return out.join("\n");
}

// ISO hafta etiketi: 2026-W49
export function isoWeek(ts) {
  const d = new Date(ts);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - firstThursday) / 864e5 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
