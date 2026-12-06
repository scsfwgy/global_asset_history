      // Compact count formatting: 1234 -> 1.2K, 1500000 -> 1.5M, etc.
      // Truncate (floor) the decimal so we never overstate the real count.
      // TODO: re-enable when user count grows large enough to warrant formatting
      // function formatVisitCount(n) {
      //   if (!Number.isFinite(n)) return '0';
      //   var units = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
      //   for (var i = 0; i < units.length; i++) {
      //     if (n >= units[i][0]) {
      //       var num = Math.floor((n / units[i][0]) * 10) / 10;
      //       return num.toFixed(1).replace(/\.0$/, '') + units[i][1];
      //     }
      //   }
      //   return String(n);
      // }
      // Visit counter: increment on page load, then read back.
      function _initialTabForVisit() {
        var path = location.pathname.replace(/^\/(?:en|zh-TW|zh)(?=\/|$)/, '') || '/';
        if (path === '/' || path === '/heatmap') return 'heatmap';
        if (path.indexOf('/etf') === 0) return 'etf';
        if (path.indexOf('/qdii-funds') === 0) return 'qdii-funds';
        if (path.indexOf('/knowledge') === 0 || path.indexOf('/us-etf') === 0) return 'knowledge';
        if (path.indexOf('/tools/') === 0 || path === '/backtest') return 'backtest';
        var tab = path.split('/')[1];
        return ['yearly', 'detail', 'stock-compare', 'download', 'crash', 'vix', 'wishes'].indexOf(tab) >= 0 ? tab : 'heatmap';
      }
      window.gahRecordVisit(_initialTabForVisit())
        .then(function (d) {
          document.getElementById('settingsVisitCount').textContent = __("settings.visitCountPrefix") + String(d.count);
        })
        .catch(function () {
          // Fallback: read without increment
          fetch('/api/visits')
            .then(function (r) { return r.json(); })
            .then(function (d) {
              document.getElementById('settingsVisitCount').textContent = __("settings.visitCountPrefix") + String(d.count);
            })
            .catch(function () {});
        });

      // ─── Event tracking helper ───────────────────────────────────────────
      function _track(type, data) {
        var body = { type: type };
        if (data) { for (var k in data) { if (data.hasOwnProperty(k)) body[k] = data[k]; } }
        fetch('/api/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          keepalive: true
        }).catch(function () {});
      }
