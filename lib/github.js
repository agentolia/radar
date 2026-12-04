// GitHub istemcisi: arama (REST) ve toplu depo okuma (GraphQL).
// Bağımlılık yok; Node 20'nin fetch'i kullanılır.

const API = "https://api.github.com";

export function makeClient({ token, fetchImpl = fetch } = {}) {
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "agentolia-radar",
    "x-github-api-version": "2022-11-28",
  };
  if (token) headers.authorization = `Bearer ${token}`;

  async function call(url, init = {}) {
    const res = await fetchImpl(url, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    const text = await res.text();
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (!res.ok) {
      const err = new Error(`GitHub ${res.status}: ${body.message || text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return body;
  }

  // REST arama. Dönen her depo için node_id, ad, yıldız vb.
  async function search(q, { perPage = 100, page = 1, sort = "stars" } = {}) {
    const url = `${API}/search/repositories?q=${encodeURIComponent(q)}&sort=${sort}&order=desc&per_page=${perPage}&page=${page}`;
    const body = await call(url);
    return body.items || [];
  }

  async function graphql(query, variables = {}) {
    const body = await call(`${API}/graphql`, {
      method: "POST",
      body: JSON.stringify({ query, variables }),
      headers: { "content-type": "application/json" },
    });
    // GraphQL silinmiş düğümler için hata da döndürür; veri yine kullanılır.
    if (!body.data) throw new Error(`GraphQL: ${JSON.stringify(body.errors || body).slice(0, 300)}`);
    return body.data;
  }

  const REPO_FIELDS = `
    ... on Repository {
      id nameWithOwner description url
      stargazerCount forkCount pushedAt createdAt
      isArchived isDisabled
      primaryLanguage { name }
      licenseInfo { spdxId }
      owner { ... on User { twitterUsername } ... on Organization { twitterUsername } }
    }`;

  // Kimliklere (node id) göre toplu okuma, 100'erli gruplar.
  // Silinmiş ya da erişilemeyen depo için null döner.
  async function reposByIds(ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const data = await graphql(`query($ids:[ID!]!){ nodes(ids:$ids){ ${REPO_FIELDS} } }`, { ids: chunk });
      chunk.forEach((id, k) => out.set(id, normalize(data.nodes[k])));
    }
    return out;
  }

  // En çok yorum alan açık konular: "insanlar ne istiyor?" sinyali.
  async function topIssues(fullNames, n = 3) {
    if (!fullNames.length) return {};
    const parts = fullNames.map((full, i) => {
      const [owner, name] = full.split("/");
      return `r${i}: repository(owner:${JSON.stringify(owner)}, name:${JSON.stringify(name)}) {
        issues(states:OPEN, first:${n}, orderBy:{field:COMMENTS, direction:DESC}) {
          nodes { title url comments { totalCount } }
        }
      }`;
    });
    const data = await graphql(`query{ ${parts.join("\n")} }`);
    const out = {};
    fullNames.forEach((full, i) => {
      out[full] = (data[`r${i}`]?.issues?.nodes || []).map((x) => ({
        title: x.title, url: x.url, comments: x.comments.totalCount,
      }));
    });
    return out;
  }

  // Uyarıyı GitHub'da konu (issue) olarak açar; sahibine bildirim gider.
  async function openIssue(repoFull, title, body, labels = []) {
    return call(`${API}/repos/${repoFull}/issues`, {
      method: "POST",
      body: JSON.stringify({ title, body, labels }),
      headers: { "content-type": "application/json" },
    });
  }

  return { search, graphql, reposByIds, topIssues, openIssue };
}

export function normalize(n) {
  if (!n || !n.id) return null;
  return {
    id: n.id,
    name: n.nameWithOwner,
    url: n.url,
    description: n.description || "",
    stars: n.stargazerCount,
    forks: n.forkCount,
    pushedAt: n.pushedAt,
    createdAt: n.createdAt,
    archived: Boolean(n.isArchived || n.isDisabled),
    license: n.licenseInfo?.spdxId || null,
    language: n.primaryLanguage?.name || null,
    x: n.owner?.twitterUsername || null,
  };
}
