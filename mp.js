// ── Dados do multiparâmetro Hanna HI98194 ─────────────────────────────────────
// Lê os arquivos LOGxxx.LOG gravados na memória do MP (aparece como unidade USB),
// acha a OS pelo registro de saída do equipamento e salva a planilha na pasta da OS.
// Conversões conferidas com o software HI9298194 (pH, ORP e CE idênticos; temp. ±0,01 °C).
(function () {
const MP_VERSAO = 'Controle de Equipamentos · Dados MP v1.0';
const $m  = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const num = s => parseFloat(String(s).replace(',', '.'));
const pad = n => String(n).padStart(2, '0');
const s24 = (b, i) => { const v = b[i] | b[i+1] << 8 | b[i+2] << 16; return v & 0x800000 ? v - 0x1000000 : v; };
const T0  = Date.UTC(2000, 0, 1);
const fd  = d => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth()+1)}/${d.getUTCFullYear()}`;
const fh  = d => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}`;
const nf  = (v, d) => v.toFixed(d).replace('.', ',');

let lotes = [], raiz = null, pastasOS = [], iniciado = false;
let mpDir = null;   // unidade do MP aberta com permissão de alteração (permite apagar depois de salvar)
const iguais = (a, b) => { a = new Uint8Array(a); b = new Uint8Array(b); if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const pref = (k, d) => { try { const v = localStorage.getItem('dadosmp-' + k); return v === null ? d : v === '1'; } catch (_) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('dadosmp-' + k, v ? '1' : '0'); } catch (_) {} };

// ── Leitura do arquivo .LOG ──
function parseLog(nome, buf) {
  const b = new Uint8Array(buf);
  if (b.length < 16) return null;
  let h = ''; for (let i = 0; i < 16 && b[i]; i++) h += String.fromCharCode(b[i]);
  if (!h.startsWith('Meter')) return null;
  const dv = new DataView(buf), rows = [];
  for (let k = 0; k < Math.floor((b.length - 16) / 70); k++) {
    const o = 16 + k * 70, raw = [0,1,2,3,4,5].map(j => s24(b, o + 14 + j * 3));
    rows.push({ d: new Date(T0 + dv.getUint32(o, true) * 1000), t: 5.55697962e-5 * raw[0] - 17.7884926, ph: raw[2] / 1e4, orp: raw[3] / 1000, ec: raw[4] / 10 });
  }
  return { nomeOriginal: nome, bruto: buf, arquivo: nome.replace(/\.log$/i, ''), poco: (h.split('\n')[1] || '').trim(), rows, on: true, os: '', tec: '', reg: null, osManual: false, tecManual: false };
}
function vals(r) {
  const tc = num($m('mp-tc').value) || 0, tr = num($m('mp-tr').value) || 25;
  return { t: Math.round(r.t * 100) / 100, ph: Math.round(r.ph * 100 + 1e-9) / 100, orp: Math.round(r.orp * 10) / 10, ec: Math.round(r.ec / (1 + tc / 100 * (r.t - tr))) };
}
function estab(rows) {
  if (rows.length < 3) return null;
  const v = rows.slice(-3).map(vals);
  const c = { t: num($m('mp-cT').value), ph: num($m('mp-cP').value), orp: num($m('mp-cO').value), ec: num($m('mp-cE').value) };
  const f = { t: false, ph: false, orp: false, ec: false };
  for (let i = 1; i < 3; i++) {
    for (const k of ['t','ph','orp']) if (Math.abs(v[i][k] - v[i-1][k]) > c[k] + 1e-9) f[k] = true;
    if (v[i-1].ec > 0 && Math.abs(v[i].ec - v[i-1].ec) / v[i-1].ec * 100 > c.ec + 1e-9) f.ec = true;
  }
  return { ok: !Object.values(f).some(Boolean), f };
}

// ── Registro de saída → OS ──
function regDoDia(mp, dia) {
  return records.find(r => r.equipamento === mp && r.data_saida <= dia && (!r.data_retorno || r.data_retorno >= dia));
}
function osDoTexto(t) {
  t = String(t || '');
  const a = t.match(/\b(20\d{2}\.\d{4})\b/);
  if (a) { const h = pastasOS.find(d => d.includes(a[1])); if (h) return h; }
  const nums = [...t.matchAll(/OS\s*[-:nº°.]*\s*(\d{3,5})/gi), ...t.replace(/\b20\d{2}\.\d{4}\b/g, '').matchAll(/\b(\d{4})\b/g)].map(m => m[1]);
  for (const n of nums) { const h = pastasOS.find(d => d.startsWith(`OS ${n} `) || d === `OS ${n}`); if (h) return h; }
  return '';
}
function vincular() {
  const mp = $m('mp-equip').value;
  for (const l of lotes) {
    if (!l.rows.length) continue;
    l.reg = mp ? regDoDia(mp, iso(l.rows[0].d)) || null : null;
    if (!l.tecManual) l.tec = l.reg?.tecnico || '';
    if (!l.osManual)  l.os  = l.reg ? osDoTexto(l.reg.projeto) : '';
  }
}

// ── Pasta "OS e Relatórios" (File System Access, memorizada no IndexedDB) ──
const idb = () => new Promise((ok, no) => { const q = indexedDB.open('dados-mp', 1); q.onupgradeneeded = () => q.result.createObjectStore('h'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
async function kv(k, v) {
  const db = await idb();
  return new Promise(ok => { const st = db.transaction('h', v === undefined ? 'readonly' : 'readwrite').objectStore('h'); const q = v === undefined ? st.get(k) : st.put(v, k); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); });
}
async function listarOS() {
  pastasOS = [];
  for await (const [n, h] of raiz.entries()) if (h.kind === 'directory' && /^OS \d+/.test(n)) pastasOS.push(n);
  pastasOS.sort((a, b) => parseInt(b.slice(3)) - parseInt(a.slice(3)));
  $m('mp-pasta-info').innerHTML = `<span style="color:var(--green);font-weight:600">${esc(raiz.name)}</span> · ${pastasOS.length} pastas de OS`;
  $m('mp-btn-pasta').textContent = 'Trocar pasta';
  $m('mp-btn-pasta').onclick = escolherPasta;
  vincular(); renderLotes();
}
async function escolherPasta() {
  if (!window.showDirectoryPicker) { showToast('Este navegador não grava em pastas. Use o Edge ou o Chrome no computador.', true); return; }
  try { raiz = await showDirectoryPicker({ id: 'os-relatorios', mode: 'readwrite' }); await kv('raiz', raiz); await listarOS(); } catch (_) {}
}
async function restaurarPasta() {
  try {
    const h = await kv('raiz'); if (!h) return;
    if (await h.queryPermission({ mode: 'readwrite' }) === 'granted') { raiz = h; await listarOS(); return; }
    $m('mp-btn-pasta').textContent = `Reconectar "${h.name}"`;
    $m('mp-btn-pasta').onclick = async () => { if (await h.requestPermission({ mode: 'readwrite' }) === 'granted') { raiz = h; await listarOS(); } };
  } catch (_) {}
}

// ── Tela ──
function preencherEquip() {
  const sel = $m('mp-equip'), atual = sel.value || (() => { try { return localStorage.getItem('dadosmp-equip') || ''; } catch (_) { return ''; } })();
  const mps = equipamentos.filter(e => isMP(e.codigo)).sort((a, b) => a.codigo.localeCompare(b.codigo));
  sel.innerHTML = '<option value="">Selecione o MP...</option>' + mps.map(e => `<option${e.codigo === atual ? ' selected' : ''}>${esc(e.codigo)}</option>`).join('');
  infoEquip();
}
function infoEquip() {
  const e = equipamentos.find(x => x.codigo === $m('mp-equip').value);
  $m('mp-equip-info').textContent = e ? [e.modelo, e.numero_serie && 'Série ' + e.numero_serie, 'Calibração: ' + calibracaoLabel(e.validade_calibracao)].filter(Boolean).join(' · ') : '';
}
function renderStatsMp(cheios) {
  const el = $m('mp-stats'); if (!el) return;
  const est = cheios.filter(l => estab(l.rows)?.ok).length;
  const sel = cheios.filter(l => l.on);
  const comOS = sel.filter(l => l.os).length;
  const nOS = new Set(sel.map(l => l.os).filter(Boolean)).size;
  el.innerHTML = `
    <div class="stat"><div class="stat-label">Poços lidos</div><div class="stat-value">${cheios.length}</div></div>
    <div class="stat"><div class="stat-label">Leituras</div><div class="stat-value blue">${cheios.reduce((t, l) => t + l.rows.length, 0)}</div></div>
    <div class="stat"><div class="stat-label">Estabilizados</div><div class="stat-value ${est === cheios.length && est ? 'green' : 'amber'}">${est}/${cheios.length}</div></div>
    <div class="stat"><div class="stat-label">Com OS definida</div><div class="stat-value ${comOS === sel.length && sel.length ? 'green' : sel.length ? 'red' : ''}">${comOS}/${sel.length}</div></div>
    <div class="stat"><div class="stat-label">Pastas de OS</div><div class="stat-value">${nOS}</div></div>`;
}
function renderLotes() {
  const el = $m('mp-lotes'), cheios = lotes.filter(l => l.rows.length);
  renderStatsMp(cheios);
  if (!cheios.length) { el.className = ''; el.innerHTML = `<div class="empty">${lotes.length ? 'Os arquivos abertos não têm leituras.' : 'Nenhum arquivo aberto.'}</div>`; atualizarBotoes(); return; }
  el.className = 'qa-grid mp-grid';
  const eq = equipamentos.find(x => x.codigo === $m('mp-equip').value);
  const opts = sel => '<option value="">— escolher OS —</option>' + pastasOS.map(d => `<option${d === sel ? ' selected' : ''}>${esc(d)}</option>`).join('') + (sel && !pastasOS.includes(sel) ? `<option selected>${esc(sel)}</option>` : '');
  el.innerHTML = cheios.map((l, i) => {
    const s = estab(l.rows), d0 = l.rows[0].d, d1 = l.rows[l.rows.length - 1].d, dia = iso(d0);
    const venc = eq?.validade_calibracao && eq.validade_calibracao < dia;
    const cls = !l.on ? 'st-off' : (venc || !s) ? 'st-vencido' : s.ok ? 'st-disponivel' : 'st-atraso';
    const st = s ? (s.ok ? 'Estabilizado' : 'Não estabilizou') : 'Menos de 3 leituras';
    const reg = l.reg ? `<div class="mp-sub">Saída: ${esc(l.reg.projeto || 'sem projeto')}</div>` : ($m('mp-equip').value ? '<div class="mp-alerta">Sem registro de saída deste MP na data</div>' : '');
    const v = vals(l.rows[l.rows.length - 1]);
    const tb = l.rows.map((r, k) => { const v = vals(r), ult = k >= l.rows.length - 3, x = f => ult && s && s.f[f] ? ' mp-x' : '';
      return `<tr><td>${fh(r.d)}</td><td class="mp-n${x('t')}">${nf(v.t,2)}</td><td class="mp-n${x('ph')}">${nf(v.ph,2)}</td><td class="mp-n${x('orp')}">${nf(v.orp,1)}</td><td class="mp-n${x('ec')}">${v.ec}</td></tr>`; }).join('');
    return `<div class="qa-card mp-card ${cls}">
      <div class="qa-top"><label class="mp-poco"><input type="checkbox" data-on="${i}"${l.on ? ' checked' : ''} aria-label="Incluir ${esc(l.poco)}"> <span class="qa-code">${esc(l.poco || '(sem nome)')}</span></label><span class="qa-dot"></span></div>
      <div class="qa-sub">${esc(l.arquivo)} · ${fd(d0)} · ${fh(d0).slice(0,5)}–${fh(d1).slice(0,5)} · ${l.rows.length} leituras</div>
      <div class="mp-ult">Última: <b>${nf(v.t,2)} °C</b> · pH <b>${nf(v.ph,2)}</b> · ORP <b>${nf(v.orp,1)}</b> · CE <b>${v.ec}</b></div>
      <div class="qa-status">${st}${venc ? ' · calibração vencida' : ''}</div>
      <label class="mp-campo">Técnico<input type="text" data-tec="${i}" value="${esc(l.tec)}"></label>
      <label class="mp-campo">OS<select data-os="${i}">${opts(l.os)}</select></label>
      ${reg}
      <details><summary>Ver leituras</summary><div class="scroll"><table class="records-table"><thead><tr><th>Hora</th><th>Temp (°C)</th><th>pH</th><th>ORP (mV)</th><th>CE (µS/cm)</th></tr></thead><tbody>${tb}</tbody></table></div></details>
    </div>`;
  }).join('');
  atualizarBotoes();
}
function atualizarBotoes() {
  const sel = lotes.filter(l => l.rows.length && l.on), mp = $m('mp-equip').value;
  $m('mp-btn-baixar').disabled = !sel.length || !mp;
  $m('mp-btn-salvar').disabled = !sel.length || !mp || !raiz || sel.some(l => !l.os);
}

// ── Planilha ──
function planilha(lista, os) {
  const mp = $m('mp-equip').value, e = equipamentos.find(x => x.codigo === mp) || {}, wb = XLSX.utils.book_new();
  const br = d => d ? d.split('-').reverse().join('/') : '';
  const resumo = [['Dados do multiparâmetro HI98194'], [], ['OS', os || ''], ['Equipamento', mp], ['Modelo', e.modelo || 'HI98194'], ['Nº de série', e.numero_serie || ''], ['Validade da calibração', br(e.validade_calibracao)],
    ['Coef. temp. CE (%/°C)', num($m('mp-tc').value)], ['Temp. referência (°C)', num($m('mp-tr').value)], ['Gerado em', new Date().toLocaleString('pt-BR')], ['Gerado por', MP_VERSAO], [],
    ['Poço', 'Arquivo', 'Data', 'Início', 'Fim', 'Leituras', 'Técnico', 'Estabilização', 'Temp (°C)', 'pH', 'ORP (mV)', 'CE (µS/cm)']];
  for (const l of lista) {
    const s = estab(l.rows), v = vals(l.rows[l.rows.length - 1]);
    resumo.push([l.poco, l.arquivo, fd(l.rows[0].d), fh(l.rows[0].d), fh(l.rows[l.rows.length - 1].d), l.rows.length, l.tec, s ? (s.ok ? 'Estabilizado' : 'Não estabilizou') : 'Menos de 3 leituras', v.t, v.ph, v.orp, v.ec]);
  }
  resumo.push([], ['Valores do resumo = última leitura de cada poço.']);
  const ws = XLSX.utils.aoa_to_sheet(resumo);
  ws['!cols'] = [24,12,12,10,10,9,16,18,10,8,10,11].map(w => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, ws, 'Resumo');
  const usados = new Set(['Resumo']);
  for (const l of lista) {
    let n = (l.poco || l.arquivo).replace(/[\\\/?*\[\]:]/g, '-').slice(0, 28) || l.arquivo, k = 2;
    while (usados.has(n)) n = n.slice(0, 26) + '_' + k++;
    usados.add(n);
    const a = [['Poço', l.poco], ['OS', os || ''], ['Equipamento', mp], ['Técnico', l.tec], ['Arquivo', l.arquivo], [], ['Data', 'Hora', 'Temp (°C)', 'pH', 'ORP (mV)', 'CE (µS/cm)']];
    for (const r of l.rows) { const v = vals(r); a.push([fd(r.d), fh(r.d), v.t, v.ph, v.orp, v.ec]); }
    const w = XLSX.utils.aoa_to_sheet(a); w['!cols'] = [12,10,10,8,10,11].map(x => ({ wch: x }));
    XLSX.utils.book_append_sheet(wb, w, n);
  }
  return wb;
}
const nomeArq = (lista, os) => { const n = (os.match(/^OS (\d+)/) || [])[1]; return `${n ? 'OS ' + n + ' - ' : ''}${$m('mp-equip').value} - ${iso(lista[0].rows[0].d)}.xlsx`; };
const logMp = (t, c) => { const d = document.createElement('div'); d.className = c || ''; d.textContent = t; $m('mp-log').append(d); };
function agrupar() { const g = {}; for (const l of lotes.filter(x => x.rows.length && x.on)) (g[l.os] = g[l.os] || []).push(l); return g; }

// Guarda os arquivos .LOG originais em <OS>/<subpasta>/brutos (não sobrescreve um arquivo diferente)
// e confere a cópia byte a byte. Devolve os lotes cuja cópia foi conferida.
async function salvarBrutos(dir, lista) {
  const b = await dir.getDirectoryHandle('brutos', { create: true });
  const conferidos = [];
  for (const l of lista) {
    const base = l.nomeOriginal.replace(/\.log$/i, ''), ext = (l.nomeOriginal.match(/\.log$/i) || ['.LOG'])[0];
    let nome = l.nomeOriginal, k = 2, igual = false;
    while (true) {
      try {
        const f = await (await b.getFileHandle(nome)).getFile();
        if (iguais(await f.arrayBuffer(), l.bruto)) { igual = true; break; }
        nome = `${base} (${k++})${ext}`;
      } catch (_) { break; }
    }
    if (!igual) { const w = await (await b.getFileHandle(nome, { create: true })).createWritable(); await w.write(l.bruto); await w.close(); }
    const copia = await (await b.getFileHandle(nome)).getFile();
    if (iguais(await copia.arrayBuffer(), l.bruto)) { l.copiaConferida = `brutos/${nome}`; conferidos.push(l); }
  }
  return conferidos;
}

// Apaga do MP os .LOG cuja planilha foi salva e cuja cópia em "brutos" foi conferida
async function apagarDoMp(lista) {
  if (!mpDir || !$m('mp-apagar').checked) return;
  const alvo = lista.filter(l => l.doMp && l.copiaConferida);
  if (!alvo.length) return;
  if ($m('mp-confirmar').checked && !confirm(`Apagar ${alvo.length} arquivo(s) do MP?\n\n${alvo.map(l => `${l.nomeOriginal} (${l.poco})`).join('\n')}\n\nAs cópias já estão salvas em "brutos" na pasta da OS.`)) { logMp('Nada foi apagado do MP.'); return; }
  try { if (await mpDir.requestPermission({ mode: 'readwrite' }) !== 'granted') { logMp('✗ Sem permissão para apagar no MP. Apague à mão pelo D:.', 'bad'); return; } } catch (_) {}
  let n = 0;
  for (const l of alvo) {
    try {
      const atual = await (await mpDir.getFileHandle(l.nomeOriginal)).getFile();
      if (!iguais(await atual.arrayBuffer(), l.bruto)) { logMp(`✗ ${l.nomeOriginal} mudou no MP depois de lido; não foi apagado.`, 'bad'); continue; }
      await mpDir.removeEntry(l.nomeOriginal);
      l.apagado = true; n++;
    } catch (err) { logMp(`✗ ${l.nomeOriginal}: não foi possível apagar (${err.message || err}).`, 'bad'); }
  }
  if (n) logMp(`🗑 ${n} arquivo(s) apagado(s) do MP: ${alvo.filter(l => l.apagado).map(l => l.nomeOriginal).join(', ')}`, 'ok');
}

async function salvar() {
  if (typeof XLSX === 'undefined') { showToast('Gerador de planilhas não carregou. Verifique a internet.', true); return; }
  $m('mp-log').textContent = '';
  try { if (await raiz.requestPermission({ mode: 'readwrite' }) !== 'granted') { showToast('Permissão de gravação negada.', true); return; } } catch (_) {}
  setLoading(true);
  let ok = 0, erro = 0;
  const salvos = [];
  for (const [os, lista] of Object.entries(agrupar())) {
    try {
      let dir = await raiz.getDirectoryHandle(os);
      const sub = $m('mp-sub').value.trim();
      if (sub) dir = await dir.getDirectoryHandle(sub, { create: true });
      let nome = nomeArq(lista, os), k = 2;
      while (true) { try { await dir.getFileHandle(nome); nome = nomeArq(lista, os).replace(/\.xlsx$/, ` (${k++}).xlsx`); } catch (_) { break; } }
      const dados = XLSX.write(planilha(lista, os), { bookType: 'xlsx', type: 'array' });
      const w = await (await dir.getFileHandle(nome, { create: true })).createWritable();
      await w.write(dados); await w.close();
      const conf = await salvarBrutos(dir, lista);
      salvos.push(...conf);
      logMp(`✓ ${os}${sub ? ' › ' + sub : ''} › ${nome}  (${lista.map(l => l.poco).join(', ')}) + ${conf.length} .LOG em brutos`, 'ok'); ok++;
    } catch (err) { logMp(`✗ ${os}: ${err.message || err}`, 'bad'); erro++; }
  }
  setLoading(false);
  showToast(erro ? `${ok} planilha(s) salva(s), ${erro} com erro.` : `${ok} planilha(s) salva(s) nas pastas das OS.`, !!erro);
  await apagarDoMp(salvos);
  if (salvos.some(l => l.apagado)) { lotes = lotes.filter(l => !l.apagado); renderLotes(); }
}
function baixar() {
  if (typeof XLSX === 'undefined') { showToast('Gerador de planilhas não carregou. Verifique a internet.', true); return; }
  for (const [os, lista] of Object.entries(agrupar())) XLSX.writeFile(planilha(lista, os), nomeArq(lista, os));
}

async function abrirUnidadeMp() {
  if (!window.showDirectoryPicker) { showToast('Este navegador não abre pastas. Use o Edge ou o Chrome no computador.', true); return; }
  let d;
  try { d = await showDirectoryPicker({ id: 'unidade-mp', mode: 'readwrite' }); }
  catch (err) { if (err.name !== 'AbortError') showToast('O navegador não deixou abrir essa unidade. Use "Escolher arquivos" e apague à mão pelo D:.', true); return; }
  const files = [];
  for await (const [n, h] of d.entries()) if (h.kind === 'file' && /\.log$/i.test(n)) files.push(await h.getFile());
  if (!files.length) { showToast(`Nenhum arquivo .LOG em "${d.name}". Escolha a unidade do MP (ex.: D:).`, true); return; }
  mpDir = d;
  $m('mp-files').value = '';
  await abrirArquivos(files, true);
  $m('mp-unidade-info').textContent = `Lido de ${d.name || 'unidade do MP'} · os arquivos podem ser apagados do MP depois de salvos.`;
}

async function abrirArquivos(files, doMp = false) {
  if (!doMp) { mpDir = null; const i = $m('mp-unidade-info'); if (i) i.textContent = 'Arquivos escolhidos um a um: não serão apagados do MP.'; }
  const out = [];
  for (const f of files) { if (!/\.log$/i.test(f.name)) continue; const p = parseLog(f.name, await f.arrayBuffer()); if (p) { p.doMp = doMp; out.push(p); } }
  out.sort((a, b) => a.arquivo.localeCompare(b.arquivo));
  lotes = out; vincular(); renderLotes();
  const n = out.filter(l => l.rows.length).length;
  showToast(out.length ? `${out.length} arquivo(s) lido(s), ${n} com leituras.` : 'Nenhum arquivo .LOG válido.', !out.length);
}

function iniciar() {
  iniciado = true;
  // Botão para abrir a unidade do MP (permite apagar depois de salvar)
  $m('mp-files').insertAdjacentHTML('beforebegin', '<div class="mp-pasta-row" style="margin-bottom:6px"><button class="btn primary small" id="mp-btn-unidade" type="button">Abrir unidade do MP (D:)</button><span class="field-hint">ou escolha os arquivos:</span></div>');
  $m('mp-files').insertAdjacentHTML('afterend', '<span class="field-hint" id="mp-unidade-info"></span>');
  $m('mp-btn-unidade').onclick = abrirUnidadeMp;
  $m('mp-btn-salvar').parentElement.insertAdjacentHTML('beforebegin', `<div class="mp-opcoes">
    <label><input type="checkbox" id="mp-apagar"${pref('apagar', true) ? ' checked' : ''}> Apagar do MP depois de salvar (só quando aberto pela unidade)</label>
    <label><input type="checkbox" id="mp-confirmar"${pref('confirmar', true) ? ' checked' : ''}> Perguntar antes de apagar</label></div>`);
  $m('mp-apagar').addEventListener('change', e => { setPref('apagar', e.target.checked); $m('mp-confirmar').disabled = !e.target.checked; });
  $m('mp-confirmar').addEventListener('change', e => setPref('confirmar', e.target.checked));
  $m('mp-confirmar').disabled = !$m('mp-apagar').checked;
  $m('mp-files').addEventListener('change', e => abrirArquivos([...e.target.files]));
  $m('mp-equip').addEventListener('change', () => { try { localStorage.setItem('dadosmp-equip', $m('mp-equip').value); } catch (_) {} infoEquip(); vincular(); renderLotes(); });
  $m('mp-btn-pasta').onclick = escolherPasta;
  $m('mp-btn-salvar').onclick = salvar;
  $m('mp-btn-baixar').onclick = baixar;
  ['mp-tc','mp-tr','mp-cT','mp-cP','mp-cO','mp-cE'].forEach(id => $m(id).addEventListener('change', renderLotes));
  const lt = $m('mp-lotes'), cheios = () => lotes.filter(l => l.rows.length);
  lt.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.on)  cheios()[+t.dataset.on].on = t.checked;
    if (t.dataset.os)  { const l = cheios()[+t.dataset.os]; l.os = t.value; l.osManual = true; }
    if (t.dataset.on || t.dataset.os) renderLotes(); else atualizarBotoes();
  });
  lt.addEventListener('input', e => { const t = e.target; if (t.dataset.tec) { const l = cheios()[+t.dataset.tec]; l.tec = t.value; l.tecManual = true; } });
  restaurarPasta();
}

window.renderDadosMp = function () {
  if (!iniciado) iniciar();
  preencherEquip(); vincular(); renderLotes();
};

// Estilos da aba
const css = document.createElement('style');
css.textContent = `
.mp-pasta-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.mp-config{margin-top:1rem}
.mp-config summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--gray-500)}
#mp-lotes .records-table td{white-space:nowrap}
#mp-lotes .records-table td.mp-n{text-align:right;font-variant-numeric:tabular-nums}
#mp-lotes .records-table td.mp-x{color:var(--red);font-weight:700}
#mp-lotes .mp-inner td{background:var(--gray-50)}
#mp-lotes details summary{cursor:pointer;font-size:11px;color:var(--gray-500)}
.mp-sub{font-size:11px;color:var(--gray-500);white-space:normal}
.mp-alerta{font-size:11px;color:var(--red);white-space:normal}
#mp-log{margin-top:10px;font-size:13px}
#mp-log .ok{color:var(--green)}#mp-log .bad{color:var(--red)}
#sec-dadosmp .btn:disabled{opacity:.45;cursor:default}
.mp-grid{grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px}
.mp-card{cursor:default;gap:5px}
.mp-card:hover{transform:none}
.mp-card.st-off{opacity:.55}
.mp-card.st-off .qa-status{color:var(--gray-500)}
.mp-card.st-off .qa-dot{background:var(--gray-300)}
.mp-card.st-disponivel .qa-status{color:var(--green)}
.mp-poco{display:inline-flex;align-items:center;gap:6px;cursor:pointer}
.mp-ult{font-size:11px;color:var(--gray-600)}
.mp-campo{display:grid;grid-template-columns:52px 1fr;align-items:center;gap:6px;font-size:11px;font-weight:600;color:var(--gray-500)}
.mp-campo input,.mp-campo select{width:100%;max-width:none;font-size:12px;padding:5px 7px}
.mp-card details summary{cursor:pointer;font-size:11px;color:var(--gray-500)}
.mp-card .records-table td{padding:4px 6px}
.mp-opcoes{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:12px;font-size:12px;color:var(--gray-600)}
.mp-opcoes label{display:inline-flex;align-items:center;gap:6px;cursor:pointer}`;
document.head.appendChild(css);

// Renderiza a aba quando ela estiver ativa (sem alterar o app.js)
const renderOriginal = window.renderActiveSection;
window.renderActiveSection = function () {
  renderOriginal();
  if (document.getElementById('sec-dadosmp')?.classList.contains('active')) window.renderDadosMp();
};

window.__mpTeste = { parseLog, vals, osDoTexto, setPastas: p => pastasOS = p };
})();
