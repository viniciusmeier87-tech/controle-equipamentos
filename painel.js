// ── Painel no mesmo layout do Leitor QR ───────────────────────────────────────
// Substitui renderDashboard() do app.js (este arquivo é carregado depois).
// Indicadores no topo + grade de cartões por equipamento, com filtro por situação e por categoria.
// Usa situacaoEquip(), chipsCategoria(), nomeCategoria() e abrirAcaoEquip() do qr.js.

let painelStatus = '';   // '' | 'campo' | 'atraso' | 'vencido' | 'alerta' | 'disponivel'
let painelCat    = '';

const PAINEL_STATUS = [
  ['', 'Todos'], ['atraso', 'Em campo +5 dias'], ['campo', 'Em campo'],
  ['vencido', 'Calib. vencida'], ['alerta', 'Calib. expirando'], ['disponivel', 'Disponíveis']
];
// Ordem da grade: o que pede atenção primeiro
const PAINEL_ORDEM = { atraso: 0, campo: 1, vencido: 2, alerta: 3, disponivel: 4 };

function renderDashboard() {
  const emUso     = records.filter(r => !r.data_retorno);
  const atraso    = emUso.filter(r => diasEmUso(r.data_saida) > 5);
  const vencidos  = equipamentos.filter(e => statusCalibracao(e.validade_calibracao) === 'vencido');
  const expirando = equipamentos.filter(e => statusCalibracao(e.validade_calibracao) === 'alerta');

  document.getElementById('stats-cards').innerHTML = `
    <div class="stat"><div class="stat-label">Total ativos</div><div class="stat-value">${equipamentos.length}</div></div>
    <div class="stat"><div class="stat-label">Em campo</div><div class="stat-value blue">${emUso.length}</div></div>
    <div class="stat"><div class="stat-label">Em campo +5 dias</div><div class="stat-value ${atraso.length ? 'amber' : ''}">${atraso.length}</div></div>
    <div class="stat"><div class="stat-label">Calib. vencida</div><div class="stat-value ${vencidos.length ? 'red' : ''}">${vencidos.length}</div></div>
    <div class="stat"><div class="stat-label">Calib. expirando</div><div class="stat-value ${expirando.length ? 'amber' : ''}">${expirando.length}</div></div>
  `;

  if (typeof situacaoEquip !== 'function') return;   // qr.js ainda não carregou
  const todos = equipamentos.map(e => ({ e, s: situacaoEquip(e) }));
  const doCat = todos.filter(x => !painelCat || prefixoEquip(x.e.codigo) === painelCat);
  const n = k => doCat.filter(x => !k || x.s.key === k).length;

  document.getElementById('painel-status').innerHTML = PAINEL_STATUS
    .filter(([k]) => !k || n(k) || painelStatus === k)
    .map(([k, rot]) => `<button class="cat-chip ${painelStatus === k ? 'active' : ''}" data-pst="${k}">${rot} <span>${n(k)}</span></button>`).join('');
  chipsCategoria('painel-cats', painelCat, 'setPainelCat');

  const lista = doCat
    .filter(x => !painelStatus || x.s.key === painelStatus)
    .sort((a, b) => {
      const dias = x => x.s.rec ? diasEmUso(x.s.rec.data_saida) : 0;
      return (PAINEL_ORDEM[a.s.key] - PAINEL_ORDEM[b.s.key])   // situação
        || (dias(b) - dias(a))                                  // mais dias em campo primeiro
        || a.e.codigo.localeCompare(b.e.codigo, 'pt-BR', { numeric: true });
    });

  const grid = document.getElementById('painel-grid');
  if (!lista.length) { grid.innerHTML = '<div class="empty">Nenhum equipamento nesta situação.</div>'; return; }
  grid.innerHTML = lista.map(({ e, s }) => {
    let sub, status = s.label;
    if (s.rec) {
      const dias = diasEmUso(s.rec.data_saida);
      sub = `${escHtml(s.rec.tecnico)} · ${escHtml(s.rec.projeto || 'sem OS')}`;
      status = `Em campo · ${dias} dia${dias !== 1 ? 's' : ''}`;
    } else if (s.key === 'vencido' || s.key === 'alerta') {
      sub = escHtml(e.modelo || nomeCategoria(prefixoEquip(e.codigo), true));
      status = calibracaoLabel(e.validade_calibracao);
    } else {
      sub = escHtml(e.modelo || nomeCategoria(prefixoEquip(e.codigo), true));
    }
    const titulo = s.rec ? `${s.rec.tecnico} · ${s.rec.projeto || 'sem OS'} · saída ${formatDate(s.rec.data_saida)} — clique para devolver` : 'Registrar saída';
    return `<button class="qa-card st-${s.key}" data-cod="${escHtml(e.codigo)}" title="${escHtml(titulo)}">
      <div class="qa-top"><span class="qa-code">${escHtml(e.codigo)}</span><span class="qa-dot"></span></div>
      <div class="qa-sub">${sub}</div>
      <div class="qa-status">${escHtml(status)}</div>
    </button>`;
  }).join('');
}

function setPainelCat(p) { painelCat = p; renderDashboard(); }

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('painel-status').addEventListener('click', e => {
    const b = e.target.closest('[data-pst]'); if (!b) return;
    painelStatus = b.dataset.pst; renderDashboard();
  });
  document.getElementById('painel-grid').addEventListener('click', e => {
    const c = e.target.closest('[data-cod]'); if (c) abrirAcaoEquip(c.dataset.cod);
  });
  const css = document.createElement('style');
  css.textContent = `#painel-status{margin-bottom:6px}#painel-cats{margin-bottom:12px}#painel-grid .qa-card{min-height:64px}`;
  document.head.appendChild(css);
});
