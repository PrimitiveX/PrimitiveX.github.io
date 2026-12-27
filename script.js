const appView = document.getElementById("app-view");
const routeLinks = document.querySelectorAll("[data-route-link]");
const introSection = document.querySelector(".intro");

const routeSections = ["research", "scenario", "tutorial", "join-us"];
const ROADMAP_LAYOUT = Object.freeze({
  minViewportPx: 320,
  fallbackShellWidthPx: 980,
  fallbackCharWidthPx: 8.8,
  laneHorizontalBudgetOffsetPx: 220,
  minLaneUnits: 24,
  laneGapUnits: 3,
  minEdgePaddingPx: 64,
  minEdgePaddingUnitsFloor: 4,
  nodeWidthScale: 1.1,
  nodeWidthPaddingUnits: 1,
  minNodeUnits: 6,
});
const siteConfigPath = "site-config.json";
let dataVersion = "20260503";
const scriptElement = document.querySelector('script[src$="script.js"]');
const assetBaseUrl = scriptElement ? new URL(".", scriptElement.src) : new URL("./", window.location.href);
let homeVideoUrl = "home-posts/video/home.mp4";

let listConfig = {
  research: "research-list.json",
  tutorial: "tutorial-list.json",
};

let collectionTitles = {
  research: "Research",
  scenario: "Scenario",
  tutorial: "Tutorial",
};

const collectionData = {
  research: [],
  scenario: [],
  tutorial: [],
};

let activeTutorialTrack = "model";
let currentLang = localStorage.getItem("arm_lang") === "zh" ? "zh" : "en";
let temporarilyHoveredResearchMedia = null;
let pendingRouteScrollOverride = null;
let lastViewportScroll = { x: 0, y: 0 };
let roadmapMeasureCtx = null;
let roadmapMeasureFont = "";

let uiText = null;

function t(path) {
  const keys = path.split(".");
  let node = uiText[currentLang];
  for (const key of keys) {
    node = node?.[key];
  }
  return node;
}

function captureViewportScroll() {
  lastViewportScroll = { x: window.scrollX, y: window.scrollY };
  return lastViewportScroll;
}

function applySiteConfig(config) {
  if (!config || typeof config !== "object") {
    throw new Error("site-config.json is invalid.");
  }

  if (!config.uiText?.en || !config.uiText?.zh) {
    throw new Error("site-config.json missing uiText locales.");
  }

  if (typeof config.dataVersion === "string" && config.dataVersion.trim()) {
    dataVersion = config.dataVersion.trim();
  }

  if (config.assets?.homeVideoUrl) {
    homeVideoUrl = config.assets.homeVideoUrl;
  }

  if (config.collections?.research?.list) {
    listConfig.research = config.collections.research.list;
  }
  if (config.collections?.scenario?.list) {
    listConfig.scenario = config.collections.scenario.list;
  }
  if (config.collections?.tutorial?.list) {
    listConfig.tutorial = config.collections.tutorial.list;
  }

  if (config.collections?.research?.title) {
    collectionTitles.research = config.collections.research.title;
  }
  if (config.collections?.scenario?.title) {
    collectionTitles.scenario = config.collections.scenario.title;
  }
  if (config.collections?.tutorial?.title) {
    collectionTitles.tutorial = config.collections.tutorial.title;
  }

  uiText = config.uiText;
}

function localizeText(template, variables) {
  return Object.entries(variables).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, value),
    template
  );
}

function localizedItemValue(item, key) {
  if (currentLang === "zh") {
    const zhKey = `zh${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    if (item?.[zhKey]) {
      return item[zhKey];
    }
  }
  return item?.[key];
}

function localizedRoadmapValue(node, key) {
  if (currentLang === "zh") {
    const zhKey = `zh${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    if (node?.[zhKey]) {
      return node[zhKey];
    }
  }
  return node?.[key] || "";
}

function localizedCollectionTitle(collection) {
  if (collection === "join-us") {
    return t("tabTitles.join-us");
  }
  return t(`tabTitles.${collection}`) || collectionTitles[collection] || collection;
}

function roadmapMonthIndex(node) {
  const raw = String(node?.dateLabel || node?.timeModelLabel || "").trim();
  const ymMatch = raw.match(/(\d{4})[-/.](\d{1,2})/);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    return year * 12 + Math.max(0, Math.min(11, month - 1));
  }

  const yearMatch = raw.match(/(\d{4})/);
  if (yearMatch) {
    return Number(yearMatch[1]) * 12;
  }

  return Number.MAX_SAFE_INTEGER;
}

function roadmapNodeUnits(node) {
  const dateText = String(node?.dateLabel || node?.timeModelLabel || "").trim();
  const modelText = String(node?.modelLabel || node?.timeModelLabel || "").trim();
  const baseWidthPx = Math.max(1, measureRoadmapTextPx(modelText), measureRoadmapTextPx(dateText));
  const chWidthPx = Math.max(1, measureRoadmapTextPx("0"));
  const baseUnits = baseWidthPx / chWidthPx;
  return Math.max(
    ROADMAP_LAYOUT.minNodeUnits,
    Math.ceil(baseUnits * ROADMAP_LAYOUT.nodeWidthScale) + ROADMAP_LAYOUT.nodeWidthPaddingUnits
  );
}

function getRoadmapMeasureContext() {
  if (!roadmapMeasureCtx) {
    const canvas = document.createElement("canvas");
    roadmapMeasureCtx = canvas.getContext("2d");
  }
  return roadmapMeasureCtx;
}

function measureRoadmapTextPx(text) {
  const ctx = getRoadmapMeasureContext();
  if (!ctx) {
    return Math.max(1, [...String(text || "")].length) * ROADMAP_LAYOUT.fallbackCharWidthPx;
  }

  const bodyFont = window.getComputedStyle(document.body).font;
  if (bodyFont && bodyFont !== roadmapMeasureFont) {
    ctx.font = bodyFont;
    roadmapMeasureFont = bodyFont;
  }

  if (!roadmapMeasureFont) {
    ctx.font =
      '14px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
    roadmapMeasureFont = ctx.font;
  }

  const value = String(text || "");
  const measured = ctx.measureText(value).width;
  return measured > 0 ? measured : ROADMAP_LAYOUT.fallbackCharWidthPx;
}

function splitRoadmapIntoSnakeLanes(nodes) {
  const shellWidth = Math.max(
    ROADMAP_LAYOUT.minViewportPx,
    appView?.clientWidth || window.innerWidth || ROADMAP_LAYOUT.fallbackShellWidthPx
  );
  const charWidthPx = Math.max(1, measureRoadmapTextPx("0"), ROADMAP_LAYOUT.fallbackCharWidthPx);
  const maxUnits = Math.max(
    ROADMAP_LAYOUT.minLaneUnits,
    Math.floor((shellWidth - ROADMAP_LAYOUT.laneHorizontalBudgetOffsetPx) / charWidthPx)
  );
  const gapUnits = ROADMAP_LAYOUT.laneGapUnits;
  const minEdgePaddingUnits = Math.max(
    ROADMAP_LAYOUT.minEdgePaddingUnitsFloor,
    Math.ceil(ROADMAP_LAYOUT.minEdgePaddingPx / charWidthPx)
  );

  const lanes = [];
  let currentLane = [];
  let usedUnits = 0;

  for (const node of nodes) {
    const nodeUnits = roadmapNodeUnits(node);
    const nextUsedUnits = currentLane.length ? usedUnits + gapUnits + nodeUnits : nodeUnits;
    const remainingUnitsOnActiveEdge = maxUnits - nextUsedUnits;
    const hitsEdgeSafetyLimit = remainingUnitsOnActiveEdge < minEdgePaddingUnits;

    // The active edge (right in forward lanes, left in reverse lanes) must keep
    // a minimum breathing room from the container border; otherwise wrap.
    if (currentLane.length && (nextUsedUnits > maxUnits || hitsEdgeSafetyLimit)) {
      lanes.push(currentLane);
      currentLane = [node];
      usedUnits = nodeUnits;
      continue;
    }

    currentLane.push(node);
    usedUnits = nextUsedUnits;
  }

  if (currentLane.length) {
    lanes.push(currentLane);
  }

  return lanes;
}

function applyLocalizedShellText() {
  const logoText = document.querySelector("[data-i18n-logo]");
  if (logoText) {
    logoText.innerHTML = t("logoHtml");
  }

  const introText = document.querySelector("[data-i18n-intro]");
  if (introText) {
    introText.textContent = t("intro");
  }

  const introRepoText = document.querySelector("[data-i18n-intro-repo]");
  if (introRepoText) {
    introRepoText.innerHTML = t("introRepoHtml") || "";
  }

  const footerText = document.querySelector("[data-i18n-footer]");
  if (footerText) {
    footerText.textContent = t("footer");
  }

  const navItems = document.querySelectorAll("[data-i18n-nav]");
  for (const navItem of navItems) {
    const key = navItem.getAttribute("data-i18n-nav");
    if (!key) {
      continue;
    }
    navItem.textContent = t(`nav.${key}`);
  }

  const toggleButton = document.querySelector("[data-lang-toggle]");
  if (toggleButton) {
    toggleButton.textContent = t("langToggle");
  }

  document.documentElement.lang = currentLang === "zh" ? "zh-CN" : "en";
}

function normalizeSlug(value) {
  if (!value) {
    return "";
  }

  try {
    let normalized = String(value).trim();
    for (let i = 0; i < 3; i += 1) {
      const decoded = decodeURIComponent(normalized);
      if (decoded === normalized) {
        break;
      }
      normalized = decoded;
    }
    return normalized.trim().toLowerCase();
  } catch {
    return String(value).trim().toLowerCase();
  }
}

function normalizePath(pathname) {
  if (!pathname) {
    return "/";
  }

  let path = pathname;
  if (path.endsWith("index.html")) {
    path = path.replace(/index\.html$/, "");
  }
  if (path.length > 1 && path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  return path || "/";
}

function basePrefix(pathname) {
  const normalized = normalizePath(pathname);
  if (normalized === "/") {
    return "";
  }

  const parts = normalized.split("/").filter(Boolean);
  const tail = parts[parts.length - 1] || "";
  const preTail = parts[parts.length - 2] || "";

  if (routeSections.includes(tail)) {
    parts.pop();
  } else if (routeSections.includes(preTail)) {
    parts.pop();
    parts.pop();
  }

  return parts.length ? `/${parts.join("/")}` : "";
}

function resolveDataUrl(relativePath) {
  return new URL(relativePath, assetBaseUrl).href;
}

function addDataVersionToUrl(urlLike) {
  const resolved = new URL(urlLike, window.location.href);
  if (dataVersion) {
    resolved.searchParams.set("v", dataVersion);
  }
  return resolved.toString();
}

async function fetchJson(relativePath, options = {}) {
  const normalizedPath = String(relativePath || "").replace(/^\/+/, "");
  const base = basePrefix(window.location.pathname);
  const withVersion = options.withVersion !== false;
  const rawCandidates = [
    resolveDataUrl(normalizedPath),
    base ? `${base}/${normalizedPath}` : `./${normalizedPath}`,
    `./${normalizedPath}`,
    `/${normalizedPath}`,
  ];
  const candidates = withVersion
    ? rawCandidates.map((candidate) => addDataVersionToUrl(candidate))
    : rawCandidates;

  let lastError = null;
  for (const candidate of candidates) {
    try {
      const response = await fetch(candidate, { cache: "no-cache" });
      if (!response.ok) {
        lastError = new Error(`Failed ${candidate}: ${response.status}`);
        continue;
      }
      return response.json();
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error(`Failed to load ${relativePath}`);
}

async function loadCollection(name) {
  const listPath = listConfig[name];
  if (!listPath) {
    collectionData[name] = [];
    return;
  }

  let listData = null;
  try {
    listData = await fetchJson(listPath);
  } catch (error) {
    console.warn(`Skip ${name}: failed to load list ${listPath}.`, error);
    collectionData[name] = [];
    return;
  }
  const baseDir = listPath.slice(0, listPath.lastIndexOf("/") + 1);

  const resolvePostPath = (post) => {
    const configuredPath = String(post?.path || "").trim();
    if (configuredPath) {
      if (/^(?:https?:)?\/\//i.test(configuredPath) || configuredPath.startsWith("/")) {
        return configuredPath;
      }

      // Keep project-root style paths unchanged (for example: "research-posts/foo.json").
      if (configuredPath.startsWith(`${name}-posts/`)) {
        return configuredPath;
      }

      return `${baseDir}${configuredPath}`;
    }

    return `${baseDir}${name}-posts/${post.slug}.json`;
  };

  const postPaths = (listData.posts || []).map((post) => resolvePostPath(post));

  const postResults = await Promise.allSettled(postPaths.map((path) => fetchJson(path)));
  const posts = postResults
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);

  const failedCount = postResults.length - posts.length;
  if (failedCount > 0) {
    console.warn(`Skip ${failedCount} broken ${name} post(s) from ${listPath}.`);
  }

  collectionData[name] = posts
    .slice()
    .sort((a, b) => new Date(b.isoDate).getTime() - new Date(a.isoDate).getTime());
}

async function loadSiteConfig() {
  // site-config drives dataVersion itself; fetch it directly to avoid bootstrapping stale versions.
  const config = await fetchJson(siteConfigPath, { withVersion: false });
  applySiteConfig(config);
}

async function loadAllCollections() {
  const results = await Promise.allSettled([...Object.keys(listConfig).map((name) => loadCollection(name))]);

  for (const result of results) {
    if (result.status === "rejected") {
      console.warn("A collection loader failed and was ignored.", result.reason);
    }
  }
}

function pathForRoute(route) {
  const base = basePrefix(window.location.pathname);
  if (route.name === "home") {
    return `${base}/`;
  }
  if (route.name === "join-us") {
    return `${base}/join-us`;
  }
  if (route.name.endsWith("-detail")) {
    return `${base}/${route.collection}/${encodeURIComponent(route.slug)}`;
  }
  return `${base}/${route.name}`;
}

function routeFromPath(pathname) {
  const path = normalizePath(pathname);

  if (path.endsWith("/join-us")) {
    return { name: "join-us" };
  }

  for (const section of ["research", "scenario", "tutorial"]) {
    const detailMatch = path.match(new RegExp(`/${section}/([^/]+)$`));
    if (detailMatch) {
      return {
        name: `${section}-detail`,
        collection: section,
        slug: normalizeSlug(detailMatch[1]),
      };
    }

    if (path.endsWith(`/${section}`)) {
      return { name: section };
    }
  }

  return { name: "home" };
}

function restoreRouteFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const encodedPath = params.get("p");
  if (!encodedPath) {
    return;
  }

  let decodedPath = encodedPath;
  try {
    decodedPath = decodeURIComponent(encodedPath);
  } catch {
    decodedPath = encodedPath;
  }

  if (!decodedPath.startsWith("/")) {
    decodedPath = `/${decodedPath}`;
  }

  const base = basePrefix(window.location.pathname);
  const routePath = decodedPath === "/" ? (base || "/") : `${base}${decodedPath}`;

  const encodedSearch = params.get("q");
  const encodedHash = params.get("h");

  let searchPart = "";
  let hashPart = "";

  if (encodedSearch) {
    try {
      searchPart = decodeURIComponent(encodedSearch);
    } catch {
      searchPart = encodedSearch;
    }
    searchPart = searchPart ? `?${searchPart}` : "";
  }

  if (encodedHash) {
    try {
      hashPart = decodeURIComponent(encodedHash);
    } catch {
      hashPart = encodedHash;
    }
    hashPart = hashPart ? `#${hashPart}` : "";
  }

  window.history.replaceState(null, "", `${routePath}${searchPart}${hashPart}`);
}

function getItemBySlug(collection, slug) {
  return collectionData[collection].find((item) => normalizeSlug(item.slug) === normalizeSlug(slug)) || null;
}

function renderHomeView() {
  const resolvedHomeVideoUrl = resolveDataUrl(homeVideoUrl);
  return `
    <section class="video-section" aria-label="Lab video showcase">
      <div class="video-frame">
        <video class="hero-video" autoplay muted loop playsinline preload="metadata">
          <source src="${resolvedHomeVideoUrl}" type="video/mp4" />
        </video>
      </div>
    </section>
  `;
}

function renderEmptyCollection(title, hintPath) {
  const normalizedTitle = currentLang === "zh" ? String(title) : String(title).toLowerCase();
  const hintTitle = localizeText(t("emptyHint"), { title: normalizedTitle });
  const hintHelp = localizeText(t("emptyHelp"), { path: hintPath });
  return `
    <section class="timeline" aria-label="${title} timeline">
      <article class="timeline-item">
        <div class="timeline-content">
          <div class="timeline-head">
            <h2>${hintTitle}</h2>
          </div>
          <p>${hintHelp}</p>
        </div>
      </article>
    </section>
  `;
}

function renderResearchLikeList(collection) {
  const items = collectionData[collection];
  if (!items.length) {
    return renderEmptyCollection(localizedCollectionTitle(collection), `${collection}-posts`);
  }

  const itemsMarkup = items
    .map(
      (item) => {
        const title = localizedItemValue(item, "title");
        const dateLabel = localizedItemValue(item, "dateLabel");
        const summary = localizedItemValue(item, "summary");
        const titleClass = item.highlighted ? ' class="highlighted-title"' : '';
        const researchLinkClass = collection === "research" ? " research-timeline-link" : "";
        return `
        <article class="timeline-item">
          <a class="timeline-link${researchLinkClass}" href="${pathForRoute({ name: `${collection}-detail`, collection, slug: item.slug })}" data-route-path="${pathForRoute({ name: `${collection}-detail`, collection, slug: item.slug })}">
            <div class="timeline-content">
              <div class="timeline-head">
                <h2${titleClass}>${title}</h2>
                <time class="timeline-date" datetime="${item.isoDate}">${dateLabel}</time>
              </div>
              <p>${summary}</p>
            </div>
          </a>
        </article>
      `;
      }
    )
    .join("");

  return `<section class="timeline" aria-label="${localizedCollectionTitle(collection)} timeline">${itemsMarkup}</section>`;
}

function renderScenarioListView() {
  const items = collectionData.scenario;
  if (!items.length) {
    return renderEmptyCollection(localizedCollectionTitle("scenario"), "scenario-posts");
  }

  const itemsMarkup = items
    .map(
      (item) => {
        const title = localizedItemValue(item, "title");
        const dateLabel = localizedItemValue(item, "dateLabel");
        const summary = localizedItemValue(item, "summary");
        return `
        <article class="timeline-item scenario-item">
          <a class="timeline-link scenario-link" href="${pathForRoute({ name: "scenario-detail", collection: "scenario", slug: item.slug })}" data-route-path="${pathForRoute({ name: "scenario-detail", collection: "scenario", slug: item.slug })}">
            <div class="scenario-video-wrap" aria-hidden="true">
              <video class="scenario-thumb" muted loop playsinline preload="metadata">
                <source src="${resolveDataUrl(item.videoUrl)}" type="video/mp4" />
              </video>
            </div>
            <div class="timeline-content">
              <div class="timeline-head">
                <h2>${title}</h2>
                <time class="timeline-date" datetime="${item.isoDate}">${dateLabel}</time>
              </div>
              <p>${summary}</p>
            </div>
          </a>
        </article>
      `;
      }
    )
    .join("");

  return `<section class="timeline scenario-timeline" aria-label="${localizedCollectionTitle("scenario")} timeline">${itemsMarkup}</section>`;
}

function renderTutorialListItems(items) {
  return items
    .map(
      (item) => {
        const title = localizedItemValue(item, "title");
        const summary = localizedItemValue(item, "summary");

        if (Array.isArray(item.roadmap) && item.roadmap.length) {
          const sortedRoadmap = [...item.roadmap].sort((a, b) => {
            const monthA = roadmapMonthIndex(a);
            const monthB = roadmapMonthIndex(b);
            if (monthA !== monthB) {
              return monthA - monthB;
            }
            return String(a?.modelLabel || a?.timeModelLabel || "").localeCompare(
              String(b?.modelLabel || b?.timeModelLabel || "")
            );
          });
          const lanes = splitRoadmapIntoSnakeLanes(sortedRoadmap);

          const roadmapMarkup = lanes
            .map((laneNodes, laneIndex) => {
              const laneDirection = laneIndex % 2 === 0 ? "forward" : "reverse";
              const laneNodesMarkup = laneNodes
                .map((node) => {
                  const dateText = String(localizedRoadmapValue(node, "dateLabel") || node.timeModelLabel || "").trim();
                  const modelText = String(localizedRoadmapValue(node, "modelLabel") || node.timeModelLabel || "").trim();
                  const modelCharCount = roadmapNodeUnits(node);
                  const modelUrl = String(node.modelUrl || "").trim();
                  const colorClass = node.color === "red" ? " is-red" : "";
                  const dateMarkup = `<span class="roadmap-point-text roadmap-date">${dateText}</span>`;
                  const modelMarkup = modelUrl
                    ? `<a class="roadmap-point-link roadmap-model" href="${resolveDataUrl(modelUrl)}" target="_blank" rel="noopener noreferrer">${modelText}</a>`
                    : `<span class="roadmap-point-text roadmap-model">${modelText}</span>`;

                  return `
                    <article class="tutorial-roadmap-point${colorClass}" style="--model-ch:${modelCharCount};">
                      <div class="tutorial-roadmap-info">
                        ${dateMarkup}
                        ${modelMarkup}
                      </div>
                      <span class="tutorial-roadmap-dot" aria-hidden="true"></span>
                    </article>
                  `;
                })
                .join("");

              const connectorMarkup =
                laneIndex < lanes.length - 1
                  ? `<div class="tutorial-roadmap-turn ${laneDirection === "forward" ? "at-right" : "at-left"}" aria-hidden="true"></div>`
                  : "";

              return `
                <div class="tutorial-roadmap-lane ${laneDirection}">
                  ${laneNodesMarkup}
                </div>
                ${connectorMarkup}
              `;
            })
            .join("");

          return `
            <article class="timeline-item tutorial-item tutorial-roadmap-entry">
              <div class="timeline-head tutorial-roadmap-title">
                <h2>${title}</h2>
              </div>
              <div class="tutorial-roadmap-item">
                <div class="tutorial-roadmap" aria-label="${title} roadmap">
                  ${roadmapMarkup}
                </div>
              </div>
            </article>
          `;
        }

        return `
        <article class="timeline-item tutorial-item">
          <a class="timeline-link" href="${pathForRoute({ name: "tutorial-detail", collection: "tutorial", slug: item.slug })}" data-route-path="${pathForRoute({ name: "tutorial-detail", collection: "tutorial", slug: item.slug })}">
            <div class="timeline-content">
              <div class="timeline-head">
                <h2>${title}</h2>
              </div>
              <p>${summary}</p>
            </div>
          </a>
        </article>
      `;
      }
    )
    .join("");
}

function renderTutorialListView() {
  const allItems = collectionData.tutorial;
  if (!allItems.length) {
    return renderEmptyCollection(localizedCollectionTitle("tutorial"), "tutorial-posts");
  }

  const tracks = ["model", "data", "competition"];
  const labels = {
    model: t("tutorialTracks.model"),
    data: t("tutorialTracks.data"),
    competition: t("tutorialTracks.competition"),
  };

  const visibleItems = allItems.filter((item) => {
    const track = normalizeSlug(item.track);
    return track === activeTutorialTrack;
  });

  const itemsMarkup = visibleItems.length
    ? renderTutorialListItems(visibleItems)
    : (() => {
        const activeLabelRaw = String(labels[activeTutorialTrack] || localizedCollectionTitle("tutorial"));
        const activeLabel = currentLang === "zh" ? activeLabelRaw : activeLabelRaw.toLowerCase();
        const hintTitle = localizeText(t("emptyHint"), { title: activeLabel });
        const hintHelp = localizeText(t("emptyHelp"), { path: "tutorial-posts" });
        return `
          <article class="timeline-item tutorial-item">
            <div class="timeline-content">
              <div class="timeline-head">
                <h2>${hintTitle}</h2>
              </div>
              <p>${hintHelp}</p>
            </div>
          </article>
        `;
      })();

  const filterMarkup = tracks
    .map(
      (track) =>
        `<button class="tutorial-filter ${activeTutorialTrack === track ? "active" : ""}" type="button" data-track="${track}">${labels[track]}</button>`
    )
    .join("");

  return `
    <section class="tutorial-shell" aria-label="Tutorial list">
      <div class="tutorial-top-nav" role="tablist" aria-label="Tutorial tracks">${filterMarkup}</div>
      <section class="timeline tutorial-timeline" aria-label="Tutorial timeline">
        ${itemsMarkup}
      </section>
    </section>
  `;
}

function normalizeMediaLayout(layout, fallback = "double") {
  const raw = String(layout || "").trim().toLowerCase();
  if (raw === "single" || raw === "1" || raw === "single-column" || raw === "singlecolumn" || raw === "\u5355\u680f") {
    return "single";
  }
  if (raw === "double" || raw === "2" || raw === "double-column" || raw === "doublecolumn" || raw === "\u53cc\u680f") {
    return "double";
  }
  return fallback;
}

function normalizeVideoPreload(value, fallback = "metadata") {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "auto" || raw === "metadata" || raw === "none") {
    return raw;
  }
  return fallback;
}

function normalizeVideoSeekMode(value, fallback = "") {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "blob") {
    return "blob";
  }
  return fallback;
}

function normalizeDetailVideos(item) {
  const videos = [];
  const defaultVideoTitle = currentLang === "zh" ? "视频" : "Video";

  if (Array.isArray(item.videos)) {
    for (const [index, video] of item.videos.entries()) {
      if (typeof video === "string" && video.trim()) {
        videos.push({
          url: resolveDataUrl(video.trim()),
          poster: "",
          title: `${defaultVideoTitle} ${index + 1}`,
          caption: "",
          layout: "double",
          preload: "metadata",
          seekMode: "",
        });
        continue;
      }

      if (video && typeof video === "object" && video.url) {
        videos.push({
          url: resolveDataUrl(String(video.url)),
          poster: video.poster ? resolveDataUrl(String(video.poster)) : "",
          title: video.title ? String(video.title) : `${defaultVideoTitle} ${index + 1}`,
          caption: video.caption ? String(video.caption) : "",
          layout: normalizeMediaLayout(video.layout),
          preload: normalizeVideoPreload(video.preload),
          seekMode: normalizeVideoSeekMode(video.seekMode),
        });
      }
    }
  }

  if (!videos.length && item.videoUrl) {
    videos.push({
      url: resolveDataUrl(item.videoUrl),
      poster: item.videoPoster ? resolveDataUrl(item.videoPoster) : "",
      title: defaultVideoTitle,
      caption: "",
      layout: "single",
      preload: normalizeVideoPreload(item.videoPreload),
      seekMode: normalizeVideoSeekMode(item.videoSeekMode),
    });
  }

  return videos;
}

function normalizeDetailFigures(item) {
  const figures = [];

  if (Array.isArray(item.figures)) {
    for (const figure of item.figures) {
      if (typeof figure === "string" && figure.trim()) {
        figures.push({
          url: resolveDataUrl(figure.trim()),
          caption: "",
          layout: "double",
        });
        continue;
      }

      if (figure && typeof figure === "object" && figure.url) {
        figures.push({
          url: resolveDataUrl(String(figure.url)),
          caption: figure.caption ? String(figure.caption) : "",
          layout: normalizeMediaLayout(figure.layout),
        });
      }
    }
  }

  if (!figures.length && item.figureUrl) {
    figures.push({
      url: resolveDataUrl(item.figureUrl),
      caption: item.figureCaption || "",
      layout: "single",
    });
  }

  return figures;
}

function renderDetailMediaGallery(item, options = {}) {
  const includeFigures = options.includeFigures !== false;
  const includeVideos = options.includeVideos !== false;
  const videos = normalizeDetailVideos(item);
  const figures = normalizeDetailFigures(item);

  if ((!includeVideos || !videos.length) && (!includeFigures || !figures.length)) {
    return "";
  }

  const videosMarkup = videos
    .map((video) => {
      const posterAttr = video.poster ? `poster="${video.poster}"` : "";
      const preloadAttr = normalizeVideoPreload(video.preload);
      const seekModeAttr = video.seekMode ? `data-seek-mode="${video.seekMode}"` : "";
      const caption = [video.title, video.caption].filter(Boolean).join(" - ");
      return `
        <figure class="article-media-card article-media-video article-media-layout-${video.layout}">
          <div class="article-video-frame">
            <video class="article-video-player" controls playsinline preload="${preloadAttr}" ${seekModeAttr} ${posterAttr}>
              <source src="${video.url}" type="video/mp4" />
            </video>
          </div>
          ${caption ? `<figcaption>${caption}</figcaption>` : ""}
        </figure>
      `;
    })
    .join("");

  const figuresMarkup = figures
    .map(
      (figure) => `
        <figure class="article-media-card article-figure article-media-layout-${figure.layout}">
          <img class="article-media-expandable" src="${figure.url}" loading="lazy" tabindex="0" role="button" aria-label="${currentLang === "zh" ? "点击放大图片" : "Expand image"}" />
          ${figure.caption ? `<figcaption>${figure.caption}</figcaption>` : ""}
        </figure>
      `
    )
    .join("");

  const videoHeading = currentLang === "zh" ? "视频" : "Videos";
  const figureHeading = currentLang === "zh" ? "图片" : "Figures";

  return `
    <section class="article-media-gallery" aria-label="Media gallery">
      ${includeFigures && figures.length ? `<section class="article-media-group" aria-label="Figure group"><h2 class="article-media-heading">${figureHeading}</h2><div class="article-media-grid">${figuresMarkup}</div></section>` : ""}
      ${includeVideos && videos.length ? `<section class="article-media-group" aria-label="Video group"><h2 class="article-media-heading">${videoHeading}</h2><div class="article-media-grid">${videosMarkup}</div></section>` : ""}
    </section>
  `;
}

function renderDetailView(item, collection) {
  const detailLinkLabelKey = collection === "tutorial" ? "resource" : "paper";
  const detailLinkLabelFallback = collection === "tutorial" ? "Resource" : "Paper";
  const detailLinkLabel =
    localizedItemValue(item, collection === "tutorial" ? "resourceLabel" : "paperLabel") || detailLinkLabelFallback;
  const detailLinkUrl =
    collection === "tutorial"
      ? item.resourceUrl || item.paperUrl || "#"
      : item.paperUrl || "#";
  const detailMetaMarkup =
    detailLinkUrl && detailLinkUrl !== "#"
      ? `<p class="article-paper"><span>${t(`labels.${detailLinkLabelKey}`) || `${detailLinkLabel}:`}</span> <a href="${detailLinkUrl}" target="_blank" rel="noopener noreferrer">${detailLinkLabel}</a></p>`
      : "";
  const emailLabel = localizedItemValue(item, "emailLabel");
  const emailUrl = item.emailUrl || (emailLabel ? `mailto:${emailLabel}` : "");
  const emailMetaMarkup =
    emailLabel && emailUrl
      ? `<p class="article-email"><span>${t("labels.email")}</span> <a href="${emailUrl}">${emailLabel}</a></p>`
      : "";
  const title = localizedItemValue(item, "title");
  const dateLabel = localizedItemValue(item, "dateLabel");
  const body = localizedItemValue(item, "body") || item.body || [];
  const isScenarioDetail = collection === "scenario";

  let contentMarkup = "";

  if (Array.isArray(item.content) && item.content.length) {
    // New content array format: render each block in order
    // Group adjacent double-layout media (figure/video) into the same grid row
    let figureCounter = 0;
    let videoCounter = 0;

    const renderMediaCard = (block, equalized = false) => {
      if (block.type === "figure") {
        figureCounter++;
        const url = block.url ? resolveDataUrl(String(block.url)) : "";
        const layout = normalizeMediaLayout(block.layout);
        const caption = block.caption ? String(block.caption) : "";
        const prefix = `Figure ${figureCounter}.`;
        const fullCaption = caption ? `${prefix}  ${caption}` : prefix;
        if (!url) return "";
        const cardClass = equalized ? " article-media-equalized" : "";
        return `
          <figure class="article-media-card article-figure article-media-layout-${layout}${cardClass}">
            ${equalized ? `<div class="article-image-frame">` : ""}
              <img class="article-media-expandable" src="${url}" loading="lazy" tabindex="0" role="button" aria-label="${currentLang === "zh" ? "点击放大图片" : "Expand image"}" />
            ${equalized ? `</div>` : ""}
            <figcaption>${fullCaption}</figcaption>
          </figure>
        `;
      }
      if (block.type === "video") {
        videoCounter++;
        const url = block.url ? resolveDataUrl(String(block.url)) : "";
        const layout = normalizeMediaLayout(block.layout);
        const preloadAttr = normalizeVideoPreload(block.preload);
        const seekModeAttr = normalizeVideoSeekMode(block.seekMode);
        const seekModeDataAttr = seekModeAttr ? `data-seek-mode="${seekModeAttr}"` : "";
        const posterAttr = block.poster ? `poster="${resolveDataUrl(String(block.poster))}"` : "";
        const videoTitle = block.title ? String(block.title) : "";
        const caption = block.caption ? String(block.caption) : "";
        const prefix = `Video ${videoCounter}.`;
        const textParts = [videoTitle, caption].filter(Boolean).join(" - ");
        const fullCaption = textParts ? `${prefix}  ${textParts}` : prefix;
        if (!url) return "";
        const cardClass = equalized ? " article-media-equalized" : "";
        return `
          <figure class="article-media-card article-media-video article-media-layout-${layout}${cardClass}">
            <div class="article-video-frame">
              <video class="article-video-player" controls playsinline preload="${preloadAttr}" ${seekModeDataAttr} ${posterAttr}>
                <source src="${url}" type="video/mp4" />
              </video>
            </div>
            <figcaption>${fullCaption}</figcaption>
          </figure>
        `;
      }
      return "";
    };

    const isDoubleMedia = (block) =>
      block && (block.type === "figure" || block.type === "video") && normalizeMediaLayout(block.layout) === "double";

    let i = 0;
    while (i < item.content.length) {
      const block = item.content[i];
      if (!block || !block.type) { i++; continue; }

      if (block.type === "body") {
        const text = currentLang === "zh" && block.zhText ? block.zhText : block.text;
        if (text) {
          contentMarkup += `<div class="article-body"><p>${text}</p></div>`;
        }
        i++;
      } else if (block.type === "figure" || block.type === "video") {
        // Collect consecutive double-layout media into one grid
        if (isDoubleMedia(block)) {
          const rowBlocks = [];
          while (i < item.content.length && isDoubleMedia(item.content[i])) {
            rowBlocks.push(item.content[i]);
            i++;
          }

          for (let laneIndex = 0; laneIndex < rowBlocks.length; laneIndex += 2) {
            const lane = rowBlocks.slice(laneIndex, laneIndex + 2);
            const shouldEqualize = lane.length > 1;
            const cards = lane.map((laneBlock) => renderMediaCard(laneBlock, shouldEqualize)).join("");
            const gridClass = shouldEqualize ? "article-media-grid article-media-grid-equalized" : "article-media-grid";
            contentMarkup += `
              <section class="article-media-gallery" aria-label="Media">
                <div class="${gridClass}">${cards}</div>
              </section>
            `;
          }
        } else {
          // Single layout: render alone
          const card = renderMediaCard(block);
          if (card) {
            contentMarkup += `
              <section class="article-media-gallery" aria-label="Media">
                <div class="article-media-grid">${card}</div>
              </section>
            `;
          }
          i++;
        }
      } else {
        i++;
      }
    }
  } else {
    // Legacy format: body/videos/figures as separate keys
    const bodyMarkup = `<div class="article-body">${body.map((paragraph) => `<p>${paragraph}</p>`).join("")}</div>`;
    const figureGalleryMarkup = isScenarioDetail
      ? ""
      : renderDetailMediaGallery(item, { includeFigures: true, includeVideos: false });
    const videoGalleryMarkup = renderDetailMediaGallery(item, { includeFigures: false, includeVideos: true });

    if (isScenarioDetail) {
      contentMarkup = `${videoGalleryMarkup}${bodyMarkup}`;
    } else {
      contentMarkup = `${figureGalleryMarkup}${bodyMarkup}${videoGalleryMarkup}`;
    }
  }

  return `
    <article class="article-view" data-collection="${collection}" aria-label="${localizedCollectionTitle(collection)} article">
      <h1>${title}</h1>
      <p class="article-date"><span>${t("labels.date")}</span> ${dateLabel}</p>
      ${emailMetaMarkup}
      ${detailMetaMarkup}
      ${contentMarkup}
    </article>
  `;
}

function renderJoinUsView() {
  const splitContactLabel = (label, fallbackRole, fallbackName) => {
    const raw = String(label || "").trim();
    if (!raw) {
      return { role: fallbackRole, name: fallbackName };
    }

    if (raw.endsWith(fallbackName)) {
      const role = raw.slice(0, raw.length - fallbackName.length).trim();
      return { role: role || fallbackRole, name: fallbackName };
    }

    const idx = raw.lastIndexOf(" ");
    if (idx > 0 && idx < raw.length - 1) {
      return {
        role: raw.slice(0, idx).trim() || fallbackRole,
        name: raw.slice(idx + 1).trim() || fallbackName,
      };
    }

    return { role: fallbackRole, name: raw || fallbackName };
  };

  const joinText = t("joinUs");
  const companyText = String(joinText.company || "");
  const researchHeadEmail = joinText.researchHeadEmail || "omtcyang@gmail.com";
  const researchHeadLabel = joinText.researchHeadLabel || "Research Head Dr. Chuang YANG";
  const researchHeadParts = splitContactLabel(
    researchHeadLabel,
    currentLang === "zh" ? "研究负责人" : "Research Head",
    "Dr. Chuang YANG"
  );
  const researchHeadLink = `<span class="contact-role">${researchHeadParts.role}</span> <a class="contact-link" href="mailto:${researchHeadEmail}">${researchHeadParts.name}</a>`;
  const contactTemplate =
    joinText.contactTemplate ||
    (currentLang === "zh"
      ? "如果你想加入我们团队或有任何其他问题，请联系（{researchHead}）。"
      : "Contact me ({researchHead}) if you want to join our team or have any other questions.");
  const contactSentence = localizeText(contactTemplate, {
    researchHead: researchHeadLink,
  });

  return `
    <section class="join-us-view" aria-label="Join us">
      <p>${companyText}</p>
      ${joinText.hiring ? `<p>${joinText.hiring}</p>` : ""}
      <p>${contactSentence}</p>
    </section>
  `;
}

function setRouteTitle(route, item = null) {
  if (route.name === "home") {
    document.title = t("tabTitles.home");
    return;
  }

  if (route.name === "join-us") {
    document.title = t("tabTitles.join-us");
    return;
  }

  if (route.name.endsWith("-detail") && item) {
    document.title = localizedItemValue(item, "title");
    return;
  }

  const sectionName = t(`tabTitles.${route.name}`) || route.name;
  document.title = sectionName;
}

function bindLanguageToggle() {
  const toggleButton = document.querySelector("[data-lang-toggle]");
  if (!toggleButton || toggleButton.dataset.bound === "true") {
    return;
  }

  toggleButton.addEventListener("click", () => {
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    currentLang = currentLang === "en" ? "zh" : "en";
    localStorage.setItem("arm_lang", currentLang);
    applyRoute(routeFromPath(window.location.pathname), "replace", { preserveScroll: true });
    window.scrollTo({ top: scrollY, left: scrollX, behavior: "auto" });
  });

  toggleButton.dataset.bound = "true";
}

function bindRouteLinks() {
  for (const link of routeLinks) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const targetRoute = link.getAttribute("data-route-link") || "home";
      applyRoute({ name: targetRoute }, "push", { scrollOverride: captureViewportScroll() });
    });
  }
}

function bindFloatingControls() {
  const globalBackTopButton = document.querySelector("[data-scroll-top]");
  if (globalBackTopButton) {
    globalBackTopButton.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  const globalBackButton = document.querySelector("[data-go-back]");
  if (globalBackButton) {
    globalBackButton.addEventListener("click", () => {
      if (window.history.length > 1) {
        pendingRouteScrollOverride = captureViewportScroll();
        window.history.back();
        return;
      }
      applyRoute({ name: "home" }, "push", { scrollOverride: captureViewportScroll() });
    });
  }

  const globalHomeButton = document.querySelector("[data-go-home]");
  if (globalHomeButton) {
    globalHomeButton.addEventListener("click", () => {
      applyRoute({ name: "home" }, "push", { preserveScroll: false });
    });
  }
}

function bindViewInteractions() {
  if (appView && !appView.dataset.mediaHoverTrackingBound) {
    let pointerX = 0;
    let pointerY = 0;
    let hasPointerPosition = false;
    let hoveredMedia = null;

    const updateHoveredMedia = () => {
      if (!hasPointerPosition) {
        return;
      }
      const hit = document.elementFromPoint(pointerX, pointerY);
      const nextMedia = hit instanceof Element
        ? hit.closest(".article-view[data-collection='research'] .article-figure img, .article-view[data-collection='research'] .article-video-frame")
        : null;
      if (temporarilyHoveredResearchMedia && temporarilyHoveredResearchMedia !== nextMedia) {
        temporarilyHoveredResearchMedia.classList.remove("is-pointer-hovered");
        temporarilyHoveredResearchMedia = null;
      }
      const rootStyle = document.documentElement.style;
      rootStyle.removeProperty("cursor");
      rootStyle.cursor = nextMedia
        ? "var(--cursor-zoom)"
        : hit instanceof Element
          ? window.getComputedStyle(hit).cursor
          : "default";
      if (hoveredMedia === nextMedia) {
        return;
      }
      hoveredMedia?.classList.remove("is-pointer-hovered");
      hoveredMedia = nextMedia;
      hoveredMedia?.classList.add("is-pointer-hovered");
    };

    appView.addEventListener("pointerout", (event) => {
      const media = event.target instanceof Element
        ? event.target.closest(".article-view[data-collection='research'] .article-figure img, .article-view[data-collection='research'] .article-video-frame")
        : null;
      if (
        !(media instanceof Element) ||
        (event.relatedTarget instanceof Node && media.contains(event.relatedTarget))
      ) {
        return;
      }
      media.classList.remove("is-pointer-hovered");
      if (temporarilyHoveredResearchMedia === media) {
        temporarilyHoveredResearchMedia = null;
      }
      if (hoveredMedia === media) {
        hoveredMedia = null;
      }
      const rootStyle = document.documentElement.style;
      rootStyle.removeProperty("cursor");
      rootStyle.cursor = event.relatedTarget instanceof Element
        ? window.getComputedStyle(event.relatedTarget).cursor
        : "var(--cursor-arrow)";
    });

    window.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse") {
        return;
      }
      pointerX = event.clientX;
      pointerY = event.clientY;
      hasPointerPosition = true;
      updateHoveredMedia();
    }, { passive: true });
    window.addEventListener("scroll", updateHoveredMedia, { passive: true });
    appView.dataset.mediaHoverTrackingBound = "true";
  }

  if (appView && !appView.dataset.routePathDelegateBound) {
    appView.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }

      const researchMedia = target.closest(".article-view[data-collection='research'] .article-media-expandable, .article-view[data-collection='research'] .article-video-player");
      if (researchMedia instanceof HTMLImageElement || researchMedia instanceof HTMLVideoElement) {
        if (researchMedia instanceof HTMLVideoElement) {
          const bounds = researchMedia.getBoundingClientRect();
          if (event.clientY >= bounds.bottom - 48) {
            return;
          }
        }
        openMediaLightbox(researchMedia);
        return;
      }

      const detailLink = target.closest("[data-route-path]");
      if (!detailLink) {
        return;
      }

      event.preventDefault();
      const nextPath = detailLink.getAttribute("data-route-path");
      if (!nextPath) {
        return;
      }

      applyRoute(routeFromPath(nextPath), "push", { scrollOverride: captureViewportScroll() });
    });

    appView.addEventListener("keydown", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement) || !target.matches(".article-view[data-collection='research'] .article-media-expandable")) {
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openMediaLightbox(target);
      }
    });

    appView.dataset.routePathDelegateBound = "true";
  }

  const tutorialFilterButtons = appView.querySelectorAll("[data-track]");
  for (const button of tutorialFilterButtons) {
    button.addEventListener("click", () => {
      const track = normalizeSlug(button.getAttribute("data-track"));
      if (!track) {
        return;
      }
      activeTutorialTrack = track;
      applyRoute({ name: "tutorial" }, "replace", { scrollOverride: captureViewportScroll() });
    });
  }
}

function openMediaLightbox(media) {
  if (document.querySelector(".media-lightbox")) {
    return;
  }

  const previousOverflow = document.body.style.overflow;
  const previousScroll = { x: window.scrollX, y: window.scrollY };
  const placeholder = document.createElement("span");
  placeholder.hidden = true;
  media.parentElement.insertBefore(placeholder, media);

  const lightbox = document.createElement("div");
  lightbox.className = "media-lightbox";
  const isImage = media instanceof HTMLImageElement;
  lightbox.classList.add(isImage ? "media-lightbox--image" : "media-lightbox--video");
  lightbox.setAttribute("role", "dialog");
  lightbox.setAttribute("aria-modal", "true");
  lightbox.setAttribute("aria-label", currentLang === "zh" ? "媒体全屏预览" : "Media fullscreen preview");

  const content = document.createElement("div");
  content.className = "media-lightbox-content";
  content.appendChild(media);

  let closeButton = null;
  if (!isImage) {
    closeButton = document.createElement("button");
    closeButton.className = "media-lightbox-close";
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", currentLang === "zh" ? "关闭全屏预览" : "Close fullscreen preview");
    closeButton.textContent = "×";
    lightbox.appendChild(closeButton);
  }
  lightbox.appendChild(content);
  document.body.appendChild(lightbox);
  document.body.style.overflow = "hidden";
  if (closeButton) {
    closeButton.focus();
  }

  const closeLightbox = () => {
    if (!lightbox.isConnected) {
      return;
    }
    placeholder.parentElement.insertBefore(media, placeholder);
    placeholder.remove();
    lightbox.remove();
    document.body.style.overflow = previousOverflow;
    document.removeEventListener("keydown", handleKeydown, true);
    if (isImage) {
      media.style.transform = "";
      media.classList.remove("is-dragging");
    }
    media.focus({ preventScroll: true });
    window.scrollTo({ left: previousScroll.x, top: previousScroll.y, behavior: "auto" });
  };
  const handleKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeLightbox();
    }
  };

  if (closeButton) {
    closeButton.addEventListener("click", closeLightbox);
  }
  if (isImage) {
    let imageScale = 1;
    let offsetX = 0;
    let offsetY = 0;
    let pointerId = null;
    let pointerStartX = 0;
    let pointerStartY = 0;
    let startOffsetX = 0;
    let startOffsetY = 0;
    let isDragging = false;
    let draggedSincePointerDown = false;

    const getOffsetLimits = () => {
      const availableWidth = window.innerWidth - 48;
      const availableHeight = window.innerHeight - 48;
      const imageWidth = media.naturalWidth || media.clientWidth;
      const imageHeight = media.naturalHeight || media.clientHeight;
      const fitScale = Math.min(availableWidth / imageWidth, availableHeight / imageHeight, 1);
      return {
        x: Math.max(0, (imageWidth * fitScale * imageScale - availableWidth) / 2),
        y: Math.max(0, (imageHeight * fitScale * imageScale - availableHeight) / 2),
      };
    };

    media.draggable = false;
    media.addEventListener("pointerdown", (event) => {
      draggedSincePointerDown = false;
      if (event.button !== 0 || imageScale <= 1) {
        return;
      }
      pointerId = event.pointerId;
      pointerStartX = event.clientX;
      pointerStartY = event.clientY;
      startOffsetX = offsetX;
      startOffsetY = offsetY;
      isDragging = false;
      media.setPointerCapture(pointerId);
    });
    media.addEventListener("pointermove", (event) => {
      if (event.pointerId !== pointerId || (event.buttons & 1) !== 1) {
        return;
      }
      const deltaX = event.clientX - pointerStartX;
      const deltaY = event.clientY - pointerStartY;
      if (!isDragging && Math.hypot(deltaX, deltaY) < 4) {
        return;
      }

      isDragging = true;
      const limits = getOffsetLimits();
      offsetX = Math.max(-limits.x, Math.min(limits.x, startOffsetX + deltaX));
      offsetY = Math.max(-limits.y, Math.min(limits.y, startOffsetY + deltaY));
      media.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${imageScale})`;
      media.classList.add("is-dragging");
    });
    const finishDragging = (event) => {
      if (event.pointerId !== pointerId) {
        return;
      }
      draggedSincePointerDown = isDragging;
      pointerId = null;
      isDragging = false;
      media.classList.remove("is-dragging");
    };
    media.addEventListener("pointerup", finishDragging);
    media.addEventListener("pointercancel", finishDragging);
    media.addEventListener("click", (event) => {
      if (draggedSincePointerDown) {
        event.preventDefault();
        event.stopPropagation();
        draggedSincePointerDown = false;
        return;
      }
      closeLightbox();
      temporarilyHoveredResearchMedia = media;
      media.classList.add("is-pointer-hovered");
    });
    lightbox.addEventListener("wheel", (event) => {
      event.preventDefault();
      imageScale = Math.min(5, Math.max(1, imageScale + (event.deltaY < 0 ? 0.25 : -0.25)));
      if (imageScale === 1) {
        offsetX = 0;
        offsetY = 0;
      } else {
        const limits = getOffsetLimits();
        offsetX = Math.max(-limits.x, Math.min(limits.x, offsetX));
        offsetY = Math.max(-limits.y, Math.min(limits.y, offsetY));
      }
      media.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${imageScale})`;
      lightbox.classList.toggle("media-lightbox--zoomed", imageScale > 1);
    }, { passive: false });
  }
  document.addEventListener("keydown", handleKeydown, true);
}

function cleanupBlobSeekVideos() {
  if (!appView) {
    return;
  }

  const blobVideos = appView.querySelectorAll("video.article-video-player[data-seek-blob-url]");
  for (const video of blobVideos) {
    const blobUrl = video.dataset.seekBlobUrl;
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      delete video.dataset.seekBlobUrl;
    }
  }
}

function bindBlobSeekVideos() {
  if (!appView) {
    return;
  }

  const blobSeekVideos = appView.querySelectorAll('video.article-video-player[data-seek-mode="blob"]');
  for (const video of blobSeekVideos) {
    if (video.dataset.seekReady === "true" || video.dataset.seekLoading === "true") {
      continue;
    }

    const source = video.querySelector("source");
    const sourceUrl = source?.src || video.currentSrc || "";
    if (!sourceUrl) {
      continue;
    }

    video.dataset.seekLoading = "true";

    fetch(sourceUrl)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Video fetch failed: ${response.status}`);
        }
        return response.blob();
      })
      .then((blob) => {
        if (!video.isConnected) {
          return;
        }
        const blobUrl = URL.createObjectURL(blob);
        video.src = blobUrl;
        video.dataset.seekBlobUrl = blobUrl;
        video.dataset.seekReady = "true";
        video.load();
      })
      .catch(() => {
        if (video.isConnected) {
          delete video.dataset.seekLoading;
        }
      });
  }
}

function updateNavActive(route) {
  const activeRouteName = route.name.endsWith("-detail") ? route.collection : route.name;

  for (const link of routeLinks) {
    const targetRoute = link.getAttribute("data-route-link");
    link.classList.toggle("active", targetRoute === activeRouteName);
    link.setAttribute("href", pathForRoute({ name: targetRoute }));
  }
}

function renderRoute(route) {
  let nextMarkup = "";
  let detailItem = null;

  if (route.name === "home") {
    nextMarkup = renderHomeView();
  } else if (route.name === "research") {
    nextMarkup = renderResearchLikeList("research");
  } else if (route.name === "scenario") {
    nextMarkup = renderScenarioListView();
  } else if (route.name === "tutorial") {
    nextMarkup = renderTutorialListView();
  } else if (route.name === "join-us") {
    nextMarkup = renderJoinUsView();
  } else if (route.name.endsWith("-detail")) {
    const item = getItemBySlug(route.collection, route.slug);
    if (!item) {
      route = { name: route.collection };
      if (route.name === "scenario") {
        nextMarkup = renderScenarioListView();
      } else if (route.name === "tutorial") {
        nextMarkup = renderTutorialListView();
      } else {
        nextMarkup = renderResearchLikeList(route.name);
      }
    } else {
      detailItem = item;
      nextMarkup = renderDetailView(item, route.collection);
    }
  } else {
    route = { name: "home" };
    nextMarkup = renderHomeView();
  }

  return { route, nextMarkup, detailItem };
}

function restoreViewportScroll(left, top) {
  window.scrollTo({ top, left, behavior: "auto" });
  requestAnimationFrame(() => {
    window.scrollTo({ top, left, behavior: "auto" });
  });
  lastViewportScroll = { x: left, y: top };
}

function restoreViewportScrollForRoute(routeName, left, top) {
  restoreViewportScroll(left, top);
  if (routeName === "home") {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo({ top, left, behavior: "auto" });
      });
    });
  }
}

function applyRoute(route, mode = "replace", options = {}) {
  if (!appView) {
    return;
  }

  const { preserveScroll = true, scrollOverride = null } = options;
  const scrollX = preserveScroll ? (scrollOverride?.x ?? lastViewportScroll.x ?? window.scrollX) : 0;
  const scrollY = preserveScroll ? (scrollOverride?.y ?? lastViewportScroll.y ?? window.scrollY) : 0;

  applyLocalizedShellText();

  const rendered = renderRoute(route);
  cleanupBlobSeekVideos();
  appView.innerHTML = rendered.nextMarkup;

  if (introSection) {
    introSection.hidden = rendered.route.name !== "home";
  }

  setRouteTitle(rendered.route, rendered.detailItem);
  updateNavActive(rendered.route);
  bindViewInteractions();
  bindBlobSeekVideos();

  const targetPath = pathForRoute(rendered.route);
  if (mode === "push" && window.location.pathname !== targetPath) {
    window.history.pushState({ route: rendered.route }, "", targetPath);
  }

  restoreViewportScrollForRoute(rendered.route.name, scrollX, scrollY);
}

window.addEventListener("popstate", () => {
  const scrollOverride = pendingRouteScrollOverride || captureViewportScroll();
  pendingRouteScrollOverride = null;
  applyRoute(routeFromPath(window.location.pathname), "replace", { scrollOverride });
});

async function startApp() {
  if (!appView) {
    return;
  }

  window.addEventListener("scroll", captureViewportScroll, { passive: true });
  captureViewportScroll();

  if ("scrollRestoration" in window.history) {
    window.history.scrollRestoration = "manual";
  }

  restoreRouteFromQuery();

  let loadError = null;

  try {
    await loadSiteConfig();
    await loadAllCollections();
  } catch (error) {
    loadError = error;
  }

  if (loadError) {
    if (introSection) {
      introSection.hidden = true;
    }
    const titleText = currentLang === "zh" ? "数据加载失败" : "Data Load Error";
    const bodyText =
      currentLang === "zh"
        ? "无法加载所需的 JSON 配置或内容，请检查 site-config.json 与列表 JSON 文件。"
        : "Could not load required JSON configuration/content. Check site-config.json and list JSON files.";
    appView.innerHTML =
      `<section class="join-us-view"><h1>${titleText}</h1><p>${bodyText}</p></section>`;
    return;
  }

  bindRouteLinks();
  bindLanguageToggle();
  bindFloatingControls();
  applyLocalizedShellText();

  applyRoute(routeFromPath(window.location.pathname));
}

startApp();
