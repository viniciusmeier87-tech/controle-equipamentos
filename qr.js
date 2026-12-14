// ══════════════════════════════════════════════════════════════════════════════
//  Módulo Leitor QR · Acesso Rápido · Etiquetas
//  Integrado ao Controle de Equipamentos (usa as mesmas tabelas do Supabase:
//  equipamentos, registros, tecnicos). Depende de app.js (carregado antes).
// ══════════════════════════════════════════════════════════════════════════════

const CATEGORIAS = {
  MP:  'Multiparâmetros',
  TB:  'Turbidímetros',
  DH:  'Medidores DH',
  CC:  'Unidades CC',
  VAP: 'Equip. Vapor'
};
const CATEGORIA_SINGULAR = {
  MP: 'Multiparâmetro', TB: 'Turbidímetro', DH: 'Medidor DH', CC: 'Unidade CC', VAP: 'Equipamento Vapor'
};

let qrScanner        = null;   // instância Html5Qrcode
let qrScannerAtivo   = false;
let leitorFiltroCat  = '';
let etqFiltroCat     = '';
let etqSelecionadas  = new Set();
let saidaRapidaEquip = null;
let deepLinkTratado  = false;

// ── Helpers ───────────────────────────────────────────────────────────────────
function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
function prefixoEquip(codigo) {
  const m = String(codigo || '').toUpperCase().match(/^[A-Z]+/);
  return m ? m[0] : 'OUTROS';
}
function nomeCategoria(prefixo, singular = false) {
  return (singular ? CATEGORIA_SINGULAR : CATEGORIAS)[prefixo] || prefixo;
}
function registroAberto(codigo) {
  return records.find(r => r.equipamento === codigo && !r.data_retorno) || null;
}

// Situação de um equipamento para o acesso rápido
function situacaoEquip(eq) {
  const rec = registroAberto(eq.codigo);
  const stCal = statusCalibracao(eq.validade_calibracao);
  if (rec) {
    const atraso = diasEmUso(rec.data_saida) > 5;
    return { key: atraso ? 'atraso' : 'campo', label: atraso ? `Em campo · ${diasEmUso(rec.data_saida)} dias` : 'Em campo', rec };
  }
  if (stCal === 'vencido') return { key: 'vencido', label: 'Calib. vencida', rec: null };
  if (stCal === 'alerta')  return { key: 'alerta',  label: 'Calib. expirando', rec: null };
  return { key: 'disponivel', label: 'Disponível', rec: null };
}

// Chave normalizada: "ELLU-MP-002", "mp002", "MP-2" → "MP2"
function chaveCodigo(txt) {
  const s = String(txt || '').toUpperCase().replace(/^ELLU[-_ ]?/, '').replace(/[^A-Z0-9]/g, '');
  const m = s.match(/^([A-Z]+)0*(\d+)([A-Z]*)$/);
  return m ? `${m[1]}${m[2]}${m[3]}` : s;
}

// Resolve texto lido (QR, link ou digitado) para um equipamento cadastrado
function resolverCodigo(raw) {
  let txt = String(raw || '').trim();
  if (!txt) return null;
  // QR com link do app: ...?equip=MP-002
  try {
    if (/^https?:\/\//i.test(txt)) {
      const u = new URL(txt);
      const p = u.searchParams.get('equip');
      if (p) txt = p;
    }
  } catch (_) {}
  const up = txt.toUpperCase().replace(/^ELLU[-_ ]?/, '');
  const exato = equipamentos.find(e => e.codigo.toUpperCase() === up);
  if (exato) return exato;
  const k = chaveCodigo(up);
  const achados = equipamentos.filter(e => chaveCodigo(e.codigo) === k);
  return achados.length === 1 ? achados[0] : null;
}

function urlEquip(codigo) {
  return `${location.origin}${location.pathname}?equip=${encodeURIComponent(codigo)}`;
}
function qrSvg(texto) {
  const qr = qrcode(0, 'M');
  qr.addData(texto);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
}

function chipsCategoria(containerId, atual, onClickFn) {
  const cont = {};
  equipamentos.forEach(e => { const p = prefixoEquip(e.codigo); cont[p] = (cont[p] || 0) + 1; });
  const ordem = Object.keys(CATEGORIAS).filter(p => cont[p]).concat(Object.keys(cont).filter(p => !CATEGORIAS[p]).sort());
  const chips = [`<button class="cat-chip ${atual === '' ? 'active' : ''}" onclick="${onClickFn}('')">Todos <span>${equipamentos.length}</span></button>`]
    .concat(ordem.map(p => `<button class="cat-chip ${atual === p ? 'active' : ''}" onclick="${onClickFn}('${p}')">${escHtml(nomeCategoria(p))} <span>${cont[p]}</span></button>`));
  document.getElementById(containerId).innerHTML = chips.join('');
}

// ══════════════════════════════════════════════════════════════════════════════
//  LEITOR & ACESSO RÁPIDO
// ══════════════════════════════════════════════════════════════════════════════
function renderLeitor() {
  const sits = equipamentos.map(situacaoEquip);
  const n = k => sits.filter(s => s.key === k).length;
  document.getElementById('leitor-stats').innerHTML = `
    <div class="stat"><div class="stat-label">Total ativos</div><div class="stat-value">${equipamentos.length}</div></div>
    <div class="stat"><div class="stat-label">Disponíveis</div><div class="stat-value green">${n('disponivel') + n('alerta')}</div></div>
    <div class="stat"><div class="stat-label">Em campo</div><div class="stat-value blue">${n('campo') + n('atraso')}</div></div>
    <div class="stat"><div class="stat-label">Calib. vencida</div><div class="stat-value ${n('vencido') ? 'red' : ''}">${n('vencido')}</div></div>
  `;

  chipsCategoria('leitor-cats', leitorFiltroCat, 'setLeitorCat');

  const lista = equipamentos
    .filter(e => !leitorFiltroCat || prefixoEquip(e.codigo) === leitorFiltroCat)
    .slice().sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));

  const grid = document.getElementById('leitor-grid');
  if (!lista.length) { grid.innerHTML = '<div class="empty">Nenhum equipamento cadastrado.</div>'; return; }
  grid.innerHTML = lista.map(e => {
    const s = situacaoEquip(e);
    const sub = s.rec
      ? `${escHtml(s.rec.tecnico)} · ${escHtml(s.rec.projeto || 'sem projeto')}`
      : escHtml(e.modelo || nomeCategoria(prefixoEquip(e.codigo), true));
    return `<button class="qa-card st-${s.key}" onclick="abrirAcaoEquip('${escHtml(e.codigo).replace(/'/g, "\\'")}')" title="${s.rec ? 'Registrar devolução' : 'Registrar saída'}">
      <div class="qa-top"><span class="qa-code">${escHtml(e.codigo)}</span><span class="qa-dot"></span></div>
      <div class="qa-sub">${sub}</div>
      <div class="qa-status">${escHtml(s.label)}</div>
    </button>`;
  }).join('');
}

function setLeitorCat(p) { leitorFiltroCat = p; renderLeitor(); }

function acessarCodigoManual() {
  const inp = document.getElementById('qr-manual');
  const eq = resolverCodigo(inp.value);
  if (!eq) {
    inp.classList.add('error-field');
    showToast(`Código "${inp.value.trim() || '—'}" não encontrado no cadastro.`, true);
    return;
  }
  inp.classList.remove('error-field');
  inp.value = '';
  abrirAcaoEquip(eq.codigo);
}

// Decide automaticamente: em campo → devolução; disponível → saída
function abrirAcaoEquip(codigo) {
  const eq = equipamentos.find(e => e.codigo === codigo) || resolverCodigo(codigo);
  if (!eq) { showToast(`Equipamento ${codigo} não cadastrado.`, true); return; }
  const rec = registroAberto(eq.codigo);
  if (rec) { abrirModalDevolucao(rec.id); return; }
  if (equipBloqueado(eq.codigo)) {
    showToast(`🔒 ${eq.codigo} bloqueado: calibração vencida em ${formatDate(eq.validade_calibracao)}.`, true);
    return;
  }
  abrirSaidaRapida(eq);
}

// ── Câmera ────────────────────────────────────────────────────────────────────
async function toggleCamera() {
  if (qrScannerAtivo) { await pararCamera(); return; }
  if (typeof Html5Qrcode === 'undefined') { showToast('Leitor de QR indisponível (biblioteca não carregou).', true); return; }
  const btn = document.getElementById('btn-camera');
  document.getElementById('qr-placeholder').style.display = 'none';
  try {
    if (!qrScanner) qrScanner = new Html5Qrcode('qr-reader', { verbose: false });
    await qrScanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.7); return { width: s, height: s }; } },
      onQrLido,
      () => {}
    );
    qrScannerAtivo = true;
    btn.textContent = 'Fechar câmera';
    btn.classList.replace('primary', 'secondary');
  } catch (err) {
    console.error(err);
    document.getElementById('qr-placeholder').style.display = 'flex';
    showToast('Não foi possível abrir a câmera. Verifique a permissão do navegador.', true);
  }
}

async function pararCamera() {
  if (qrScanner && qrScannerAtivo) {
    try { await qrScanner.stop(); qrScanner.clear(); } catch (_) {}
  }
  qrScannerAtivo = false;
  const btn = document.getElementById('btn-camera');
  if (btn) { btn.textContent = 'Abrir câmera'; btn.classList.replace('secondary', 'primary'); }
  const ph = document.getElementById('qr-placeholder');
  if (ph) ph.style.display = 'flex';
}

async function onQrLido(texto) {
  if (!qrScannerAtivo) return;
  await pararCamera();
  if (navigator.vibrate) navigator.vibrate(120);
  const eq = resolverCodigo(texto);
  if (!eq) { showToast(`QR lido ("${String(texto).slice(0, 40)}") não corresponde a nenhum equipamento.`, true); return; }
  showToast(`QR lido: ${eq.codigo}`);
  abrirAcaoEquip(eq.codigo);
}

// ── Modal saída rápida ───────────────────────────────────────────────────────
function abrirSaidaRapida(eq) {
  saidaRapidaEquip = eq.codigo;
  const stCal = statusCalibracao(eq.validade_calibracao);
  const calTxt = eq.validade_calibracao ? `${formatDate(eq.validade_calibracao)} (${calibracaoLabel(eq.validade_calibracao)})` : 'Sem calibração registrada';
  document.getElementById('sr-equip-info').innerHTML = `
    <div class="modal-equip-name">${escHtml(eq.codigo)}</div>
    <div class="modal-equip-meta">${escHtml(nomeCategoria(prefixoEquip(eq.codigo), true))}${eq.modelo ? ' · ' + escHtml(eq.modelo) : ''}${eq.numero_serie ? ' · Nº série ' + escHtml(eq.numero_serie) : ''}</div>
    <div class="modal-equip-meta">Calibração: ${escHtml(calTxt)}</div>
  `;
  document.getElementById('sr-alerta').style.display = stCal === 'alerta' ? 'block' : 'none';
  document.getElementById('sr-alerta').textContent = stCal === 'alerta' ? `⚠️ Atenção: ${calibracaoLabel(eq.validade_calibracao)}.` : '';

  const selTec = document.getElementById('sr-tecnico');
  selTec.innerHTML = '<option value="">Selecione o técnico...</option>' +
    tecnicos.slice().sort().map(t => `<option value="${escHtml(t)}">${escHtml(t)}</option>`).join('');
  // Mesmas opções de "Responsável" da aba Saída
  const selResp = document.getElementById('sr-issak');
  const opts = [...document.getElementById('s-issak').options].map(o => o.value);
  selResp.innerHTML = '<option value="">Quem está liberando...</option>' + opts.map(o => `<option value="${escHtml(o)}">${escHtml(o)}</option>`).join('');

  document.getElementById('sr-data').value = today();
  document.getElementById('sr-projeto').value = '';
  document.getElementById('sr-check').checked = false;
  ['sr-tecnico', 'sr-issak', 'sr-projeto', 'sr-data'].forEach(id => document.getElementById(id).classList.remove('error-field'));
  document.getElementById('err-sr-check').style.display = 'none';
  document.getElementById('saida-rapida-overlay').classList.add('open');
}

function fecharSaidaRapida() {
  document.getElementById('saida-rapida-overlay').classList.remove('open');
  saidaRapidaEquip = null;
}
function closeSaidaRapida(e) { if (e.target === document.getElementById('saida-rapida-overlay')) fecharSaidaRapida(); }

async function confirmarSaidaRapida() {
  const data    = document.getElementById('sr-data').value;
  const tecnico = document.getElementById('sr-tecnico').value;
  const issak   = document.getElementById('sr-issak').value;
  const projeto = document.getElementById('sr-projeto').value.trim();
  const check   = document.getElementById('sr-check').checked;

  const faltando = [];
  [['sr-data', data, 'Data'], ['sr-tecnico', tecnico, 'Técnico'], ['sr-issak', issak, 'Responsável pela liberação'], ['sr-projeto', projeto, 'Projeto / local']]
    .forEach(([id, v, label]) => {
      document.getElementById(id).classList.toggle('error-field', !v);
      if (!v) faltando.push(label);
    });
  document.getElementById('err-sr-check').style.display = check ? 'none' : 'block';
  if (!check) faltando.push('Checklist pré-campo');
  if (faltando.length) { showToast('Preencha: ' + faltando.join(', ') + '.', true); return; }

  const checklistSaida = `Maleta conferida (equipamento ligando, sonda/cubetas íntegras, soluções padrão e bateria OK) — ${new Date().toLocaleString('pt-BR')}`;
  const ok = await criarRegistroSaida({ data, equip: saidaRapidaEquip, tecnico, issak, projeto, checklist_saida: checklistSaida });
  if (ok) fecharSaidaRapida();
}

// ══════════════════════════════════════════════════════════════════════════════
//  ETIQUETAS QR
// ══════════════════════════════════════════════════════════════════════════════
function etiquetasFiltradas() {
  const q = (document.getElementById('etq-search')?.value || '').toLowerCase();
  return equipamentos
    .filter(e => !etqFiltroCat || prefixoEquip(e.codigo) === etqFiltroCat)
    .filter(e => !q || [e.codigo, e.modelo, e.numero_serie].some(v => (v || '').toLowerCase().includes(q)))
    .slice().sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
}

function renderEtiquetas() {
  chipsCategoria('etq-cats', etqFiltroCat, 'setEtqCat');
  // remove selecionados que não existem mais
  etqSelecionadas.forEach(c => { if (!equipamentos.some(e => e.codigo === c)) etqSelecionadas.delete(c); });
  const lista = etiquetasFiltradas();
  const grid = document.getElementById('etq-grid');
  document.getElementById('etq-count').textContent = etqSelecionadas.size;
  if (!lista.length) { grid.innerHTML = '<div class="empty">Nenhum equipamento encontrado.</div>'; return; }
  grid.innerHTML = lista.map(e => {
    const sel = etqSelecionadas.has(e.codigo);
    const cod = escHtml(e.codigo).replace(/'/g, "\\'");
    return `<div class="etq-item ${sel ? 'selected' : ''}">
      <label class="etq-check"><input type="checkbox" ${sel ? 'checked' : ''} onchange="toggleEtq('${cod}', this.checked)"></label>
      <div class="etq-preview">
        <div class="etq-qr">${qrSvg(urlEquip(e.codigo))}</div>
        <div class="etq-txt">
          <div class="etq-brand">ÉLLU AMBIENTAL</div>
          <div class="etq-cat">${escHtml(nomeCategoria(prefixoEquip(e.codigo), true))}</div>
          <div class="etq-code">${escHtml(e.codigo)}</div>
          ${e.modelo || e.numero_serie ? `<div class="etq-meta">${escHtml([e.modelo, e.numero_serie && 'S/N ' + e.numero_serie].filter(Boolean).join(' · '))}</div>` : ''}
        </div>
      </div>
      <button class="btn secondary small" onclick="imprimirEtiquetas(['${cod}'])">Imprimir</button>
    </div>`;
  }).join('');
}

function setEtqCat(p) { etqFiltroCat = p; renderEtiquetas(); }
function toggleEtq(codigo, on) { on ? etqSelecionadas.add(codigo) : etqSelecionadas.delete(codigo); renderEtiquetas(); }
function selecionarEtqFiltradas(on) {
  etiquetasFiltradas().forEach(e => on ? etqSelecionadas.add(e.codigo) : etqSelecionadas.delete(e.codigo));
  renderEtiquetas();
}
function imprimirSelecionadas() {
  if (!etqSelecionadas.size) { showToast('Selecione ao menos uma etiqueta.', true); return; }
  imprimirEtiquetas([...etqSelecionadas].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })));
}

function imprimirEtiquetas(codigos) {
  const tam = document.getElementById('etq-tamanho')?.value || 'media';
  const dims = { pequena: { w: 50, h: 25, qr: 21 }, media: { w: 70, h: 35, qr: 29 }, grande: { w: 90, h: 45, qr: 38 } }[tam];
  const logoUrl = new URL('logo.png', location.href).href;
  const itens = codigos.map(c => equipamentos.find(e => e.codigo === c)).filter(Boolean);
  if (!itens.length) return;

  const labels = itens.map(e => `
    <div class="lbl">
      <div class="qr">${qrSvg(urlEquip(e.codigo))}</div>
      <div class="txt">
        <img src="${logoUrl}" alt="" class="logo" onerror="this.remove()">
        <div class="cat">${escHtml(nomeCategoria(prefixoEquip(e.codigo), true))}</div>
        <div class="code">${escHtml(e.codigo)}</div>
        ${e.modelo || e.numero_serie ? `<div class="meta">${escHtml([e.modelo, e.numero_serie && 'S/N ' + e.numero_serie].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="foot">Patrimônio · Éllu Ambiental</div>
      </div>
    </div>`).join('');

  const w = window.open('', '_blank');
  if (!w) { showToast('Permita pop-ups para imprimir as etiquetas.', true); return; }
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Etiquetas QR — ${itens.length} equipamento(s)</title>
  <style>
    @page { size: A4; margin: 8mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; }
    .sheet { display: flex; flex-wrap: wrap; gap: 3mm; }
    .lbl { width: ${dims.w}mm; height: ${dims.h}mm; border: 0.3mm dashed #94a3b8; border-radius: 2mm; padding: 2mm; display: flex; gap: 2.5mm; align-items: center; page-break-inside: avoid; break-inside: avoid; }
    .qr { width: ${dims.qr}mm; height: ${dims.qr}mm; flex-shrink: 0; }
    .qr svg { width: 100%; height: 100%; display: block; }
    .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 0.6mm; }
    .logo { max-height: ${(dims.h * 0.2).toFixed(1)}mm; max-width: 100%; object-fit: contain; align-self: flex-start; }
    .cat { font-size: ${tam === 'pequena' ? 6 : 7.5}pt; text-transform: uppercase; letter-spacing: .04em; color: #475569; font-weight: 700; }
    .code { font-family: 'Courier New', monospace; font-weight: 700; font-size: ${tam === 'pequena' ? 10 : tam === 'media' ? 13 : 16}pt; line-height: 1.1; }
    .meta { font-size: ${tam === 'pequena' ? 5.5 : 6.5}pt; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .foot { font-size: ${tam === 'pequena' ? 5 : 6}pt; color: #64748b; }
    .bar { padding: 10px; font-size: 13px; background: #f1f5f9; margin-bottom: 8px; display: flex; gap: 10px; align-items: center; }
    .bar button { padding: 6px 14px; font-size: 13px; cursor: pointer; }
    @media print { .bar { display: none; } .lbl { border-color: #cbd5e1; } }
  </style></head><body>
  <div class="bar"><strong>${itens.length} etiqueta(s)</strong> · tamanho ${dims.w}×${dims.h} mm <button onclick="window.print()">Imprimir</button></div>
  <div class="sheet">${labels}</div>
  <script>window.onload = () => setTimeout(() => window.print(), 300);<\/script>
  </body></html>`);
  w.document.close();
}

// ══════════════════════════════════════════════════════════════════════════════
//  Link direto (QR escaneado pela câmera do celular abre o app em ?equip=CÓDIGO)
// ══════════════════════════════════════════════════════════════════════════════
function tratarDeepLink() {
  if (deepLinkTratado || !equipamentos.length) return;
  deepLinkTratado = true;
  const params = new URLSearchParams(location.search);
  const cod = params.get('equip');
  const tab = params.get('tab');
  if (!cod && !tab) return;
  history.replaceState(null, '', location.pathname);
  if (tab && document.getElementById('sec-' + tab)) setTab(tab);
  if (cod) { setTab('leitor'); abrirAcaoEquip(cod); }
}

// Abre a página dedicada de impressão já com as etiquetas selecionadas
function abrirImpressoraQr() {
  const lista = [...etqSelecionadas].join(',');
  location.href = 'imprimir-qr.html' + (lista ? '?equip=' + encodeURIComponent(lista) : '');
}

// ══════════════════════════════════════════════════════════════════════════════
//  Instalar como aplicativo (Android/PC: prompt nativo · iPhone: instruções)
// ══════════════════════════════════════════════════════════════════════════════
let promptInstalacao = null;
const appInstalado = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  promptInstalacao = e;
  const b = document.getElementById('btn-instalar');
  if (b) b.style.display = 'inline-flex';
});
window.addEventListener('appinstalled', () => {
  promptInstalacao = null;
  const b = document.getElementById('btn-instalar');
  if (b) b.style.display = 'none';
  showToast('App instalado! Procure "Éllu Equip." na tela inicial.');
});
document.addEventListener('DOMContentLoaded', () => {
  if (isIOS() && !appInstalado()) document.getElementById('btn-instalar').style.display = 'inline-flex';
});

async function instalarApp() {
  if (promptInstalacao) {
    promptInstalacao.prompt();
    await promptInstalacao.userChoice;
    promptInstalacao = null;
    return;
  }
  if (isIOS()) {
    alert('Para instalar no iPhone/iPad:\n\n1. Abra este site no Safari\n2. Toque em Compartilhar (quadrado com seta)\n3. Escolha "Adicionar à Tela de Início"');
  } else {
    alert('No menu do navegador (⋮), escolha "Instalar app" ou "Adicionar à tela inicial".');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const inp = document.getElementById('qr-manual');
  if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') acessarCodigoManual(); });
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') fecharSaidaRapida(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pararCamera(); });
