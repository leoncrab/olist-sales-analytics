"use strict";

(() => {
  const $ = id => document.getElementById(id);
  if (!window.OLIST_DATA) {
    $("coverage").textContent = "尚未载入数据";
    $("failure").textContent = "数据文件未载入。请完整解压项目，或先按 README 的步骤生成看板数据。";
    $("failure").hidden = false;
    return;
  }
  const tables = Object.fromEntries(Object.entries(window.OLIST_DATA).map(([name, table]) => [
    name, table.rows.map(row => Object.fromEntries(table.columns.map((field, i) => [field, row[i]])))
  ]));
  const state = {grain: "week", dimension: "region", page: 0, member: null};
  const daily = tables.trend.filter(row => row.grain === "day").sort((a, b) => a.period.localeCompare(b.period));
  const firstDay = daily.find(row => row.orders > 0)?.period ?? daily[0].period;
  const lastDay = daily.filter(row => row.orders > 0).at(-1)?.period ?? daily.at(-1).period;
  const number = (value, digits = 0) => value == null ? "—" : value.toLocaleString("zh-CN", {maximumFractionDigits: digits, minimumFractionDigits: digits});
  const pct = value => value == null ? "—" : number(100 * value, 1) + "%";
  const brl = value => value == null ? "—" : "R$ " + number(value, 2);
  const date = iso => new Date(iso + "T00:00:00Z");
  const dayMs = 86400000;
  const metrics = {
    gmv: ["商品 GMV", brl, "R$"], orders: ["下单量", value => number(value) + " 单", "单"],
    aov: ["客单价", brl, "R$"], on_time_rate: ["准时签收率", pct, "%"],
    avg_delivery_days: ["平均履约时长", value => value == null ? "—" : number(value, 1) + " 天", "天"],
    gmv_per_freight: ["GMV / 运费", value => value == null ? "—" : number(value, 2) + " 倍"],
    gmv_per_seller: ["活跃卖家单产", brl]
  };
  const escape = value => String(value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
  const signed = (value, formatter) => value == null ? "—" : (value > 0 ? "+" : value < 0 ? "−" : "") + formatter(Math.abs(value));
  const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
  const tiny = value => Math.abs(value) >= 10000 ? number(value / 10000, 1) + "万" : number(value, value < 10 && value > 0 ? 1 : 0);
  $("coverage").textContent = firstDay + " 至 " + lastDay;
  const orderCount = sum(daily, "orders");
  const valid = sum(daily, "valid_orders");
  const totalGmv = sum(daily, "gmv");
  const repeat = tables.funnel.find(row => row.stage === "repeat90");
  const kpis = [
    ["全期商品 GMV", number(totalGmv / 10000, 2), "万 R$", "有效订单商品金额，不含运费"],
    ["下单量", number(orderCount), "单", "覆盖所有订单状态"],
    ["客单价", number(valid ? totalGmv / valid : null, 2), "R$", "商品 GMV ÷ 有效订单数"],
    ["签收后 90 日复购率", pct(repeat?.conversion), "", "以观察满 90 天的签收订单为基数"]
  ];
  $("kpis").innerHTML = kpis.map(([title, value, unit, hint]) =>
    '<article class="kpi"><div class="k-title">' + title + '</div><div class="value">' + value +
    '<small>' + unit + '</small></div><div class="hint">' + hint + '</div></article>').join("");
  const stageName = {placed:"下单", paid:"支付", shipped:"发货", delivered:"签收", repeat90:"复购"};
  const stages = Object.keys(stageName).map(key => tables.funnel.find(row => row.stage === key)).filter(Boolean);
  $("funnelTable").innerHTML = '<div class="f-head"><span>阶段</span><span>到达订单</span><span>转化率</span><span>平均耗时</span></div>' +
    stages.map(row => {
      const width = orderCount ? Math.max(0, Math.min(100, 100 * row.reached / orderCount)) : 0;
      return '<div class="f-row"><span>' + stageName[row.stage] + '</span><div class="f-bar"><b>' + number(row.reached) +
        '</b><span class="track"><i style="width:' + width + '%"></i></span></div><span>' +
        (row.stage === "placed" ? "—" : pct(row.conversion)) + '</span><span>' +
        (row.avg_stage_days == null ? "—" : number(row.avg_stage_days, 1) + " 天") + '</span></div>';
    }).join("");
  $("funnelNote").textContent = "耗时从上一阶段起算。复购基数为 " + number(repeat?.eligible) + " 笔观察满 90 天的签收订单，同一买家在签收后再次有效下单即计入。";
  function segment(id, current, update) {
    $(id).addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      const value = button.dataset.value;
      if (value === current()) return;
      $(id).querySelectorAll("button").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      update(value);
    });
  }
  function drawTrend() {
    const metric = $("indicator").value;
    const [name, fmt, unit] = metrics[metric];
    const rangeDays = Number($("range").value);
    const cutoff = date(lastDay) - (rangeDays - 1) * dayMs;
    const rows = tables.trend.filter(row => row.grain === state.grain && (!rangeDays || date(row.period) >= cutoff))
      .sort((a, b) => a.period.localeCompare(b.period));
    const chart = $("trendChart");
    const readout = $("trendReadout");
    const populated = rows.filter(row => row[metric] != null);
    if (!populated.length) {chart.innerHTML = '<p class="empty">所选区间没有可计算的观测值。</p>'; readout.textContent = ""; return;}
    const width = Math.max(270, chart.clientWidth), height = 206, x0 = width < 420 ? 41 : 56, x1 = width-9, y0 = 19, y1 = 174;
    const start = +date(rows[0].period);
    const end = +date(rows.at(-1).period);
    const x = row => end === start ? (x0+x1)/2 : x0 + ((date(row.period) - start) / (end-start)) * (x1-x0);
    const max = metric === "on_time_rate" ? 1 : Math.max(1, ...populated.map(row => row[metric])) * 1.04;
    const y = row => y1 - (row[metric] / max) * (y1-y0);
    const axis = value => metric === "on_time_rate" ? number(100 * value) + "%" : tiny(value);
    let svg = '<svg viewBox="0 0 ' + width + ' ' + height + '" tabindex="0" role="img" aria-label="' + name + '走势。按左右方向键查看各期数值。">';
    for (let i = 0; i <= 3; i++) {
      const level = y1 - (y1-y0) * i / 3;
      svg += '<line x1="'+x0+'" x2="'+x1+'" y1="'+level+'" y2="'+level+'" stroke="#dbe4db"/><text x="'+(x0-8)+'" y="'+(level+4)+'" font-size="11" text-anchor="end">'+axis(max*i/3)+'</text>';
    }
    let path = "", previous = null;
    const maxGap = {day:1, week:7, month:32}[state.grain] * dayMs;
    for (const row of rows) {
      if (row[metric] == null) { previous = null; continue; }
      const contiguous = previous && date(row.period) - date(previous.period) <= maxGap;
      path += (contiguous ? "L" : "M") + x(row).toFixed(2) + "," + y(row).toFixed(2) + " ";
      previous = row;
    }
    svg += '<path d="'+path+'" fill="none" stroke="#08745d" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2"/>';
    // Mark isolated periods as well as the endpoints of interrupted series.
    for (let i = 0; i < populated.length; i++) {
      const row = populated[i], prev = populated[i-1], next = populated[i+1];
      if ((!prev || date(row.period)-date(prev.period) > maxGap) && (!next || date(next.period)-date(row.period) > maxGap))
        svg += '<circle cx="'+x(row)+'" cy="'+y(row)+'" r="2" fill="#08745d"/>';
    }
    const ticks = width < 420 ? new Set([0, rows.length-1]) :
      new Set([0, Math.floor((rows.length-1)/3), Math.floor(2*(rows.length-1)/3), rows.length-1]);
    let lastTickX = -Infinity;
    for (const index of ticks) {
      const row = rows[index], pos = x(row);
      if (pos-lastTickX < 66 || (index !== rows.length-1 && x1-pos < 66)) continue;
      svg += '<text x="'+pos+'" y="197" font-size="11" text-anchor="'+(index === 0 ? "start" : index === rows.length-1 ? "end" : "middle")+'">'+row.period+'</text>';
      lastTickX = pos;
    }
    svg += '<text x="'+(x0-8)+'" y="12" font-size="10" text-anchor="end">'+unit+'</text><line id="cursorLine" y1="'+y0+'" y2="'+y1+'" stroke="#647c70" stroke-dasharray="3 3"/><circle id="cursorDot" r="4" fill="#165943" stroke="white" stroke-width="2"/></svg>';
    chart.innerHTML = svg;
    const graphic = chart.querySelector("svg");
    const lastComparableMonth = tables.alerts.map(row => row.period).sort().at(-1);
    const completeThrough = lastComparableMonth ? Date.UTC(Number(lastComparableMonth.slice(0,4)), Number(lastComparableMonth.slice(5,7)), 1) : Infinity;
    const selection = populated.filter(row => +date(row.period) < completeThrough).at(-1);
    let active = selection ? populated.indexOf(selection) : populated.length-1;
    function select(index) {
      active = Math.max(0, Math.min(populated.length-1, index));
      const row = populated[active];
      $("cursorLine").setAttribute("x1", x(row)); $("cursorLine").setAttribute("x2", x(row));
      $("cursorDot").setAttribute("cx", x(row)); $("cursorDot").setAttribute("cy", y(row));
      readout.textContent = row.period + ({day:"", week:" 起的一周", month:" 所在月"}[state.grain]) +
        "　" + name + "　" + fmt(row[metric]);
    }
    select(active);
    graphic.addEventListener("pointermove", event => {
      const rect = graphic.getBoundingClientRect();
      const px = (event.clientX - rect.left) / rect.width * width;
      let index = 0;
      for (let i=1;i<populated.length;i++) if (Math.abs(x(populated[i])-px) < Math.abs(x(populated[index])-px)) index=i;
      if (active !== index) select(index);
    });
    graphic.addEventListener("keydown", event => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {event.preventDefault();select(active + (event.key === "ArrowLeft" ? -1 : 1));}
    });
  }
  function detail(row) {
    if (!row) {$("memberDetail").innerHTML = '<p>未找到匹配的州或卖家。</p>'; return;}
    const isRegion = row.dimension === "region";
    const entries = [["商品 GMV", brl(row.gmv)], ["有效订单", number(row.orders)], ["客单价", brl(row.aov)],
      ["运费", brl(row.freight)], ["GMV / 运费", metrics.gmv_per_freight[1](row.gmv_per_freight)],
      ["活跃卖家单产", brl(row.gmv_per_seller)]];
    let body = '<h3>' + (isRegion ? "客户州 " : "卖家 ") + escape(row.member) + '</h3><p>商品 GMV 排名 #' +
      number(row.gmv_rank) + ' · 活跃卖家 ' + number(row.active_sellers) + ' 个</p><dl>' +
      entries.map(([label, value]) => '<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join("") + '</dl>';
    const metric = $("rankMetric").value;
    const otherValues = tables.benchmark.filter(r => r.dimension === row.dimension && r[metric] != null)
      .map(r => r[metric]).sort((a,b) => a-b);
    const middle = Math.floor(otherValues.length/2);
    const median = otherValues.length % 2 ? otherValues[middle] : (otherValues[middle-1] + otherValues[middle]) / 2;
    body += '<p class="baseline">' + (isRegion ? "各州" : "各卖家") + metrics[metric][0] + '中位数　' + metrics[metric][1](median) + '</p>';
    if (isRegion) {
      const series = tables.drilldown.filter(r => r.region === row.member && r.gmv != null).sort((a,b) => a.period.localeCompare(b.period));
      if (series.length) {
        const max = Math.max(1, ...series.map(r => r.gmv));
        const n = series.length, step = 356 / n;
        const bars = series.map((r,i) => '<rect x="'+(2+i*step)+'" y="'+(62-r.gmv/max*58)+'" width="'+Math.max(.5,step*.74)+'" height="'+r.gmv/max*58+'" rx="1" fill="#52917b"><title>'+r.period+" · "+brl(r.gmv)+'</title></rect>').join("");
        body += '<p>月度商品 GMV</p><svg role="img" aria-label="该州各月商品 GMV 柱形图" viewBox="0 0 360 80">'+bars+'<text x="0" y="77" font-size="10">'+series[0].period.slice(0,7)+'</text><text x="360" y="77" font-size="10" text-anchor="end">'+series.at(-1).period.slice(0,7)+'</text></svg>';
      }
    } else {
      body += '<p>多卖家订单按各自的商品金额与运费归属卖家。卖家订单数按各卖家参与的不同订单计数。</p>';
    }
    $("memberDetail").innerHTML = body;
  }
  const pageSize = 6;
  function rank() {
    const metric = $("rankMetric").value, query = $("memberSearch").value.trim().toLowerCase();
    const rows = tables.benchmark.filter(r => r.dimension === state.dimension && r[metric] != null)
      .sort((a,b) => b[metric] - a[metric] || a.member.localeCompare(b.member));
    const filtered = rows.map((r,i) => ({r, rank:i+1})).filter(({r}) => r.member.toLowerCase().includes(query));
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    state.page = Math.max(0, Math.min(state.page, pages-1));
    const visible = filtered.slice(state.page*pageSize,(state.page+1)*pageSize);
    if (!visible.some(({r}) => r.member === state.member)) state.member = visible[0]?.r.member;
    const max = rows[0]?.[metric] || 1;
    $("rankTable").innerHTML = visible.length ? '<table><thead><tr><th>序位</th><th>' +
      (state.dimension === "region" ? "客户州" : "卖家 ID") + '</th><th></th><th>'+metrics[metric][0]+'</th></tr></thead><tbody>'+
      visible.map(({r,rank:index}) => '<tr class="'+(r.member === state.member ? "selected" : "")+'"><td>'+index+'</td><td><button class="row-button" title="'+escape(r.member)+'" data-id="'+escape(r.member)+'">'+
        escape(r.member.length > 12 ? r.member.slice(0,9)+"…" : r.member)+'</button></td><td><span class="mini-bar"><i style="width:'+
        (100*r[metric]/max)+'%"></i></span></td><td>'+metrics[metric][1](r[metric])+'</td></tr>').join("")+'</tbody></table>' : '<p class="empty">没有匹配项。</p>';
    $("pageSummary").textContent = number(filtered.length) + (state.dimension === "region" ? " 个州" : " 个卖家") + (visible.length ? " · 第 " + (state.page+1) + " / " + pages + " 页" : "");
    $("previous").disabled = state.page === 0; $("next").disabled = state.page >= pages-1;
    detail(visible.find(({r}) => r.member === state.member)?.r);
  }
  $("rankTable").addEventListener("click", event => {
    const row = event.target.closest("tr");
    const btn = row?.querySelector("button[data-id]");
    if (btn) {state.member = btn.dataset.id; rank(); if (event.detail === 0) $("rankTable").querySelector("tr.selected button")?.focus();}
  });
  function alertView() {
    const period = $("alertPeriod").value;
    const data = tables.alerts.filter(row => row.period === period);
    $("alertCards").innerHTML = data.length ? ["gmv","orders","aov"].map(metric => {
      const row = data.find(item => item.metric === metric);
      if (!row) return "";
      const name = metric === 'orders' ? '有效订单数' : metrics[metric][0];
      const fmt = metrics[metric][1];
      return '<article class="alert-tile '+(row.alert ? "flagged" : "")+'"><div class="indicator">'+name+
       (row.alert ? '<span>达到阈值</span>' : "")+'</div><strong>'+fmt(row.current_value)+'</strong><p>上月 '+fmt(row.previous_value)+' · 环比 '+signed(row.mom,pct)+'</p></article>';
    }).join("") : '<p class="empty">当前数据中没有可供比较的完整月份。</p>';
    const regions = tables.drilldown.filter(row => row.period === period && row.delta_gmv != null)
      .sort((a,b) => Math.abs(b.delta_gmv)-Math.abs(a.delta_gmv)).slice(0,6);
    const max = Math.max(1,...regions.map(row => Math.abs(row.delta_gmv)));
    $("regionDeltas").innerHTML = regions.length ? regions.map(row => {
      const width = Math.abs(row.delta_gmv)/max*50, left = row.delta_gmv < 0 ? 50-width : 50;
      return '<div class="delta"><span>'+escape(row.region)+'</span><div class="delta-track"><i class="'+(row.delta_gmv < 0 ? "down" : "")+
        '" style="left:'+left+'%;width:'+width+'%"></i></div><b>'+signed(row.delta_gmv,brl)+'</b></div>';
    }).join("") : '<p class="empty">该月没有地区对比数据。</p>';
  }

  function driverView() {
    const key = $("driverFeature").value;
    const coeffs = tables.correlations.filter(row => row.feature === key);
    const bins = tables.quantiles.filter(row => row.feature === key).sort((a,b) => a.quartile - b.quartile);
    const avg = value => key === "freight_share" ? pct(value) : number(value, 2) + (key === "delivery_days" ? " 天" : " 分");
    $("driverResults").innerHTML = '<div class="coeffs">' + coeffs.map(row => '<span>次月' +
      (row.outcome === "gmv" ? '商品 GMV' : '90 日复购率') + '　<strong>r = ' + number(row.r, 3) +
      '</strong>　n = ' + number(row.n) + '</span>').join("") + '</div><div class="driver-scroll"><table class="driver"><thead><tr><th>分位组</th><th>过程指标均值</th><th>次月平均 GMV</th><th>次月平均复购率</th><th>GMV / 复购样本</th></tr></thead><tbody>' +
      bins.map(row => '<tr><td>Q' + row.quartile + '</td><td>' + avg(row.mean_feature) + '</td><td>' + brl(row.mean_gmv) +
        '</td><td>' + pct(row.repeat90_rate) + '</td><td>' + number(row.n) + ' / ' + number(row.n_repeat90) + '</td></tr>').join("") + '</tbody></table></div>';
  }
  $("driverFeature").addEventListener("change", driverView);
  driverView();
  const periods = [...new Set(tables.alerts.map(row => row.period))].sort().reverse();
  $("alertPeriod").innerHTML = periods.map(period => '<option value="'+escape(period)+'">'+escape(period.slice(0,7))+'</option>').join("");
  const initial = tables.alerts.filter(row => row.metric === "gmv" && row.alert && row.previous_value > 0)
    .sort((a,b) => Math.abs(b.current_value-b.previous_value)-Math.abs(a.current_value-a.previous_value))[0];
  if (initial) $("alertPeriod").value = initial.period;
  $("alertPeriod").addEventListener("change", alertView);
  segment("grain", () => state.grain, value => {state.grain=value;drawTrend();});
  segment("dimension", () => state.dimension, value => {
    state.dimension=value;state.page=0;state.member=null;$("memberSearch").value="";
    $("memberSearch").placeholder=value === "region" ? "输入州代码" : "输入卖家 ID";
    rank();
  });
  $("indicator").addEventListener("change", drawTrend); $("range").addEventListener("change", drawTrend);
  $("rankMetric").addEventListener("change", () => {state.page=0;state.member=null;rank();});
  $("memberSearch").addEventListener("input", () => {state.page=0;rank();});
  $("previous").addEventListener("click", () => {state.page--;rank();});
  $("next").addEventListener("click", () => {state.page++;rank();});
  $("content").hidden = false;
  drawTrend(); rank(); alertView();
  let chartWidth = $("trendChart").clientWidth;
  new ResizeObserver(() => {
    const width = $("trendChart").clientWidth;
    if (width !== chartWidth) {chartWidth = width;drawTrend();}
  }).observe($("trendChart"));
})();
