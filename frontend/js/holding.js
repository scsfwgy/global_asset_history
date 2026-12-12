/** Detail-page cohorts. Data and entry selection stay independent of the year grid. */
(function () {
  "use strict";
  const el = id => document.getElementById(id);
  const t = (key, params) => __("research." + key, params);
  const periods = [1, 3, 5, 10];
  const jumps = ["worst", "middle", "latest"];
  const pct = n => (n > 0 ? "+" : "") + n.toFixed(2) + "%";
  const tone = n => n < 0 ? "negative" : n > 0 ? "positive" : "";
  const peer = el("holdPeer"), slider = el("holdStart");
  let asset, data, controller, indices, selected = "worst", years = 5;
  const cache = new Map();

  function button(label, action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "research-btn";
    btn.textContent = label;
    btn.onclick = action;
    return btn;
  }

  function draw(index) {
    const row = data.windows[index];
    slider.value = index;
    slider.setAttribute("aria-valuetext", row.start);
    el("holdDates").textContent = row.start + " → " + row.end;
    Array.from(el("holdJump").children).forEach((btn, i) => {
      btn.setAttribute("aria-pressed", indices[jumps[i]] === index);
    });
    const symbols = [data.symbol, data.benchmark].filter(Boolean);
    const fields = [["return_pct", "total"], ["drawdown_pct", "maxDD"], ["loss_days", "longLoss"]];
    el("holdTable").innerHTML = "<thead><tr><th>" + t("experience") + "</th>"
      + symbols.map(s => "<th>" + escapeHtml(s) + "</th>").join("") + "</tr></thead><tbody>"
      + fields.map(([field, label]) => "<tr><th>" + t(label) + "</th>" + row.results.map(r => {
        const number = r[field];
        return field === "loss_days" ? "<td>" + number + "</td>"
          : '<td class="' + tone(number) + '">' + pct(number) + "</td>";
      }).join("") + "</tr>").join("")
      + "<tr><th>" + t("breakeven") + "</th>" + row.results.map(r =>
        "<td>" + (r.loss_days ? r.breakeven || t("unrecovered") : t("noLoss")) + "</td>"
      ).join("") + "</tr></tbody>";
    const path = row.results[0];
    el("holdPath").textContent = path.peak ? data.symbol + " · " + t("path", {
      high: path.peak, low: path.trough, recovery: path.recovered || t("notRecovered")
    }) : "";
    el("holdLinks").replaceChildren(...["backtest", "crash", "download"].map(tool =>
      gahResearch.link(tool, asset, row.start, row.end)));
  }

  function render(result, requested) {
    data = result;
    const rows = data.windows;
    const status = el("holdStatus");
    if (!rows.length) {
      status.textContent = t("noWindows");
      return;
    }
    const count = rows.length;
    const values = rows.map(row => row.results[0].return_pct);
    const distance = n => Math.abs(n - data.median_pct);
    indices = {
      worst: values.indexOf(data.worst_pct),
      middle: values.reduce((best, v, i) => distance(v) < distance(values[best]) ? i : best, 0),
      latest: count - 1,
    };
    status.textContent = [
      requested && !data.benchmark ? t("peerMissing") : "",
      t("cohort", { symbol: data.symbol, count, loss: data.loss_count }),
      [data.currency, data.benchmark_currency].filter((v,i,a) => v && a.indexOf(v) === i).join(" / "),
      data.source
    ].filter(Boolean).join(" · ");
    el("holdStats").innerHTML = [
      ["lossRate", (100 * data.loss_count / count).toFixed(1) + "%", ""],
      ["median", pct(data.median_pct), ""],
      ["worstReturn", pct(data.worst_pct), tone(data.worst_pct)]
    ].map(([label, value, cls]) => '<div><span>' + t(label) + '</span><b class="' + cls + '">' + value + '</b></div>').join("");
    slider.max = count - 1;
    slider.disabled = count === 1;
    el("holdFirst").textContent = rows[0].start.slice(0, 7);
    el("holdLast").textContent = rows[count - 1].start.slice(0, 7);
    const previous = rows.findIndex(row => row.start === selected);
    if (previous < 0 && !jumps.includes(selected)) selected = "worst";
    draw(previous >= 0 ? previous : indices[selected]);
    el("holdResults").hidden = false;
  }

  async function load() {
    if (controller) controller.abort();
    const request = controller = new AbortController();
    const benchmark = peer.value;
    const body = JSON.stringify({symbol: asset.symbol, type: asset.type, years, benchmark});
    el("holdResults").hidden = true;
    el("holdStatus").textContent = t("loading");
    Array.from(el("holdYears").children).forEach((btn, i) => btn.setAttribute("aria-pressed", periods[i] === years));
    try {
      if (!cache.has(body)) {
        const res = await fetch(API_BASE + "/api/price-change/holding-period", {
          method: "POST", headers: {"Content-Type": "application/json"}, body, signal: request.signal
        });
        if (!res.ok) throw new Error(String(res.status));
        const payload = await res.json();
        if (request.signal.aborted) return;
        cache.set(body, payload);
      }
      render(cache.get(body), benchmark);
    } catch (err) {
      if (!request.signal.aborted) el("holdStatus").replaceChildren(t("failed") + " ", button(t("retry"), load));
    }
  }

  function peers() {
    const options = asset.type === "stock" ? ["SPY", "QQQ"] : [];
    for (const fav of gahResearch.favorites()) if (fav.type === asset.type) options.push(fav.symbol);
    const other = [...new Set(options)].filter(s => s !== asset.symbol);
    peer.replaceChildren(new Option(t("alone"), ""), ...other.map(s => new Option(s, s)));
    peer.parentElement.hidden = !other.length;
    return other;
  }

  window.gahHolding = function (item, year) {
    gahResearch.actions(el("assetActions"), item, year);
    if (asset && asset.type === item.type && asset.symbol === item.symbol) return;
    asset = item;
    cache.clear();
    selected = "worst";
    years = 5;
    const other = peers();
    if (item.type === "stock") peer.value = other[0] || "";
    el("holdYears").replaceChildren(...periods.map(y => button(t("years", {n:y}), () => { years = y; load(); })));
    el("holdJump").replaceChildren(...jumps.map(key => button(t(key), () => { selected = key; draw(indices[key]); })));
    peer.onchange = load;
    slider.oninput = () => {
      selected = data.windows[+slider.value].start;
      draw(+slider.value);
    };
    load();
  };
  window.addEventListener("gah:favorites", () => {
    if (!asset) return;
    const old = peer.value;
    if (peers().includes(old)) peer.value = old;
    else if (old) load();
  });
})();
