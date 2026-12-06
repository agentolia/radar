// Radarın gözleri: saf fonksiyonlar, ağ yok. Hepsi test edilebilir.

const HOUR = 3600e3;
const DAY = 24 * HOUR;

// Eşikler. Değiştirmek için burası yeterli.
export const RULES = {
  spikeMin: 150,        // 24 saatte en az bu kadar yıldız
  spikeFactor: 3,       // önceki günlük ortalamanın en az bu katı
  spikeFloor: 20,       // ortalama çok küçükse bu taban kullanılır
  spikeNoBase: 300,     // geçmişi olmayan projede eşik
  newbornDays: 7,       // "yeni doğan" penceresi
  newbornStars: 1000,   // yeni doğan için uyarı eşiği
  realertDays: 3,       // aynı proje için tekrar uyarmadan önce bekle
  missingRuns: 3,       // "silindi" demeden önce kaç ölçüm boyunca bulunamamalı
  histDays: 8,          // saklanan saatlik geçmiş
  minObservedHours: 20, // radar bir projeyi en az bu kadar izlemeden uyarmaz
  minForkRatio: 0.02,   // çatal/yıldız oranı bunun altındaysa yıldızlar şüpheli
  minForks: 3,
  lureForkRatio: 0.05,  // yem adı taşıyan depolarda daha sıkı oran
};

// Bedava, kırık ya da çıkmamış bir şeyi vaat eden adlar. Tek başına suç değil;
// sadece hızlı yıldızla birleşince daha sıkı bakılır.
const LURE = /\b(free|crack(ed)?|keygen|activat(or|ion)|license[-_ ]?key|unlocked|full[-_ ]?version|premium|pro[-_ ]?20\d\d|port|leak(ed)?|mod[-_ ]?menu|cheat|hack|unlimited|giveaway)\b|gta[-_ ]?(6|vi)/i;
export function lureName(repo) {
  return LURE.test(`${repo.name || ""} ${repo.description || ""}`.replace(/[\/_.-]/g, " "));
}

// Sahte yıldız süzgeci (kaba): çok yıldız ama neredeyse hiç çatal yoksa şüphelidir.
export function suspicious(repo) {
  const ratio = lureName(repo) ? RULES.lureForkRatio : RULES.minForkRatio;
  return repo.forks < Math.max(RULES.minForks, repo.stars * ratio);
}

// Geçmişte "at" anındaki ölçüm. GitHub zamanlanmış görevleri bazen saatlerce
// geciktirdiği ya da atladığı için "at"tan en fazla üç saat sonraki ölçüm de kabul edilir.
export function starsAt(hist, at, tolerance = 3 * HOUR) {
  let best = null;
  for (const [t, s] of hist) {
    if (t <= at + tolerance) best = s;
    else break;
  }
  return best;
}

export function delta(hist, now, span) {
  if (!hist?.length) return null;
  const cur = hist[hist.length - 1][1];
  const then = starsAt(hist, now - span);
  return then == null ? null : cur - then;
}

// Saatlik geçmişe yeni ölçümü ekle, eskiyi buda.
export function pushHist(hist = [], now, stars) {
  const out = hist.filter(([t]) => t >= now - RULES.histDays * DAY);
  const last = out[out.length - 1];
  if (last && now - last[0] < 50 * 60e3) out[out.length - 1] = [now, stars];
  else out.push([now, stars]);
  return out;
}

// Göz: ani yükseliş ve hızlı doğan projeler.
export function spikes(entry, now) {
  const alerts = [];
  // İlk görüşte uyarma: büyümenin sürdüğünü kendi ölçümümüzle görelim.
  if (now - (entry.firstSeen ?? now) < RULES.minObservedHours * HOUR) return alerts;
  if (suspicious(entry.repo)) return alerts;
  const d24 = delta(entry.hist, now, DAY);
  if (d24 != null && d24 >= RULES.spikeMin) {
    const s24 = starsAt(entry.hist, now - DAY);
    const s7 = starsAt(entry.hist, now - 7 * DAY);
    const base = s24 != null && s7 != null ? (s24 - s7) / 6 : null;
    const ok = base == null
      ? d24 >= RULES.spikeNoBase
      : d24 >= RULES.spikeFactor * Math.max(base, RULES.spikeFloor);
    if (ok) alerts.push({ kind: "yukselis", d24, base });
  }
  const age = now - Date.parse(entry.repo.createdAt);
  if (age <= RULES.newbornDays * DAY && entry.repo.stars >= RULES.newbornStars && !entry.newbornAlerted) {
    // Aynı proje için tek uyarı: yeni doğan uyarısı yükselişi de anlatır.
    return [{ kind: "yeni_dogan", days: Math.max(1, Math.round(age / DAY)) }];
  }
  return alerts;
}

// Göz 1: kapanma, lisans değişikliği, ad değişikliği, silinme.
export function changes(prev, cur) {
  const ev = [];
  if (!prev) return ev;
  if (!prev.archived && cur.archived) ev.push({ kind: "arsivlendi" });
  if (prev.license !== cur.license && (prev.license || cur.license)) {
    ev.push({ kind: "lisans_degisti", from: prev.license, to: cur.license });
  }
  if (prev.name !== cur.name) ev.push({ kind: "ad_degisti", from: prev.name, to: cur.name });
  return ev;
}

// Taşınmış proje: açıklaması geliştirmenin başka bir depoya geçtiğini söylüyor.
// Bunlar terk edilmiş sayılmaz (örnek: vuejs/vue, "For Vue 3, go to github.com/vuejs/core").
const MOVED = /\b(moved|migrated|relocated|superseded|deprecated in favou?r|new home|has moved|now lives|no longer (?:maintained|developed) here)\b|\b(?:go to|see|visit|use)\s+(?:https?:\/\/)?github\.com\//i;
export function movedElsewhere(description) {
  return MOVED.test(String(description || ""));
}

// Göz 2: terk edilmiş ama hâlâ ilgi gören proje puanı.
// Yıldız çok, son kod güncellemesi eski, açık konu çok: devralma fırsatı.
export function abandonScore(item, now) {
  if (movedElsewhere(item.description)) return 0;
  const idleDays = (now - Date.parse(item.pushed_at)) / DAY;
  if (idleDays < 180) return 0;
  const demand = Math.log10(1 + (item.open_issues_count || 0));
  return Math.round(Math.log10(1 + item.stargazers_count) * (1 + demand) * Math.min(idleDays / 365, 3) * 100) / 100;
}

// Son "days" gün içinde en çok yıldız kazananlar.
export function risers(entries, now, days = 7, n = 10) {
  return entries
    .map((e) => ({ e, d: delta(e.hist, now, days * DAY) }))
    .filter((x) => x.d != null && x.d > 0)
    .sort((a, b) => b.d - a.d)
    .slice(0, n);
}

export const TIME = { HOUR, DAY };
