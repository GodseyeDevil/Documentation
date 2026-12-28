/**
 * FORGE Documentation Platform - Dynamic Core Engine
 * Handles System Theme Sync, Tree State Persistence & Active Navigation
 */

initThemeManager();

document.addEventListener("DOMContentLoaded", () => {
  initThemeToggleUI();
  initExplorerTabs();
  initTreeNavigation();
  highlightActivePage();
  initBrandLogoAnimation();
});

/* ==========================================================================
   0. Index-Only System Detection & Persistent 2-Option (Light / Dark) Switcher
   ========================================================================== */
const THEME_STORAGE_KEY = "forge_theme_state";
const THEME_WINDOW_PREFIX = "forge_theme:";

function isIndexPage() {
  return document.documentElement.getAttribute("data-theme-page") === "index";
}

function getSystemTheme() {
  if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

function parseThemeRecord(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (data && (data.theme === "light" || data.theme === "dark")) {
      return {
        theme: data.theme,
        sys: data.sys === "light" || data.sys === "dark" ? data.sys : null,
        ts: typeof data.ts === "number" ? data.ts : 0
      };
    }
  } catch (e) {}
  return null;
}

function readStoredThemeState() {
  let lsRecord = null;
  let wnRecord = null;

  try {
    lsRecord = parseThemeRecord(localStorage.getItem(THEME_STORAGE_KEY));
  } catch (e) {}

  try {
    if (window.name && window.name.indexOf(THEME_WINDOW_PREFIX) === 0) {
      wnRecord = parseThemeRecord(window.name.slice(THEME_WINDOW_PREFIX.length));
    }
  } catch (e) {}

  if (lsRecord && wnRecord) {
    return wnRecord.ts > lsRecord.ts ? wnRecord : lsRecord;
  }
  return wnRecord || lsRecord;
}

function saveThemeState(theme, sys) {
  const payload = JSON.stringify({ theme, sys: sys || null, ts: Date.now() });
  try {
    localStorage.setItem(THEME_STORAGE_KEY, payload);
  } catch (e) {}
  try {
    window.name = THEME_WINDOW_PREFIX + payload;
  } catch (e) {}
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  updateThemeSwitchUI(theme);
}

function initThemeManager() {
  const stored = readStoredThemeState();

  if (isIndexPage()) {
    const sys = getSystemTheme();
    let effective = sys;

    if (stored && (!stored.sys || stored.sys === sys)) {
      effective = stored.theme;
    }

    saveThemeState(effective, sys);
    applyTheme(effective);

    // Only index.html listens for OS/system light-dark setting changes
    if (window.matchMedia) {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
      const handleSystemChange = () => {
        const nextSys = getSystemTheme();
        saveThemeState(nextSys, nextSys);
        applyTheme(nextSys);
      };

      if (typeof mediaQuery.addEventListener === "function") {
        mediaQuery.addEventListener("change", handleSystemChange);
      } else if (typeof mediaQuery.addListener === "function") {
        mediaQuery.addListener(handleSystemChange);
      }
    }
  } else {
    // Subpages strictly follow the current index theme setting without OS auto-detection
    const effective = stored ? stored.theme : "dark";
    applyTheme(effective);
  }
}

const THEME_ICONS = {
  dark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
  </svg>`,
  light: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4"/>
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
  </svg>`
};

function updateThemeSwitchUI(activeTheme) {
  const btn = document.getElementById("themeToggleBtn");
  if (!btn) return;

  const isLight = activeTheme === "light";
  btn.setAttribute("data-current-theme", isLight ? "light" : "dark");
  btn.setAttribute(
    "aria-label",
    isLight ? "Current theme: light. Switch to dark theme" : "Current theme: dark. Switch to light theme"
  );
  btn.title = isLight ? "Light theme (click for dark)" : "Dark theme (click for light)";
  btn.innerHTML = isLight ? THEME_ICONS.light : THEME_ICONS.dark;
}

function initThemeToggleUI() {
  const navInner = document.querySelector("#navbar .nav-inner");
  if (!navInner || document.getElementById("themeToggleBtn")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "themeToggleBtn";
  btn.className = "theme-toggle-btn";
  navInner.appendChild(btn);

  const stored = readStoredThemeState();
  const currentTheme = document.documentElement.getAttribute("data-theme") || (stored ? stored.theme : "dark");
  updateThemeSwitchUI(currentTheme);

  btn.addEventListener("click", () => {
    const active = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    const next = active === "dark" ? "light" : "dark";

    const existing = readStoredThemeState();
    const sysRef = isIndexPage() ? getSystemTheme() : (existing ? existing.sys : null);
    saveThemeState(next, sysRef);
    applyTheme(next);
  });
}

/* ==========================================================================
   1. Explorer Tabs (List / Playground)
   ========================================================================== */
function initExplorerTabs() {
  const tabButtons = document.querySelectorAll(".explorer-tab[data-explorer-tab]");
  const listPanel = document.getElementById("documentationTree");
  const playgroundPanel = document.getElementById("playgroundGrid");
  if (tabButtons.length === 0 || !listPanel || !playgroundPanel) return;

  function setTab(tabName) {
    const isPlayground = tabName === "playground";
    listPanel.hidden = isPlayground;
    playgroundPanel.hidden = !isPlayground;

    tabButtons.forEach((btn) => {
      const active = btn.getAttribute("data-explorer-tab") === tabName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });

    if (isPlayground) {
      document.dispatchEvent(new CustomEvent("forge:playground-opened"));
    }
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      setTab(btn.getAttribute("data-explorer-tab"));
    });
  });

  if (window.location.hash === "#playground") {
    setTab("playground");
  }
}

/* ==========================================================================
   2. Documentation Tree Navigation & State Persistence
   ========================================================================== */
function initTreeNavigation() {
  const tree = document.getElementById("documentationTree");
  if (!tree) return;

  const storageKey = "forge_tree_expanded_nodes";
  let expandedSet = new Set();

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      expandedSet = new Set(JSON.parse(saved));
    }
  } catch (e) {
    console.warn("Storage access restricted", e);
  }

  const toggleButtons = tree.querySelectorAll(".tree-toggle");

  toggleButtons.forEach((button, index) => {
    const children = button.nextElementSibling;
    if (!children || !children.classList.contains("tree-children")) return;

    // Identify node by label or fallback to index
    const labelSpan = button.querySelector("span:not(.tree-arrow):not(.folder-icon)");
    const nodeId = labelSpan ? labelSpan.textContent.trim() : `node_${index}`;

    // Restore state if saved previously
    if (expandedSet.has(nodeId)) {
      button.setAttribute("aria-expanded", "true");
      children.hidden = false;
    }

    // Toggle event
    button.addEventListener("click", () => {
      const isExpanded = button.getAttribute("aria-expanded") === "true";
      const nextState = !isExpanded;

      button.setAttribute("aria-expanded", String(nextState));
      children.hidden = !nextState;

      if (nextState) {
        expandedSet.add(nodeId);
      } else {
        expandedSet.delete(nodeId);
      }

      try {
        localStorage.setItem(storageKey, JSON.stringify([...expandedSet]));
      } catch (e) {}
    });
  });

  // Global Expand All / Collapse All controls
  const expandAllBtn = document.getElementById("btnExpandAll");
  const collapseAllBtn = document.getElementById("btnCollapseAll");

  if (expandAllBtn) {
    expandAllBtn.addEventListener("click", () => {
      toggleButtons.forEach((button) => {
        const children = button.nextElementSibling;
        if (children && children.classList.contains("tree-children")) {
          button.setAttribute("aria-expanded", "true");
          children.hidden = false;
        }
      });
    });
  }

  if (collapseAllBtn) {
    collapseAllBtn.addEventListener("click", () => {
      toggleButtons.forEach((button) => {
        const children = button.nextElementSibling;
        if (children && children.classList.contains("tree-children")) {
          button.setAttribute("aria-expanded", "false");
          children.hidden = true;
        }
      });
    });
  }
}

/* ==========================================================================
   2. Active Page Highlighting & Breadcrumbs
   ========================================================================== */
function highlightActivePage() {
  const currentPath = window.location.pathname.replace(/\/$/, "");
  const links = document.querySelectorAll(".documentation-tree a");

  links.forEach((link) => {
    const href = link.getAttribute("href");
    if (!href || href === "#") return;

    // Check match
    if (window.location.href.includes(href) || currentPath.endsWith(href.replace("./", ""))) {
      const parentLi = link.closest(".tree-file");
      if (parentLi) {
        parentLi.classList.add("active");
        let parentBranch = parentLi.closest(".tree-children");
        while (parentBranch) {
          parentBranch.hidden = false;
          const toggle = parentBranch.previousElementSibling;
          if (toggle && toggle.classList.contains("tree-toggle")) {
            toggle.setAttribute("aria-expanded", "true");
          }
          const grand = parentBranch.closest(".tree-node");
          parentBranch = grand ? grand.parentElement.closest(".tree-children") : null;
        }
      }
    }
  });
}

/* ==========================================================================
   3. Forge Brand Logo Clockwork Escapement (45-degree tick every 10 seconds)
   ========================================================================== */
function initBrandLogoAnimation() {
  const brandLogos = document.querySelectorAll(".brand-link img, #navbar a img");
  brandLogos.forEach((img) => {
    if (img.parentElement && !img.parentElement.classList.contains("logo-spinner")) {
      const spinner = document.createElement("span");
      spinner.className = "logo-spinner";
      img.parentNode.insertBefore(spinner, img);
      spinner.appendChild(img);
    }
  });

  const spinners = document.querySelectorAll(".logo-spinner");
  if (spinners.length === 0) return;

  let currentAngle = 0;

  // Discrete mechanical tick of 45 degrees clockwise once every 10 seconds
  setInterval(() => {
    currentAngle += 45;
    spinners.forEach((spinner) => {
      spinner.style.transform = `rotate(${currentAngle}deg)`;
    });
  }, 10000);
}
