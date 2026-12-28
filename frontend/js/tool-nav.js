// Enhance the server-rendered links in place. Without JS they remain scrollable.
document.addEventListener("DOMContentLoaded", () => {
  const bar = document.querySelector(".pc-main > .tab-bar");
  const t = key => __("toolsNav." + key);
  const icons = {
    heatmap:"M3 3h10v11H3zM16 3h5v7h-5zM3 17h10v4H3zM16 13h5v8h-5z",
    yearly:"M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 14h2m4 0h2m-8 3h2",
    detail:"M3 20h18M6 16V9m6 7V4m6 12v-5",
    backtest:"M3 17l6-6 4 4 8-10m-7 0h7v7",
    "portfolio-eval":"M4 19h16M4 15l4-4 4 3 6-7",
    "stock-compare":"M3 7h18l-4-4M21 17H3l4 4",
    funds:"M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
    signals:"M2 12h5l3-8 4 16 3-8h5",
    more:"M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
    search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6"
  };
  const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>`;
  const primary = ["heatmap","yearly","detail","backtest","portfolio-eval","stock-compare"];
  const groups = {funds:["etf","qdii-funds"], signals:["vix","crash","exchange-loss"], more:["download","knowledge","wishes"]};
  const current = bar?.querySelector(".active")?.dataset.tab || "etf";
  const links = {};
  function tool(key) {
    const a = document.createElement("a");
    a.href = __langPath("/" + key, __lang());
    a.textContent = t(key);
    if (key === current) a.setAttribute("aria-current","page");
    return a;
  }
  if (bar) {
    for (const node of bar.querySelectorAll("[data-tab]")) {
      const key = node.dataset.tab;
      links[key] = node;
      if (node.id !== "seo-page-title" || !location.pathname.includes("/tools/")) node.textContent = t(key);
    }
    for (const key of primary) {
      links[key].insertAdjacentHTML("afterbegin", icon(key));
      bar.append(links[key]);
    }
    const menus = [];
    function collapse(except) {
      for (const menu of menus) if (menu !== except) menu.open = false;
    }
    for (const [key, items] of Object.entries(groups)) {
      const menu = document.createElement("details");
      const selected = items.includes(current);
      menu.innerHTML = `<summary class="${selected ? "selected" : ""}">${icon(key)}${t(key)}</summary><div></div>`;
      const panel = menu.querySelector("div");
      for (const id of items) {
        const hint = document.createElement("small");
        hint.textContent = t(id + "Hint");
        links[id].append(hint);
        panel.append(links[id]);
      }
      menu.addEventListener("toggle", () => { if (menu.open) collapse(menu); });
      menus.push(menu);
      bar.append(menu);
    }
    document.addEventListener("click", e => collapse(e.target.closest("details")));
    document.addEventListener("focusin", e => collapse(e.target.closest("details")));
    bar.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        const summary = bar.querySelector("details[open] summary");
        collapse();
        summary?.focus();
      }
    });
    bar.classList.add("tool-nav");
    bar.setAttribute("aria-label",t("tools"));
    const heading = document.createElement("div");
    heading.className = "tool-heading" + (primary.includes(current) ? "" : " nested-tool");
    heading.textContent = t(current);
    bar.after(heading);
  }

  const dock = document.createElement("nav");
  dock.className = "tool-dock";
  dock.setAttribute("aria-label", t("tools"));
  const sheet = document.createElement("dialog");
  sheet.className = "tool-sheet";
  sheet.setAttribute("aria-labelledby","toolsTitle");
  sheet.innerHTML = `<header><strong id="toolsTitle">${t("tools")}</strong><button aria-label="${__("research.close")}">×</button></header>`;
  for (const [key, items] of Object.entries({research:primary,...groups})) {
    const section = document.createElement("section");
    const title = document.createElement("strong");
    title.textContent = t(key);
    section.append(title, ...items.map(tool));
    sheet.append(section);
  }
  sheet.querySelector("button").onclick = () => sheet.close();
  sheet.onclick = e => { if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) sheet.close(); };
  const direct = ["heatmap","yearly","backtest"];
  for (const key of ["heatmap","yearly","search","backtest","more"]) {
    const node = direct.includes(key) ? tool(key) : document.createElement("button");
    node.innerHTML = icon(key) + t("dock_" + key);
    if (key === "search") node.onclick = () => document.getElementById("researchOpen").click();
    if (key === "more") {
      node.onclick = () => sheet.showModal();
      if (!direct.includes(current)) node.classList.add("selected");
    }
    dock.append(node);
  }
  document.body.append(dock, sheet);
});
