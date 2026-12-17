// ── Histórico (versão interativa) ─────────────────────────────────────────────
// Substitui renderHistorico() e exportarCSV() do app.js (este arquivo é carregado depois).
// Filtro por status em botões, período, ordenação por coluna e detalhes ao clicar na linha.
// A coluna "Ensaios" foi retirada da tela e do CSV.
// Permite corrigir o equipamento e a OS (projeto) de um registro já feito (botão ✎).

let histStatus = '';                       // '' | 'Em uso' | 'Em atraso' | 'Devolvido'
let histSort   = { campo: 'data_saida', dir: -1 };
const histAbertos = new Set();             // ids com detalhes expandidos

const histEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const histSemOS = r => !r.projeto || /^OS a definir$/i.test(r.projeto.trim());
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
  const { campo, dir } = histSort;
  const val = r => campo === 'dias' ? histDias(r) : campo === 'status' ? getStatus(r) : (r[campo] || '');
  return lista.slice().sort((a, b) => {
    const x = val(a), y = val(b);
    if (campo === 'data_retorno') {            // em uso (sem devolução) sempre por último na ordem crescente
      if (!x && y) return dir;  if (x && !y) return -dir;
    }
    return (x > y ? 1 : x < y ? -1 : 0) * dir;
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

  // Cabeçalho ordenável
  document.querySelectorAll('#hist-table th[data-sort]').forEach(th => {
    const ativo = th.dataset.sort === histSort.campo;
    th.classList.toggle('sorted', ativo);
    th.dataset.dir = ativo ? (histSort.dir > 0 ? 'asc' : 'desc') : '';
    th.setAttribute('aria-sort', ativo ? (histSort.dir > 0 ? 'ascending' : 'descending') : 'none');
  });

  const lista = histOrdenar(histFiltrados());
  document.getElementById('hist-contagem').textContent = `${lista.length} registro${lista.length !== 1 ? 's' : ''}`;

  const tbody = document.getElementById('hist-tbody');
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="8"><div class="empty">Nenhum registro encontrado.</div></td></tr>'; return; }

  tbody.innerHTML = lista.map(r => {
    const st = getStatus(r), dias = histDias(r), aberto = histAbertos.has(r.id);
    const chk = histChecklist(r);
    const pend = chk && !Object.values(chk).every(v => v.resposta === 'sim');
    const linha = `<tr class="hist-row${aberto ? ' open' : ''}" data-id="${r.id}" tabindex="0" aria-expanded="${aberto}">
      <td><span class="chip">${histEsc(r.equipamento)}</span></td>
      <td class="hist-proj" title="${histEsc(r.projeto || '')}">${histSemOS(r) ? '<span class="hist-semos" title="Clique em ✎ para informar a OS">OS a definir</span>' : histEsc(r.projeto || '—')}</td>
      <td>${histEsc(r.tecnico || '—')}</td>
      <td>${formatDate(r.data_saida)}</td>
      <td>${formatDate(r.data_retorno)}</td>
      <td class="hist-num">${dias}</td>
      <td><span class="badge ${badgeClass(st)}">${st}</span>${pend ? ' <span class="hist-pend" title="Checklist de recebimento com pendências">⚠</span>' : ''}</td>
      <td class="hist-acao"><button class="btn-icon edit hist-edit" data-editar="${r.id}" title="Alterar equipamento / OS" aria-label="Alterar equipamento ou OS de ${histEsc(r.equipamento)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>${!r.data_retorno ? `<button class="btn danger devolver" data-devolver="${r.id}">Devolver</button>` : `<span class="hist-seta" aria-hidden="true">›</span>`}</td>
    </tr>`;
    if (!aberto) return linha;
    const itens = chk ? [['limpo','Limpo'],['funcionando','Funcionando'],['kit','Kit completo']].map(([k, rot]) => {
      const v = chk[k]; if (!v) return '';
      return `<li class="${v.resposta === 'sim' ? 'ok' : 'nok'}">${v.resposta === 'sim' ? '✓' : '✗'} ${rot}${v.justificativa ? ` — <em>${histEsc(v.justificativa)}</em>` : ''}</li>`;
    }).join('') : '';
    return linha + `<tr class="hist-det"><td colspan="8"><div class="hist-det-grid">
      <div><span>Liberado por</span><b>${histEsc(r.issak || '—')}</b></div>
      <div><span>Recebido por</span><b>${histEsc(r.responsavel_recebimento || '—')}</b></div>
      <div><span>Checklist pré-campo</span><b>${r.checklist_saida ? 'Confirmado' : '—'}</b></div>
      <div class="hist-det-chk"><span>Checklist de recebimento</span>${chk ? `<ul>${itens}</ul>` : '<b>—</b>'}</div>
    </div></td></tr>`;
  }).join('');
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
        <input type="text" id="he-projeto" placeholder="4659 ou OS 4659 - Nome do projeto" />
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
  ov.querySelector('#he-projeto').value = histSemOS(r) ? '' : (r.projeto || '');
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
  let projeto = ov.querySelector('#he-projeto').value.trim();
  if (/^\d{3,5}$/.test(projeto)) projeto = 'OS ' + projeto;   // só o número → "OS 4659"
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
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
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
  document.querySelectorAll('#hist-table th[data-sort]').forEach(th => {
    th.tabIndex = 0;
    const ordenar = () => {
      const c = th.dataset.sort;
      histSort = histSort.campo === c ? { campo: c, dir: -histSort.dir } : { campo: c, dir: ['data_saida','data_retorno','dias'].includes(c) ? -1 : 1 };
      renderHistorico();
    };
    th.addEventListener('click', ordenar);
    th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ordenar(); } });
  });
  const tbody = document.getElementById('hist-tbody');
  const alternar = tr => { const id = Number(tr.dataset.id); histAbertos.has(id) ? histAbertos.delete(id) : histAbertos.add(id); renderHistorico(); };
  tbody.addEventListener('click', e => {
    const dev = e.target.closest('[data-devolver]');
    if (dev) { abrirModalDevolucao(Number(dev.dataset.devolver)); return; }
    const ed = e.target.closest('[data-editar]');
    if (ed) { abrirEdicaoHistorico(Number(ed.dataset.editar)); return; }
    const tr = e.target.closest('tr.hist-row'); if (tr) alternar(tr);
  });
  tbody.addEventListener('keydown', e => {
    const tr = e.target.closest('tr.hist-row');
    if (tr && (e.key === 'Enter' || e.key === ' ') && !e.target.closest('button')) { e.preventDefault(); alternar(tr); }
  });

  // Estilos do histórico
  const css = document.createElement('style');
  css.textContent = `
.hist-top{margin-bottom:0;border-bottom-left-radius:0;border-bottom-right-radius:0;border-bottom:none}
.hist-status{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.hist-st{display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border-radius:20px;border:1px solid var(--gray-200);background:var(--gray-0);color:var(--gray-600);font:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:all .15s}
.hist-st span{font-size:11px;font-weight:700;background:var(--gray-100);color:var(--gray-500);border-radius:10px;padding:1px 7px}
.hist-st:hover{border-color:var(--gray-300);background:var(--gray-50)}
.hist-st.on{background:var(--blue);border-color:var(--blue);color:#fff}
.hist-st.on span{background:rgba(255,255,255,.22);color:#fff}
.hist-st.alerta:not(.on) span{background:var(--red-light);color:var(--red)}
.hist-periodo{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--gray-500)}
.hist-periodo input{height:36px;font-size:12px;width:auto}
.hist-contagem{margin-top:10px;font-size:12px;color:var(--gray-400)}
.hist-table th[data-sort]{cursor:pointer;user-select:none;white-space:nowrap}
.hist-table th[data-sort]:hover{color:var(--gray-800)}
.hist-table th.sorted{color:var(--blue)}
.hist-table th.sorted::after{content:' ▾'}
.hist-table th.sorted[data-dir=asc]::after{content:' ▴'}
.hist-table td{padding:10px 10px}
.hist-row{cursor:pointer}
.hist-row:focus-visible td{outline:2px solid var(--blue);outline-offset:-2px}
.hist-row.open td{background:var(--blue-light)!important;border-bottom-color:transparent}
#hist-table.hist-table{table-layout:auto}
.hist-proj{min-width:260px;max-width:440px}
.hist-num{text-align:right;font-variant-numeric:tabular-nums}
.hist-acao{text-align:right;width:1%;white-space:nowrap}
.hist-acao .hist-edit{vertical-align:middle;margin-right:6px}
.hist-seta{display:inline-block;color:var(--gray-300);font-size:18px;line-height:1;transition:transform .15s}
.hist-row.open .hist-seta{transform:rotate(90deg);color:var(--blue)}
.hist-pend{color:var(--amber);font-weight:700}
.hist-semos{display:inline-block;font-size:11px;font-weight:700;color:var(--amber);background:var(--amber-light,#fef3c7);border-radius:10px;padding:2px 8px}
.hist-det td{background:var(--gray-50);padding:12px 16px 16px!important;white-space:normal!important}
.hist-det-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px 20px}
.hist-det-grid span{display:block;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--gray-400);margin-bottom:3px}
.hist-det-grid b{font-size:13px;font-weight:600;color:var(--gray-800)}
.hist-det-chk{grid-column:span 2}
.hist-det-chk ul{list-style:none;margin:0;padding:0;font-size:13px}
.hist-det-chk li.ok{color:var(--green)}.hist-det-chk li.nok{color:var(--red)}
.hist-det-chk em{color:var(--gray-600)}
@media(max-width:700px){.hist-det-chk{grid-column:auto}.hist-proj{max-width:180px}}
@media(prefers-reduced-motion:reduce){.hist-st,.hist-seta{transition:none}}`;
  document.head.appendChild(css);
});
