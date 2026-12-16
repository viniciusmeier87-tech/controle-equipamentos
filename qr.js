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

  // A grade "Acesso rápido" foi retirada da aba Leitor QR (a mesma visão está no Painel)
  if (!document.getElementById('leitor-grid')) return;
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
  if (!eq) { showToast(`Equipamento ${codigo} não cadastrado.`, true); retomarCamera(); return; }
  const rec = registroAberto(eq.codigo);
  if (rec) { abrirModalDevolucao(rec.id); return; }
  if (equipBloqueado(eq.codigo)) {
    showToast(`🔒 ${eq.codigo} bloqueado: calibração vencida em ${formatDate(eq.validade_calibracao)}.`, true);
    retomarCamera();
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
  if (!eq) {
    // Fluxo sequencial: 1º equipamento, 2º OS (a OS é lida dentro da tela de saída)
    if (lerDadosOS(texto)) { showToast('Leia primeiro o QR do equipamento. A OS é lida em seguida.', true); retomarCamera(); return; }
    showToast(`QR lido ("${String(texto).slice(0, 40)}") não corresponde a nenhum equipamento nem a uma OS.`, true);
    retomarCamera();
    return;
  }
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
  pararLeitorOsModal();
  limparOsAtiva();          // cada saída exige ler a OS de novo, depois do equipamento
  atualizarOsNoModal();
  document.getElementById('sr-check').checked = false;
  ['sr-tecnico', 'sr-issak', 'sr-projeto', 'sr-data'].forEach(id => document.getElementById(id).classList.remove('error-field'));
  document.getElementById('err-sr-check').style.display = 'none';
  document.getElementById('saida-rapida-overlay').classList.add('open');
  if (!osAtiva()) setTimeout(() => { if (saidaRapidaEquip && !osAtiva()) lerOsNoModal(); }, 350);
}

function fecharSaidaRapida() {
  const estavaAberto = document.getElementById('saida-rapida-overlay').classList.contains('open');
  pararLeitorOsModal();
  document.getElementById('saida-rapida-overlay').classList.remove('open');
  saidaRapidaEquip = null;
  if (estavaAberto) reiniciarLeitor();
}
function closeSaidaRapida(e) { if (e.target === document.getElementById('saida-rapida-overlay')) fecharSaidaRapida(); }

async function confirmarSaidaRapida() {
  const data    = document.getElementById('sr-data').value;
  const tecnico = document.getElementById('sr-tecnico').value;
  const issak   = document.getElementById('sr-issak').value;
  const os      = osAtiva();
  const projeto = os ? textoProjetoOS(os) : '';
  const check   = document.getElementById('sr-check').checked;

  const faltando = [];
  [['sr-data', data, 'Data'], ['sr-tecnico', tecnico, 'Técnico'], ['sr-issak', issak, 'Responsável pela liberação'], ['sr-projeto', projeto, 'QR da OS do cliente']]
    .forEach(([id, v, label]) => {
      document.getElementById(id).classList.toggle('error-field', !v);
      if (!v) faltando.push(label);
    });
  document.getElementById('err-sr-check').style.display = check ? 'none' : 'block';
  if (!check) faltando.push('Checklist pré-campo');
  if (!os) { showToast('Saída bloqueada: leia o QR da OS do cliente.', true); return; }
  if (faltando.length) { showToast('Preencha: ' + faltando.join(', ') + '.', true); return; }

  const checklistSaida = `Maleta conferida (equipamento ligando, sonda/cubetas íntegras, soluções padrão e bateria OK) — ${new Date().toLocaleString('pt-BR')}`;
  const ok = await criarRegistroSaida({ data, equip: saidaRapidaEquip, tecnico, issak, projeto, checklist_saida: checklistSaida });
  if (ok) { fecharSaidaRapida(); setTimeout(() => showToast('Saída registrada. Leia o próximo equipamento.'), 1500); }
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
      <button class="btn secondary small" onclick="abrirImpressoraQr(['${cod}'])">Imprimir</button>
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
  abrirImpressoraQr();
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
  history.replaceState(null, '', location.pathname + (modoLeitor() ? '?modo=leitor' : ''));
  if (tab && document.getElementById('sec-' + tab)) setTab(tab);
  if (cod) { setTab('leitor'); abrirAcaoEquip(cod); }
}

// Abre a página dedicada de impressão já com as etiquetas selecionadas
function abrirImpressoraQr(codigos) {
  const lista = (codigos || [...etqSelecionadas]).join(',');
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


// ══════════════════════════════════════════════════════════════════════════════
//  QR Code da OS → preenche Projeto / cliente / local
//  Formatos aceitos no QR:
//    • Texto, uma informação por linha (ou separadas por ";"):
//        OS: 1234
//        Cliente: Empresa ABC
//        Projeto: Monitoramento de águas subterrâneas
//        Local: Poço PM-01
//    • JSON: {"os":"1234","cliente":"Empresa ABC","projeto":"...","local":"..."}
//    • Link com parâmetros: ...?os=1234&cliente=...&projeto=...&local=...
// ══════════════════════════════════════════════════════════════════════════════
const OS_CHAVES = {
  os: 'os', 'o.s': 'os', 'ordem de servico': 'os', 'ordem de serviço': 'os', 'n os': 'os', 'nº os': 'os', 'numero os': 'os', 'número os': 'os',
  cliente: 'cliente', empresa: 'cliente',
  projeto: 'projeto', servico: 'projeto', 'serviço': 'projeto', escopo: 'projeto',
  local: 'local', endereco: 'local', 'endereço': 'local', ponto: 'local', 'local da coleta': 'local', obra: 'local'
};
const OS_STORAGE = 'ellu-os-ativa';
const OS_VALIDADE_MS = 12 * 3600 * 1000;   // limite de segurança; na prática a OS é limpa ao fechar cada saída

function lerDadosOS(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return null;
  const out = {};
  const put = (k, v) => {
    const key = OS_CHAVES[String(k).trim().toLowerCase().replace(/\s+/g, ' ')];
    v = String(v ?? '').trim();
    if (key && v && !out[key]) out[key] = v;
  };
  try {
    if (txt.startsWith('{')) { Object.entries(JSON.parse(txt)).forEach(([k, v]) => put(k, v)); }
    else if (/^https?:\/\//i.test(txt)) { new URL(txt).searchParams.forEach((v, k) => put(k, v)); }
    else { txt.split(/\r?\n|;|\|/).forEach(linha => { const m = linha.match(/^\s*([^:=]+?)\s*[:=]\s*(.+)$/); if (m) put(m[1], m[2]); }); }
  } catch (_) { return null; }
  if (!out.os && !out.cliente && !out.projeto) return null;
  return out;
}

function textoProjetoOS(os) {
  return [os.os && `OS ${os.os.replace(/^os\s*/i, '')}`, os.cliente, os.projeto, os.local].filter(Boolean).join(' — ');
}

function osAtivaRegistro() {
  try {
    const o = JSON.parse(localStorage.getItem(OS_STORAGE) || 'null');
    if (o && Date.now() - o.lidaEm < OS_VALIDADE_MS) return o;
  } catch (_) {}
  return null;
}
function osAtiva() { const o = osAtivaRegistro(); return o ? o.dados : null; }

// Campo do modal de saída: só aceita dados vindos do QR da OS (obrigatório)
function atualizarOsNoModal() {
  const o = osAtivaRegistro();
  const inp = document.getElementById('sr-projeto');
  const info = document.getElementById('sr-os-info');
  if (!inp) return;
  inp.value = o ? textoProjetoOS(o.dados) : '';
  inp.classList.toggle('error-field', false);
  inp.classList.toggle('os-ok', !!o);
  if (info) info.innerHTML = o
    ? `✓ OS lida às ${new Date(o.lidaEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Se for outro cliente, toque em “Ler QR da OS” de novo.`
    : '⚠️ Saída bloqueada até ler o QR da OS do cliente.';
  if (info) info.className = 'sr-os-info ' + (o ? 'ok' : 'pendente');
  const btn = document.querySelector('#saida-rapida-overlay .modal-footer .btn.primary');
  if (btn) btn.disabled = !o;
}
function definirOsAtiva(dados) {
  try { localStorage.setItem(OS_STORAGE, JSON.stringify({ dados, lidaEm: Date.now() })); } catch (_) {}
  renderOsAtiva();
}
function limparOsAtiva() {
  try { localStorage.removeItem(OS_STORAGE); } catch (_) {}
  renderOsAtiva();
  atualizarOsNoModal();
}
function renderOsAtiva() {
  const el = document.getElementById('os-ativa');
  if (!el) return;
  const os = osAtiva();
  el.style.display = os ? 'flex' : 'none';
  el.innerHTML = os ? `<span>🧾 <strong>OS ativa:</strong> ${escHtml(textoProjetoOS(os))}</span><button onclick="limparOsAtiva()">Trocar / limpar</button>` : '';
}

// Leitura do QR da OS dentro do modal de saída
let qrOsModal = null, qrOsModalAtivo = false;
async function lerOsNoModal() {
  if (qrOsModalAtivo) { await pararLeitorOsModal(); return; }
  if (typeof Html5Qrcode === 'undefined') { showToast('Leitor de QR indisponível.', true); return; }
  await pararCamera();
  const box = document.getElementById('sr-os-reader');
  box.style.display = 'block';
  try {
    if (!qrOsModal) qrOsModal = new Html5Qrcode('sr-os-reader', { verbose: false });
    await qrOsModal.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.75); return { width: s, height: s }; } },
      async texto => {
        const os = lerDadosOS(texto);
        if (!os) { showToast('Este QR não tem dados de OS.', true); return; }
        await pararLeitorOsModal();
        if (navigator.vibrate) navigator.vibrate(120);
        definirOsAtiva(os);
        atualizarOsNoModal();
        showToast('OS do cliente lida — saída liberada.');
      }, () => {});
    qrOsModalAtivo = true;
    document.getElementById('btn-sr-os').textContent = 'Fechar câmera';
  } catch (err) {
    console.error(err);
    box.style.display = 'none';
    showToast('Não foi possível abrir a câmera.', true);
  }
}
async function pararLeitorOsModal() {
  if (qrOsModal && qrOsModalAtivo) { try { await qrOsModal.stop(); qrOsModal.clear(); } catch (_) {} }
  qrOsModalAtivo = false;
  const box = document.getElementById('sr-os-reader'); if (box) box.style.display = 'none';
  const btn = document.getElementById('btn-sr-os'); if (btn) btn.textContent = '📷 Ler QR da OS';
}

// ══════════════════════════════════════════════════════════════════════════════
//  Modo "só leitor" (app dos técnicos)
// ══════════════════════════════════════════════════════════════════════════════
function modoLeitor() { return document.documentElement.classList.contains('modo-leitor'); }

// Volta ao início: sem OS associada, tela no topo e câmera pronta para o próximo equipamento
function reiniciarLeitor() {
  limparOsAtiva();
  const q = document.getElementById('qr-manual'); if (q) q.value = '';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  retomarCamera();
}

let retomandoCamera = false;
function retomarCamera() {
  if (!modoLeitor() || retomandoCamera) return;
  retomandoCamera = true;
  setTimeout(async () => {
    const algumModal = document.querySelector('.modal-overlay.open');
    if (!algumModal && !qrScannerAtivo && !document.hidden) { try { await toggleCamera(); } catch (_) {} }
    retomandoCamera = false;
  }, 600);
}

// Após devolver/cancelar a devolução, volta a câmera no modo leitor
if (typeof fecharModal === 'function') {
  const _fecharModalOriginal = fecharModal;
  fecharModal = function () {
    const estavaAberto = document.getElementById('modal-overlay').classList.contains('open');
    _fecharModalOriginal();
    if (estavaAberto) reiniciarLeitor();
  };
}

document.addEventListener('DOMContentLoaded', () => {
  limparOsAtiva();          // não reaproveita OS lida em outra saída
  if (!modoLeitor()) return;
  document.getElementById('app-titulo').textContent = 'Leitor de Entrada e Saída';
  document.title = 'Leitor QR — Éllu Ambiental';
  setTab('leitor');
  retomarCamera();
});
