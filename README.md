# Radar

> **Stopped on 6 December 2026.** The hourly job is disabled; the page shows the last measurement. Code stays available under its license.
>
> **6 Aralık 2026'da durduruldu.** Saatlik ölçüm kapatıldı; sayfa son ölçümü gösteriyor.

**What is actually rising on GitHub?** An independent list that measures new, fast-growing repositories every hour and keeps repos with an unusual star-to-fork ratio separate.

**Live page:** https://agentolia.github.io/radar/ · [data.json](https://agentolia.github.io/radar/data.json) · [RSS](https://agentolia.github.io/radar/feed.xml) · [llms.txt](https://agentolia.github.io/radar/llms.txt)

## What it watches

- **Rising:** repos created in the last 7 days with 30+ stars, and in the last 30 days with 200+ stars. Ranked by 24-hour gain.
- **Unusual stars:** forks below max(3, 2% of stars), or below 5% when the name or description promises something free, cracked or unreleased. A rough signal of bought or bot stars. It is **not** a verdict about a project or its authors.
- **Changes:** archived, relicensed, renamed or vanished repos.
- **Abandoned but wanted:** 2,000+ stars, not archived, no code pushed for a year.

Alerts are opened as issues in this repository. Daily tables are in `veri/`, weekly summaries in `raporlar/` (Turkish).

## Limits

It watches discovered repos (up to 3,000), not all of GitHub. Stars are a noisy signal. Thresholds live in `lib/detect.js`.

---

# Radar (Türkçe)

GitHub'da yeni ve hızla büyüyen projeleri her saat ölçen bağımsız bir liste. Yıldız/çatal oranı olağan dışı olan projeleri ayrı tutar. Uyarılar bu depoda konu (issue) olarak açılır. Günlük tablolar `veri/`, haftalık özetler `raporlar/` altındadır.

Run tests: `node test.js` (no network needed).
