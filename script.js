/**
 * FORGE Documentation Platform - Dynamic Core Engine
 * Handles Tree State Persistence & Active Navigation
 */

document.addEventListener("DOMContentLoaded", () => {
  initTreeNavigation();
  highlightActivePage();
});

/* ==========================================================================
   1. Documentation Tree Navigation & State Persistence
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
