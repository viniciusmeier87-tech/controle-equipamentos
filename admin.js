// ══════════════════════════════════════════════════════════════════════════════
//  Acesso de administrador ao sistema completo
//  • Leitor QR (?modo=leitor) continua livre para os técnicos.
//  • Senha guardada no Supabase (tabela "config") como hash SHA-256 com sal.
//  Depende de app.js (sbGet / sbPost / sbPatch / showToast).
// ══════════════════════════════════════════════════════════════════════════════
const ADMIN_SESSAO   = 'ellu-admin';
const ADMIN_CHAVE    = 'admin_senha';
const ADMIN_MIN_SENHA = 6;
let adminConfig = null;          // { salt, hash } vindo do Supabase
let adminModoCriar = false;

async function sha256Hex(txt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function novoSalt() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const precisaLogin = () => document.documentElement.classList.contains('precisa-login');

async function carregarConfigAdmin() {
  const rows = await sbGet('config', `chave=eq.${ADMIN_CHAVE}`);
  if (!rows.length) return null;
  try { return JSON.parse(rows[0].valor); } catch (_) { return null; }
}

function sessaoAdmin() {
  try { return JSON.parse(localStorage.getItem(ADMIN_SESSAO) || 'null'); } catch (_) { return null; }
}
function gravarSessao(manter) {
  const dur = manter ? 30 * 86400000 : 12 * 3600000;
  try { localStorage.setItem(ADMIN_SESSAO, JSON.stringify({ ate: Date.now() + dur, fp: adminConfig.hash.slice(0, 16) })); } catch (_) {}
}

function mostrarLogin({ titulo, texto, criar = false, form = true }) {
  adminModoCriar = criar;
  document.getElementById('login-titulo').textContent = titulo;
  document.getElementById('login-texto').innerHTML = texto;
  document.getElementById('login-form').style.display = form ? 'flex' : 'none';
  document.getElementById('login-senha2').style.display = criar ? 'block' : 'none';
  document.getElementById('login-senha').placeholder = criar ? `Nova senha (mín. ${ADMIN_MIN_SENHA} caracteres)` : 'Senha';
  document.getElementById('login-btn').textContent = criar ? 'Criar senha e entrar' : 'Entrar';
  document.getElementById('login-erro').style.display = 'none';
  if (form) setTimeout(() => document.getElementById('login-senha').focus(), 50);
}

function erroLogin(msg) {
  const e = document.getElementById('login-erro');
  e.textContent = msg; e.style.display = 'block';
}

async function iniciarAdmin() {
  if (document.documentElement.classList.contains('modo-leitor')) return;
  try {
    adminConfig = await carregarConfigAdmin();
  } catch (err) {
    console.error(err);
    if (precisaLogin()) mostrarLogin({
      titulo: 'Configuração pendente',
      texto: 'A tabela <code>config</code> não foi encontrada no Supabase.<br>Rode o arquivo <code>migracao_admin.sql</code> no SQL Editor e recarregue a página.',
      form: false });
    return;
  }
  // Sessão aberta, mas a senha foi trocada em outro lugar → pede login de novo
  const s = sessaoAdmin();
  if (!precisaLogin() && adminConfig && (!s || s.fp !== adminConfig.hash.slice(0, 16))) {
    localStorage.removeItem(ADMIN_SESSAO);
    document.documentElement.classList.add('precisa-login');
  }
  if (!precisaLogin()) return;
  if (!adminConfig) {
    mostrarLogin({ titulo: 'Criar senha do administrador', texto: 'Primeiro acesso: defina a senha que vai proteger o sistema completo. Os técnicos continuam usando só o Leitor QR, sem senha.', criar: true });
  } else {
    mostrarLogin({ titulo: 'Acesso do administrador', texto: 'O sistema completo é restrito. Digite a senha para continuar.' });
  }
}

async function entrarAdmin() {
  const senha  = document.getElementById('login-senha').value;
  const manter = document.getElementById('login-manter').checked;
  if (adminModoCriar) {
    const senha2 = document.getElementById('login-senha2').value;
    if (senha.length < ADMIN_MIN_SENHA) return erroLogin(`A senha precisa ter pelo menos ${ADMIN_MIN_SENHA} caracteres.`);
    if (senha !== senha2) return erroLogin('As senhas não conferem.');
    try {
      const atual = await carregarConfigAdmin();
      if (atual) { adminConfig = atual; return mostrarLogin({ titulo: 'Acesso do administrador', texto: 'Uma senha já foi criada. Digite-a para continuar.' }); }
      const salt = novoSalt();
      adminConfig = { salt, hash: await sha256Hex(salt + senha) };
      await sbPost('config', { chave: ADMIN_CHAVE, valor: JSON.stringify(adminConfig) });
    } catch (err) { console.error(err); return erroLogin('Erro ao salvar a senha no Supabase.'); }
  } else {
    if (!senha) return erroLogin('Digite a senha.');
    if (await sha256Hex(adminConfig.salt + senha) !== adminConfig.hash) {
      document.getElementById('login-senha').value = '';
      return erroLogin('Senha incorreta.');
    }
  }
  gravarSessao(manter);
  document.getElementById('login-senha').value = '';
  document.getElementById('login-senha2').value = '';
  document.documentElement.classList.remove('precisa-login');
  if (typeof renderActiveSection === 'function') renderActiveSection();
  showToast('Acesso de administrador liberado.');
}

function sairAdmin() {
  try { localStorage.removeItem(ADMIN_SESSAO); } catch (_) {}
  document.documentElement.classList.add('precisa-login');
  mostrarLogin({ titulo: 'Acesso do administrador', texto: 'Sessão encerrada. Digite a senha para entrar de novo.' });
}

// Troca de senha (aba Cadastros)
async function trocarSenhaAdmin() {
  const atual = document.getElementById('adm-atual').value;
  const nova  = document.getElementById('adm-nova').value;
  const nova2 = document.getElementById('adm-nova2').value;
  try { adminConfig = await carregarConfigAdmin(); } catch (_) { showToast('Erro ao acessar o Supabase.', true); return; }
  if (!adminConfig || await sha256Hex(adminConfig.salt + atual) !== adminConfig.hash) { showToast('Senha atual incorreta.', true); return; }
  if (nova.length < ADMIN_MIN_SENHA) { showToast(`A nova senha precisa ter pelo menos ${ADMIN_MIN_SENHA} caracteres.`, true); return; }
  if (nova !== nova2) { showToast('As novas senhas não conferem.', true); return; }
  const salt = novoSalt();
  const cfg = { salt, hash: await sha256Hex(salt + nova) };
  try {
    await sbPatch('config', `chave=eq.${ADMIN_CHAVE}`, { valor: JSON.stringify(cfg) });
    adminConfig = cfg;
    const s = sessaoAdmin();
    gravarSessao(s && s.ate - Date.now() > 13 * 3600000);
    ['adm-atual', 'adm-nova', 'adm-nova2'].forEach(id => document.getElementById(id).value = '');
    showToast('Senha alterada. Os outros computadores vão pedir a nova senha.');
  } catch (err) { console.error(err); showToast('Erro ao salvar a nova senha.', true); }
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('login-senha').addEventListener('keydown', e => { if (e.key === 'Enter') entrarAdmin(); });
  document.getElementById('login-senha2').addEventListener('keydown', e => { if (e.key === 'Enter') entrarAdmin(); });
  iniciarAdmin();
});
