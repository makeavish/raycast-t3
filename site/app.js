(() => {
  "use strict";

  const INSTALL_COMMAND =
    "git clone --branch v0.1.0 --depth 1 https://github.com/saphid/threadshuttle.git && cd threadshuttle && npm ci && npm run install:local";

  const PRESETS = [
    {
      id: "opus-api",
      title: "Opus · Backend API (Local Mac)",
      subtitle: "studio-mac · acme-api · worktree",
      badge: "Local",
      environment: "studio-mac (Local Desktop)",
      project: "acme-api",
      model: "Claude Opus · high effort",
      ceiling: "approval-required",
      workspace: "Git worktree from origin/main",
      target: "t3code://threads/thr_api_01",
      defaultPrompt: "Audit auth token refresh race under concurrent WebSocket reconnects"
    },
    {
      id: "neon-docs",
      title: "Neon · Docs & Tests (Local Mac)",
      subtitle: "studio-mac · acme-web · worktree",
      badge: "Local",
      environment: "studio-mac (Local Desktop)",
      project: "acme-web",
      model: "Gemini Neon · medium effort",
      ceiling: "approval-required",
      workspace: "Git worktree from origin/main",
      target: "t3code://threads/thr_docs_02",
      defaultPrompt: "Add keyboard navigation tests and update docs for preset hotkeys"
    },
    {
      id: "plan-buildbox",
      title: "Plan Mode · Build Box (Linked)",
      subtitle: "build-box · runner-core · read-only",
      badge: "Linked",
      environment: "build-box (Linked via studio-mac)",
      project: "runner-core",
      model: "Claude Opus · Plan Mode",
      ceiling: "read-only",
      workspace: "Read-only architecture plan (no edits)",
      target: "t3code://threads/thr_plan_03",
      defaultPrompt: "Design incremental cache invalidation for Linux ARM64 build workers"
    },
    {
      id: "quick-scratch",
      title: "Quick Fix · Scratch",
      subtitle: "studio-mac · Scratch · ephemeral",
      badge: "Scratch",
      environment: "studio-mac (Local Desktop)",
      project: "Scratch (no repo)",
      model: "Claude Haiku · fast",
      ceiling: "approval-required",
      workspace: "Ephemeral scratch workspace",
      target: "t3code://threads/thr_fix_04",
      defaultPrompt: "Convert this JSON schema diff into a concise migration checklist"
    }
  ];

  const THREADS = [
    {
      id: "thr_91",
      title: "Fix Keychain origin isolation on mode switch",
      status: "active",
      statusLabel: "Active",
      environment: "studio-mac",
      project: "acme-api",
      model: "Claude Opus",
      branch: "fix/keychain-origin",
      updated: "2m ago",
      target: "t3code://threads/thr_91",
      summary: "Waiting for your approval on 2 file edits in auth-store.ts."
    },
    {
      id: "thr_84",
      title: "Benchmark ARM64 container cold-start latency",
      status: "pinned",
      statusLabel: "Pinned",
      environment: "build-box",
      project: "runner-core",
      model: "Gemini Neon",
      branch: "perf/cold-start",
      updated: "18m ago",
      target: "t3code://threads/thr_84",
      summary: "Collected p50/p95 timings across 40 cold boots; ready for summary."
    },
    {
      id: "thr_79",
      title: "Draft release notes for v0.1.0 tag",
      status: "active",
      statusLabel: "Active",
      environment: "studio-mac",
      project: "acme-web",
      model: "Claude Haiku",
      branch: "chore/release-010",
      updated: "34m ago",
      target: "t3code://threads/thr_79",
      summary: "Asked a clarifying question: include prototype migration checklist?"
    },
    {
      id: "thr_62",
      title: "Nightly backup integrity verification script",
      status: "snoozed",
      statusLabel: "Snoozed",
      environment: "homelab-01",
      project: "infra-scripts",
      model: "Gemini Neon",
      branch: "ops/verify-zstd",
      updated: "Yesterday",
      target: "t3code://threads/thr_62",
      summary: "Snoozed until tomorrow 09:00; last dry-run passed all checksums."
    },
    {
      id: "thr_55",
      title: "Trim WebSocket payload size for thread lists",
      status: "pinned",
      statusLabel: "Pinned",
      environment: "build-box",
      project: "acme-api",
      model: "Claude Opus",
      branch: "perf/ws-list-budget",
      updated: "2d ago",
      target: "t3code://threads/thr_55",
      summary: "Reduced serialized snapshot bytes by 42% on 200-thread fixtures."
    }
  ];

  // Theme toggle
  const initTheme = () => {
    const root = document.documentElement;
    const toggle = document.getElementById("theme-toggle");
    const label = document.getElementById("theme-toggle-label");
    if (!toggle) return;

    const getStoredTheme = () => {
      try {
        const value = window.localStorage.getItem("ts-theme");
        return value === "light" || value === "dark" ? value : null;
      } catch {
        return null;
      }
    };

    const getEffectiveTheme = () => {
      const explicit = root.getAttribute("data-theme");
      if (explicit === "light" || explicit === "dark") return explicit;
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
    };

    const syncButton = () => {
      const active = getEffectiveTheme();
      const next = active === "dark" ? "light" : "dark";
      toggle.setAttribute("aria-pressed", String(active === "light"));
      toggle.setAttribute("aria-label", `Switch to ${next} theme`);
      if (label) {
        label.textContent = active === "dark" ? "Light" : "Dark";
      }
    };

    const stored = getStoredTheme();
    if (stored) {
      root.setAttribute("data-theme", stored);
    }
    syncButton();

    toggle.addEventListener("click", () => {
      const next = getEffectiveTheme() === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try {
        window.localStorage.setItem("ts-theme", next);
      } catch {
        // Ignore storage errors in private browsing.
      }
      syncButton();
    });
  };

  // Copy install command
  const initCopyCommand = () => {
    const btn = document.getElementById("copy-install-btn");
    const status = document.getElementById("copy-install-status");
    const codeEl = document.getElementById("install-command-code");
    if (!btn) return;

    let resetTimer = null;

    const setCopiedState = (ok) => {
      btn.textContent = ok ? "Copied" : "Copy failed";
      if (status) {
        status.textContent = ok
          ? "Install command copied to clipboard."
          : "Select the command text to copy manually.";
      }
      if (resetTimer) window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        btn.textContent = "Copy";
        if (status) status.textContent = "";
      }, 2200);
    };

    btn.addEventListener("click", async () => {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(INSTALL_COMMAND);
          setCopiedState(true);
          return;
        }
      } catch {
        // Fallback below.
      }
      if (codeEl && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(codeEl);
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      setCopiedState(false);
    });
  };

  // Interactive Raycast Demo
  const initDemo = () => {
    const demoShell = document.getElementById("demo-shell");
    if (!demoShell) return;

    const tabs = Array.from(demoShell.querySelectorAll('[role="tab"]'));
    const panels = {
      start: document.getElementById("panel-start"),
      search: document.getElementById("panel-search"),
      environments: document.getElementById("panel-environments")
    };

    let activeTab = "start";
    let selectedPresetIndex = 0;
    let activeFilter = "all";
    let searchQuery = "";
    let selectedThreadId = THREADS[0].id;

    // Start Thread DOM refs
    const promptInput = document.getElementById("demo-prompt-input");
    const presetButtons = Array.from(demoShell.querySelectorAll(".preset-item[data-preset-index]"));
    const previewBtn = document.getElementById("demo-preview-btn");
    const savePresetBtn = document.getElementById("demo-save-preset-btn");

    const detailTitle = document.getElementById("draft-title");
    const detailEnv = document.getElementById("draft-env");
    const detailProject = document.getElementById("draft-project");
    const detailModel = document.getElementById("draft-model");
    const detailCeiling = document.getElementById("draft-ceiling");
    const detailWorkspace = document.getElementById("draft-workspace");
    const detailTarget = document.getElementById("draft-target");
    const detailPromptText = document.getElementById("draft-prompt-text");
    const draftFeedback = document.getElementById("draft-feedback");

    // Search Threads DOM refs
    const searchInput = document.getElementById("demo-search-input");
    const filterButtons = Array.from(demoShell.querySelectorAll(".filter-pill[data-filter]"));
    const threadListEl = document.getElementById("demo-thread-list");
    const threadTitle = document.getElementById("thread-detail-title");
    const threadStatusBadge = document.getElementById("thread-detail-status");
    const threadEnv = document.getElementById("thread-detail-env");
    const threadProject = document.getElementById("thread-detail-project");
    const threadModel = document.getElementById("thread-detail-model");
    const threadBranch = document.getElementById("thread-detail-branch");
    const threadTarget = document.getElementById("thread-detail-target");
    const threadSummary = document.getElementById("thread-detail-summary");
    const threadFeedback = document.getElementById("thread-action-feedback");
    const threadActionButtons = Array.from(demoShell.querySelectorAll("[data-thread-action]"));

    // Environment jump buttons
    const envJumpButtons = Array.from(demoShell.querySelectorAll("[data-jump-preset]"));

    const switchTab = (nextTab) => {
      activeTab = nextTab;
      tabs.forEach((tab) => {
        const isCurrent = tab.getAttribute("data-tab") === nextTab;
        tab.setAttribute("aria-selected", String(isCurrent));
        tab.setAttribute("tabindex", isCurrent ? "0" : "-1");
      });
      Object.keys(panels).forEach((key) => {
        const panel = panels[key];
        if (panel) {
          panel.hidden = key !== nextTab;
        }
      });
    };

    const getActivePrompt = () => {
      const preset = PRESETS[selectedPresetIndex];
      const typed = promptInput ? promptInput.value.trim() : "";
      return typed || preset.defaultPrompt;
    };

    const renderPresetDetail = (feedbackTone, feedbackMessage) => {
      const preset = PRESETS[selectedPresetIndex];
      presetButtons.forEach((btn, index) => {
        btn.setAttribute("aria-selected", String(index === selectedPresetIndex));
      });

      if (detailTitle) detailTitle.textContent = preset.title;
      if (detailEnv) detailEnv.textContent = preset.environment;
      if (detailProject) detailProject.textContent = preset.project;
      if (detailModel) detailModel.textContent = preset.model;
      if (detailCeiling) detailCeiling.textContent = preset.ceiling;
      if (detailWorkspace) detailWorkspace.textContent = preset.workspace;
      if (detailTarget) detailTarget.textContent = preset.target;
      if (detailPromptText) detailPromptText.textContent = getActivePrompt();

      if (draftFeedback && feedbackMessage) {
        draftFeedback.setAttribute("data-tone", feedbackTone || "neutral");
        draftFeedback.textContent = feedbackMessage;
      }
    };

    const triggerPreviewDraft = () => {
      const preset = PRESETS[selectedPresetIndex];
      renderPresetDetail(
        "preview",
        `Draft ready for ${preset.environment} (${preset.ceiling}). Opens ${preset.target} only after you explicitly press ⌘↵ in Raycast — never auto-runs.`
      );
    };

    const triggerSavePreset = () => {
      const preset = PRESETS[selectedPresetIndex];
      renderPresetDetail(
        "saved",
        `Preset saved (⌘S): "${preset.title}" stored as a Raycast Quicklink bound to ${preset.environment}. Give it a hotkey or alias to open pre-filled.`
      );
    };

    const getFilteredThreads = () => {
      const q = searchQuery.trim().toLowerCase();
      return THREADS.filter((item) => {
        const matchesFilter = activeFilter === "all" || item.status === activeFilter;
        const matchesQuery =
          !q ||
          item.title.toLowerCase().includes(q) ||
          item.environment.toLowerCase().includes(q) ||
          item.project.toLowerCase().includes(q) ||
          item.branch.toLowerCase().includes(q);
        return matchesFilter && matchesQuery;
      });
    };

    const renderThreadDetail = (thread) => {
      if (!thread) {
        if (threadTitle) threadTitle.textContent = "No matching threads";
        if (threadStatusBadge) threadStatusBadge.textContent = "Empty";
        if (threadEnv) threadEnv.textContent = "—";
        if (threadProject) threadProject.textContent = "—";
        if (threadModel) threadModel.textContent = "—";
        if (threadBranch) threadBranch.textContent = "—";
        if (threadTarget) threadTarget.textContent = "—";
        if (threadSummary) threadSummary.textContent = "Try clearing the filter or searching by machine name (studio-mac, build-box, homelab-01).";
        return;
      }
      if (threadTitle) threadTitle.textContent = thread.title;
      if (threadStatusBadge) threadStatusBadge.textContent = `${thread.statusLabel} · ${thread.updated}`;
      if (threadEnv) threadEnv.textContent = thread.environment;
      if (threadProject) threadProject.textContent = thread.project;
      if (threadModel) threadModel.textContent = thread.model;
      if (threadBranch) threadBranch.textContent = thread.branch;
      if (threadTarget) threadTarget.textContent = thread.target;
      if (threadSummary) threadSummary.textContent = thread.summary;
    };

    const renderThreadList = () => {
      if (!threadListEl) return;
      const items = getFilteredThreads();
      if (items.length > 0 && !items.some((t) => t.id === selectedThreadId)) {
        selectedThreadId = items[0].id;
      }
      threadListEl.textContent = "";

      if (items.length === 0) {
        const empty = document.createElement("p");
        empty.className = "pane-label";
        empty.textContent = "No fictional threads match this filter.";
        threadListEl.appendChild(empty);
        renderThreadDetail(null);
        return;
      }

      items.forEach((item) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "preset-item";
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", String(item.id === selectedThreadId));

        const main = document.createElement("div");
        main.className = "preset-main";

        const title = document.createElement("div");
        title.className = "preset-title";
        title.textContent = item.title;

        const sub = document.createElement("div");
        sub.className = "preset-sub";
        sub.textContent = `${item.environment} · ${item.project} · ${item.updated}`;

        main.appendChild(title);
        main.appendChild(sub);

        const badge = document.createElement("span");
        badge.className = item.status === "active" ? "pill pill-accent" : "pill";
        badge.textContent = item.statusLabel;

        btn.appendChild(main);
        btn.appendChild(badge);

        btn.addEventListener("click", () => {
          selectedThreadId = item.id;
          renderThreadList();
          if (threadFeedback) {
            threadFeedback.setAttribute("data-tone", "neutral");
            threadFeedback.textContent = `Selected "${item.title}" on ${item.environment}.`;
          }
        });

        threadListEl.appendChild(btn);
      });

      const current = items.find((t) => t.id === selectedThreadId) || items[0];
      renderThreadDetail(current);
    };

    // Event wiring
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => {
        const next = tab.getAttribute("data-tab");
        if (next) switchTab(next);
      });
      tab.addEventListener("keydown", (event) => {
        let nextIndex = null;
        if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
        else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = tabs.length - 1;
        if (nextIndex === null) return;
        event.preventDefault();
        const targetTab = tabs[nextIndex];
        const nextName = targetTab.getAttribute("data-tab");
        if (nextName) switchTab(nextName);
        targetTab.focus();
      });
    });

    presetButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-preset-index"));
        if (!Number.isNaN(idx) && PRESETS[idx]) {
          selectedPresetIndex = idx;
          renderPresetDetail(
            "neutral",
            `Preset loaded: ${PRESETS[idx].title}. Press Enter to preview draft or ⌘S to save a Quicklink preset.`
          );
        }
      });
    });

    if (promptInput) {
      promptInput.addEventListener("input", () => {
        renderPresetDetail();
      });
    }

    if (previewBtn) {
      previewBtn.addEventListener("click", triggerPreviewDraft);
    }

    if (savePresetBtn) {
      savePresetBtn.addEventListener("click", triggerSavePreset);
    }

    // Keyboard interaction scoped inside the demo shell
    demoShell.addEventListener("keydown", (event) => {
      if (activeTab !== "start") return;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        selectedPresetIndex = (selectedPresetIndex + 1) % PRESETS.length;
        renderPresetDetail(
          "neutral",
          `Preset loaded: ${PRESETS[selectedPresetIndex].title}. Press Enter to preview draft or ⌘S to save a Quicklink preset.`
        );
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        selectedPresetIndex = (selectedPresetIndex - 1 + PRESETS.length) % PRESETS.length;
        renderPresetDetail(
          "neutral",
          `Preset loaded: ${PRESETS[selectedPresetIndex].title}. Press Enter to preview draft or ⌘S to save a Quicklink preset.`
        );
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        triggerSavePreset();
      } else if (event.key === "Enter" && event.target === promptInput) {
        event.preventDefault();
        triggerPreviewDraft();
      }
    });

    if (searchInput) {
      searchInput.addEventListener("input", () => {
        searchQuery = searchInput.value;
        renderThreadList();
      });
    }

    filterButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        activeFilter = btn.getAttribute("data-filter") || "all";
        filterButtons.forEach((other) => {
          other.setAttribute("aria-pressed", String(other === btn));
        });
        renderThreadList();
      });
    });

    threadActionButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const action = btn.getAttribute("data-thread-action");
        const current = THREADS.find((t) => t.id === selectedThreadId);
        if (!current || !threadFeedback) return;

        if (action === "open") {
          threadFeedback.setAttribute("data-tone", "preview");
          threadFeedback.textContent = `Simulated handoff: would open ${current.target} in T3 Code Desktop (zero network calls in this demo).`;
        } else if (action === "queue") {
          threadFeedback.setAttribute("data-tone", "saved");
          threadFeedback.textContent = `Simulated action: follow-up message queued for "${current.title}" on ${current.environment}.`;
        } else if (action === "interrupt") {
          threadFeedback.setAttribute("data-tone", "preview");
          threadFeedback.textContent = `Simulated action: interrupt requested on "${current.title}" (${current.environment}).`;
        }
      });
    });

    envJumpButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-jump-preset"));
        if (!Number.isNaN(idx) && PRESETS[idx]) {
          selectedPresetIndex = idx;
          switchTab("start");
          renderPresetDetail(
            "preview",
            `Switched to Start Thread targeting ${PRESETS[idx].environment}. Type a prompt and press Enter to preview.`
          );
          if (promptInput) promptInput.focus();
        }
      });
    });

    // Initial render
    renderPresetDetail(
      "neutral",
      "Use ↑ / ↓ or click a preset, type a prompt, then press Enter to preview or ⌘S to save a Quicklink preset."
    );
    renderThreadList();
  };

  initTheme();
  initCopyCommand();
  initDemo();
})();
