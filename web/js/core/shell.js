// Sidebar, mobile top bar, page header and the notes reachable from every page.

import { app } from './context.js';
import { on, registerActions } from './events.js';
import { beijingTime, esc, fmt, wan } from './format.js';
import { showModal } from './modal.js';
import { NAV, currentId, pageInfo } from './nav.js';
import { icon, sourceMeta } from './ui.js';

export function renderChrome(id) {
  const current = pageInfo(id);
  const s = app.source;
  document.querySelector('#sidebar').innerHTML = `
    <a class="brand" href="#summary"><span class="brand-logo"><svg aria-hidden="true"><use href="#i-brand"/></svg></span><div><strong>Freightwise</strong><small>园区转运分析</small></div></a>
    <nav class="nav" aria-label="主导航">${NAV.map(
      group => `<div class="nav-group"><p class="nav-title">${group.title}</p>${group.pages
        .map(
          page =>
            `<a href="#${page.id}" title="${page.label}" class="${page.id === id ? 'active' : ''}" ${page.id === id ? 'aria-current="page"' : ''}>${icon(page.icon)}<span>${page.label}</span></a>`,
        )
        .join('')}</div>`,
    ).join('')}</nav>
    <div class="sidefoot"><button type="button" class="sourcebox" data-action="dataMethod"><b>${icon('db', true)}${monthLabel()}转运数据集</b><small>${fmt(s.parks)} 个园区 · ${fmt(s.lanes)} 条线路</small></button></div>`;
  document.querySelector('#bar').innerHTML =
    `<button type="button" class="iconbtn mobile" aria-label="打开导航" data-action="menu">${icon('menu')}</button><span>${current.group}</span>${icon('next', true)}<strong>${current.label}</strong>`;
}

function monthLabel() {
  const month = Number((app.source.start || '').slice(5, 7));
  return month ? `${month} 月` : '';
}

/**
 * Standard header for analysis pages: group name, page title, one-line purpose,
 * page controls on the right and the data-time line underneath.
 */
export function pageHeader(desc, controls = '', meta = sourceMeta()) {
  const page = pageInfo(currentId());
  return `<header class="page-head"><div><p class="page-eyebrow">${page.group}</p><h1>${page.label}</h1><p class="page-desc">${desc}</p></div>${controls ? `<div class="actions">${controls}</div>` : ''}</header><div class="page-meta" id="pageMeta">${meta}</div>`;
}

function timeDetails() {
  const s = app.source;
  showModal(
    '数据时间与回放时间',
    `<p class="explain"><b>原始到货时间</b><br>${esc(s.sourceStart)} 至 ${esc(s.sourceEnd)}。按资料包分钟记录展示，原文件没有时区字段。</p><p class="explain"><b>模拟发车范围</b><br>${esc(s.departuresStart)} 至 ${esc(s.departuresEnd)}。月底进入月台的部分货物在次日发出。</p><p class="explain"><b>分析生成时间</b><br>${beijingTime(s.generatedAt)}。来自数据库构建记录，不随页面刷新变化。</p><p class="hint">“时段与线路”的日期筛选按模拟发车时间。全月基准和九档成本对比包含月底剩货结清；原始记录和模拟车次均可查看具体时间。</p>`,
  );
}

function dataMethod() {
  const s = app.source;
  showModal(
    '数据与计算口径',
    `<p class="explain"><b>范围</b>　${esc(s.start)} 至 ${esc(s.end)}，${wan(s.boxes)} 万箱，${fmt(s.parks)} 个活跃园区，${fmt(s.lanes)} 条有向线路。数据来自赛题 F2 资料包。</p><p class="explain"><b>直发基准</b>　按同线路、同货类先到先装，满载即走；最早一箱到等待上限也要发。九档的总成本、车次、尾车数、平均装载率均与官方参考表核对。</p><p class="explain"><b>装载率</b>　实际装车箱数 ÷ 该车容量。小于 100% 计尾车；不足 50% 计低装载。运费按趟计，并非全部低装载运费都可节省。</p><p class="explain"><b>分时统计</b>　线路明细按直发车的发车小时合并全月数据。等待诊断额外观察 20 分钟，只用于解释原因。</p><p class="explain"><b>拼车证据</b>　全网事后配对与两条线路的局部规则回放均为 60 分钟档。前者是已知全月信息下的机会，后者由官方校验程序核对车次可行性。</p><p class="hint">分析生成 ${beijingTime(s.generatedAt)}</p>`,
  );
}

registerActions({
  menu: () => document.body.classList.toggle('navopen'),
  timeDetails,
  dataMethod,
});

on('click', '#sidebar a, #sidebar button', () => document.body.classList.remove('navopen'));
on('click', '#shade', () => document.body.classList.remove('navopen'));
