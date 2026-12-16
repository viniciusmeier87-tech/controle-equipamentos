// ── Histórico (versão interativa) ─────────────────────────────────────────────
// Substitui renderHistorico() e exportarCSV() do app.js (este arquivo é carregado depois).
// Registros em cartões (mesmo layout do Painel), filtro por status, período, ordenação e detalhes ao clicar.
// A coluna "Ensaios" foi retirada da tela e do CSV.
// Permite corrigir o equipamento e a OS (projeto) de um registro já feito (botão ✎).

let histStatus = '';                       // '' | 'Em uso' | 'Em atraso' | 'Devolvido'
let histLimite = 120;                      // cartões desenhados por vez ("Mostrar mais" aumenta)

const histEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const histDias = r => r.data_retorno ? diasEmUso(r.data_saida, r.data_retorno) : diasEmUso(r.data_saida);

function histFiltrados(ignorarStatus = false) {
  const q   = (document.getElementById('hist-search').value || '').toLowerCase().trim();
  const fE  = document.getElementById('filt-equip').value;
  const fT  = document.getElementById('filt-tecnico').value;
  const de  = document.getElementById('hist-de').value;
  const ate = document.getElementById('hist-ate').value;
  return records.filter(r => {
    if (!ignorarStatus && histStatus && getStatus(r) !== histStatus) return false;
    if (fE && r.equipamento !== fE) return false;
    if (fT && r.tecnico !== fT) return false;
    if (de  && r.data_saida < de)  return false;
    if (ate && r.data_saida > ate) return false;
    if (q && ![r.equipamento, r.projeto, r.tecnico, r.issak, r.responsavel_recebimento].some(v => (v || '').toLowerCase().includes(q))) return false;
    return true;
  });
}

function histOrdenar(lista) {
  const [campo, d] = (document.getElementById('hist-ordem')?.value || 'data_saida:-1').split(':');
  const dir = Number(d) || -1;
  const val = r => campo === 'dias' ? histDias(r) : (r[campo] || '');
  return lista.slice().sort((a, b) => {
    const x = val(a), y = val(b);
    const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true });
    return c * dir || (b.data_saida || '').localeCompare(a.data_saida || '');
  });
}

function histChecklist(r) {
  if (!r.checklist) return null;
  try { return JSON.parse(r.checklist); } catch (e) { return null; }
}

function renderHistorico() {
  refreshHistoricoFilters();

  // Botões de status com contagem (respeitam os demais filtros)
  const base = histFiltrados(true);
  const cont = st => base.filter(r => getStatus(r) === st).length;
  const opcoes = [['', 'Todos', base.length], ['Em uso', 'Em uso', cont('Em uso')], ['Em atraso', 'Em atraso', cont('Em atraso')], ['Devolvido', 'Devolvidos', cont('Devolvido')]];
  document.getElementById('hist-status').innerHTML = opcoes.map(([v, rot, n]) =>
    `<button type="button" class="hist-st${histStatus === v ? ' on' : ''}${v === 'Em atraso' && n ? ' alerta' : ''}" data-st="${v}" aria-pressed="${histStatus === v}">${rot}<span>${n}</span></button>`).join('');

  const algumFiltro = histStatus || ['hist-search','filt-equip','filt-tecnico','hist-de','hist-ate'].some(id => document.getElementById(id).value);
  document.getElementById('hist-limpar').style.display = algumFiltro ? '' : 'none';

  const lista = histOrdenar(histFiltrados());
  document.getElementById('hist-contagem').textContent = `${lista.length} registro${lista.length !== 1 ? 's' : ''}`;

  const grid = document.getElementById('hist-tbody');
  if (!lista.length) { grid.innerHTML = '<div class="empty">Nenhum registro encontrado.</div>'; return; }

  // Limite de cartões desenhados de uma vez (o resto aparece com "Mostrar mais")
  const vis = lista.slice(0, histLimite);
  grid.innerHTML = vis.map(r => {
    const st = getStatus(r), dias = histDias(r);
    const chk = histChecklist(r);
    const pend = chk && !Object.values(chk).every(v => v.resposta === 'sim');
    const cls = st === 'Devolvido' ? 'st-devolvido' : st === 'Em atraso' ? 'st-atraso' : 'st-campo';
    return `<div class="qa-card hist-card ${cls}" data-id="${r.id}" role="button" tabindex="0" aria-label="Detalhes do registro ${histEsc(r.equipamento)}">
      <div class="qa-top"><span class="qa-code">${histEsc(r.equipamento)}</span><span class="badge ${badgeClass(st)}">${st}${pend ? ' ⚠' : ''}</span></div>
      <div class="hist-os" title="${histEsc(r.projeto || '')}">${histEsc(r.projeto || 'sem OS')}</div>
      <div class="qa-sub">${histEsc(r.tecnico || '—')}</div>
      <div class="qa-sub">${formatDate(r.data_saida)} → ${r.data_retorno ? formatDate(r.data_retorno) : 'em uso'} · ${dias} dia${dias !== 1 ? 's' : ''}</div>
      <div class="hist-acoes">
        <button class="btn-icon edit" data-editar="${r.id}" title="Alterar equipamento / OS" aria-label="Alterar equipamento ou OS de ${histEsc(r.equipamento)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>
        ${!r.data_retorno ? `<button class="btn danger devolver" data-devolver="${r.id}">Devolver</button>` : ''}
      </div>
    </div>`;
  }).join('') + (lista.length > vis.length
    ? `<div class="hist-mais"><button class="btn secondary small" data-mais>Mostrar mais (${lista.length - vis.length} restantes)</button></div>` : '');
}

// ── Detalhes do registro (ao clicar no cartão) ──
function abrirDetalheHistorico(id) {
  const r = records.find(x => x.id === id); if (!r) return;
  let ov = document.getElementById('hist-det-overlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'hist-det-overlay';
    ov.className = 'modal-overlay';
    ov.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="hd-titulo">
      <div class="modal-header"><h2 id="hd-titulo">Registro</h2>
        <button class="modal-close" type="button" data-fechar aria-label="Fechar"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
      <div class="modal-body" id="hd-corpo"></div>
      <div class="modal-footer" id="hd-botoes"></div>
    </div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', e => {
      if (e.target === ov || e.target.closest('[data-fechar]')) { ov.classList.remove('open'); return; }
      const ed = e.target.closest('[data-editar]'); if (ed) { ov.classList.remove('open'); abrirEdicaoHistorico(Number(ed.dataset.editar)); return; }
      const dv = e.target.closest('[data-devolver]'); if (dv) { ov.classList.remove('open'); abrirModalDevolucao(Number(dv.dataset.devolver)); }
    });
    ov.addEventListener('keydown', e => { if (e.key === 'Escape') ov.classList.remove('open'); });
  }
  const st = getStatus(r), dias = histDias(r), chk = histChecklist(r);
  const itens = chk ? [['limpo','Limpo'],['funcionando','Funcionando'],['kit','Kit completo']].map(([k, rot]) => {
    const v = chk[k]; if (!v) return '';
    return `<li class="${v.resposta === 'sim' ? 'ok' : 'nok'}">${v.resposta === 'sim' ? '✓' : '✗'} ${rot}${v.justificativa ? ` — <em>${histEsc(v.justificativa)}</em>` : ''}</li>`;
  }).join('') : '';
  ov.querySelector('#hd-corpo').innerHTML = `
    <div class="modal-equip"><div class="modal-equip-name">${histEsc(r.equipamento)} <span class="badge ${badgeClass(st)}">${st}</span></div>
      <div class="modal-equip-meta">${histEsc(r.projeto || 'sem OS')}</div></div>
    <div class="hist-det-grid" style="margin-top:1rem">
      <div><span>Técnico</span><b>${histEsc(r.tecnico || '—')}</b></div>
      <div><span>Saída</span><b>${formatDate(r.data_saida)}</b></div>
      <div><span>Devolução</span><b>${r.data_retorno ? formatDate(r.data_retorno) : 'Em uso'}</b></div>
      <div><span>Dias</span><b>${dias}</b></div>
      <div><span>Liberado por</span><b>${histEsc(r.issak || '—')}</b></div>
      <div><span>Recebido por</span><b>${histEsc(r.responsavel_recebimento || '—')}</b></div>
      <div><span>Checklist pré-campo</span><b>${r.checklist_saida ? 'Confirmado' : '—'}</b></div>
      <div class="hist-det-chk"><span>Checklist de recebimento</span>${chk ? `<ul>${itens}</ul>` : '<b>—</b>'}</div>
    </div>`;
  ov.querySelector('#hd-botoes').innerHTML = `<button class="btn secondary" type="button" data-editar="${r.id}">Alterar equipamento / OS</button>`
    + (!r.data_retorno ? `<button class="btn primary" type="button" data-devolver="${r.id}">Registrar devolução</button>` : `<button class="btn primary" type="button" data-fechar>Fechar</button>`);
  ov.classList.add('open');
}

// ── Alterar equipamento / OS de um registro já feito ──
let histEditId = null;
function histModalEdicao() {
  let ov = document.getElementById('hist-edit-overlay');
  if (ov) return ov;
  ov = document.createElement('div');
  ov.id = 'hist-edit-overlay';
  ov.className = 'modal-overlay';
  ov.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="he-titulo">
    <div class="modal-header"><h2 id="he-titulo">Alterar registro</h2>
      <button class="modal-close" type="button" data-fechar aria-label="Fechar"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
    <div class="modal-body">
      <div class="modal-equip" id="he-info"></div>
      <div class="form-group" style="margin-top:1rem;"><label for="he-equip">Equipamento <span class="req">*</span></label><select id="he-equip"></select></div>
      <div class="form-group" style="margin-top:10px;"><label for="he-projeto">Projeto / OS <span class="req">*</span></label>
        <input type="text" id="he-projeto" placeholder="OS 4659 - Nome do projeto ou local" />
        <span class="field-hint">Comece pelo número da OS: assim os dados do MP vão para a pasta certa.</span></div>
      <div class="modal-error" id="he-erro" style="display:none;"></div>
    </div>
    <div class="modal-footer"><button class="btn secondary" type="button" data-fechar>Cancelar</button><button class="btn primary" type="button" id="he-salvar">Salvar alteração</button></div>
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-fechar]')) fecharEdicaoHistorico(); });
  ov.querySelector('#he-salvar').addEventListener('click', salvarEdicaoHistorico);
  ov.addEventListener('keydown', e => { if (e.key === 'Escape') fecharEdicaoHistorico(); if (e.key === 'Enter' && e.target.id === 'he-projeto') salvarEdicaoHistorico(); });
  return ov;
}
function abrirEdicaoHistorico(id) {
  const r = records.find(x => x.id === id); if (!r) return;
  histEditId = id;
  const ov = histModalEdicao();
  ov.querySelector('#he-info').innerHTML = `<div class="modal-equip-name">${histEsc(r.equipamento)}</div>
    <div class="modal-equip-meta">Técnico: ${histEsc(r.tecnico || '—')} · Saída: ${formatDate(r.data_saida)}${r.data_retorno ? ' · Devolução: ' + formatDate(r.data_retorno) : ' · Em uso'}</div>`;
  const cods = equipamentos.map(e => e.codigo);
  if (!cods.includes(r.equipamento)) cods.push(r.equipamento);
  cods.sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  ov.querySelector('#he-equip').innerHTML = cods.map(c => `<option${c === r.equipamento ? ' selected' : ''}>${histEsc(c)}</option>`).join('');
  ov.querySelector('#he-projeto').value = r.projeto || '';
  ov.querySelector('#he-erro').style.display = 'none';
  ov.classList.add('open');
  setTimeout(() => ov.querySelector('#he-projeto').focus(), 50);
}
function fecharEdicaoHistorico() {
  const ov = document.getElementById('hist-edit-overlay');
  if (ov) ov.classList.remove('open');
  histEditId = null;
}
async function salvarEdicaoHistorico() {
  const r = records.find(x => x.id === histEditId); if (!r) return;
  const ov = document.getElementById('hist-edit-overlay');
  const equip = ov.querySelector('#he-equip').value;
  const projeto = ov.querySelector('#he-projeto').value.trim();
  const erro = msg => { const el = ov.querySelector('#he-erro'); el.textContent = msg; el.style.display = 'block'; };
  if (!projeto) { erro('Informe o projeto / OS.'); return; }
  if (equip === r.equipamento && projeto === (r.projeto || '')) { fecharEdicaoHistorico(); return; }
  // Um equipamento não pode ter duas saídas em aberto
  if (equip !== r.equipamento && !r.data_retorno) {
    const outro = records.find(x => x.id !== r.id && x.equipamento === equip && !x.data_retorno);
    if (outro) { erro(`${equip} já está em uso por ${outro.tecnico} (${outro.projeto || 'sem projeto'}).`); return; }
  }
  const mud = [];
  if (equip !== r.equipamento) mud.push(`Equipamento: ${r.equipamento} → ${equip}`);
  if (projeto !== (r.projeto || '')) mud.push(`OS: ${r.projeto || '—'} → ${projeto}`);
  if (!confirm('Confirmar alteração do registro?\n\n' + mud.join('\n'))) return;
  setLoading(true);
  try {
    await sbPatch('registros', `id=eq.${r.id}`, { equipamento: equip, projeto });
    r.equipamento = equip; r.projeto = projeto;
    fecharEdicaoHistorico();
    renderActiveSection();
    showToast('Registro alterado.');
  } catch (e) { erro('Não foi possível salvar. Verifique a conexão.'); console.error(e); }
  setLoading(false);
}

function limparFiltrosHistorico() {
  histStatus = '';
  ['hist-search','filt-equip','filt-tecnico','hist-de','hist-ate'].forEach(id => document.getElementById(id).value = '');
  renderHistorico();
}

// ── Export CSV (registros filtrados, sem a coluna Ensaios) ──
function exportarCSV() {
  const header = ['Equipamento','Projeto / OS','Técnico','Liberado por','Recebido por','Saída','Devolução','Dias','Checklist','Status'];
  const rows = histOrdenar(histFiltrados()).map(r => {
    const chk = histChecklist(r);
    const chkResume = chk ? Object.entries(chk).map(([k, v]) => `${k}:${v.resposta}${v.justificativa ? `(${v.justificativa})` : ''}`).join(' | ') : '';
    return [r.equipamento, r.projeto || '', r.tecnico || '', r.issak || '', r.responsavel_recebimento || '', formatDate(r.data_saida), formatDate(r.data_retorno), histDias(r), chkResume, getStatus(r)]
      .map(v => `"${String(v).replace(/"/g, '""')}"`).join(';');
  });
  const csv  = [header.join(';'), ...rows].join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a'); a.href = url; a.download = `historico_equipamentos_${today()}.csv`; a.click();
  URL.revokeObjectURL(url);
  showToast(`CSV exportado (${rows.length} registros).`);
}

// ── Eventos ──
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('hist-status').addEventListener('click', e => {
    const b = e.target.closest('[data-st]'); if (!b) return;
    histStatus = b.dataset.st; renderHistorico();
  });
  const grid = document.getElementById('hist-tbody');
  grid.addEventListener('click', e => {
    if (e.target.closest('[data-mais]')) { histLimite += 120; renderHistorico(); return; }
    const dev = e.target.closest('[data-devolver]');
    if (dev) { abrirModalDevolucao(Number(dev.dataset.devolver)); return; }
    const ed = e.target.closest('[data-editar]');
    if (ed) { abrirEdicaoHistorico(Number(ed.dataset.editar)); return; }
    const card = e.target.closest('.hist-card'); if (card) abrirDetalheHistorico(Number(card.dataset.id));
  });
  grid.addEventListener('keydown', e => {
    const card = e.target.closest('.hist-card');
    if (card && e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrirDetalheHistorico(Number(card.dataset.id)); }
  });

  // Estilos do histórico
  const css = document.createElement('style');
  css.textContent = `
.hist-top{margin-bottom:0;border-bottom-left-radius:0;border-bottom-right-radius:0;border-bottom:none}
.hist-lista{border-top-left-radius:0;border-top-right-radius:0;border-top:1px solid var(--gray-100)}
.hist-status{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.hist-st{display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border-radius:20px;border:1px solid var(--gray-200);background:var(--gray-0);color:var(--gray-600);font:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:all .15s}
.hist-st span{font-size:11px;font-weight:700;background:var(--gray-100);color:var(--gray-500);border-radius:10px;padding:1px 7px}
.hist-st:hover{border-color:var(--gray-300);background:var(--gray-50)}
.hist-st.on{background:var(--blue);border-color:var(--blue);color:#fff}
.hist-st.on span{background:rgba(255,255,255,.22);color:#fff}
.hist-st.alerta:not(.on) span{background:var(--red-light);color:var(--red)}
.hist-periodo{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--gray-500)}
.hist-periodo input,.hist-periodo select{height:36px;font-size:12px;width:auto}
.hist-toolbar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.hist-contagem{font-size:12px;color:var(--gray-400)}
.hist-wrap{overflow-y:auto}
.hist-grid{grid-template-columns:repeat(auto-fill,minmax(230px,1fr))}
.hist-card{gap:3px;min-height:128px}
.hist-card .qa-top{gap:8px}
.hist-card .badge{font-size:10px;padding:2px 8px}
.hist-os{font-size:12px;font-weight:600;color:var(--gray-800);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.hist-card.st-devolvido{background:var(--gray-0)}
.hist-acoes{display:flex;justify-content:flex-end;align-items:center;gap:6px;margin-top:auto;padding-top:4px}
.hist-acoes .btn.devolver{padding:4px 10px;font-size:11px}
.hist-mais{grid-column:1/-1;text-align:center;padding:8px}
.hist-det-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px 20px}
.hist-det-grid span{display:block;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--gray-400);margin-bottom:3px}
.hist-det-grid b{font-size:13px;font-weight:600;color:var(--gray-800)}
.hist-det-chk{grid-column:1/-1}
.hist-det-chk ul{list-style:none;margin:0;padding:0;font-size:13px}
.hist-det-chk li.ok{color:var(--green)}.hist-det-chk li.nok{color:var(--red)}
.hist-det-chk em{color:var(--gray-600)}
@media(prefers-reduced-motion:reduce){.hist-st{transition:none}}`;
  document.head.appendChild(css);
});
