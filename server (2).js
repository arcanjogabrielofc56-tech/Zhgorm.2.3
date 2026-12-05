// ZHGORM SITE v2.3.1 — ARQUIVO ÚNICO, sem dependências (Node 18+). Rodar: node server.js
//
// RENDER: New → Web Service → seu repositório. Build Command: (vazio). Start Command: node server.js
// Variáveis de ambiente (Environment):
//   BASE_URL               endereço do site, ex.: https://zhgorm.onrender.com
//   DISCORD_CLIENT_ID      discord.com/developers → seu app → OAuth2
//   DISCORD_CLIENT_SECRET  idem
//   OWNER_ID               SEU ID do Discord (só você vê e usa a aba ADM; o servidor confere)
//   SESSION_SECRET         texto longo e aleatório
//   BRIDGE_KEY             senha inventada por você, igual à do bot gerenciador (SITE_URL + BRIDGE_KEY)
//   DATA_DIR               /var/data (monte um Disk do Render nesse caminho, senão os dados somem a cada deploy)
//   MP_ACCESS_TOKEN        opcional (Pix automático); também dá para colocar na aba ADM → Pagamento
// No Discord Developer Portal → OAuth2 → Redirects, adicione: https://SEU-SITE/auth/callback
'use strict';
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const ENV = process.env;
const PORT = Number(ENV.PORT) || 3000;
const BASE_URL = (ENV.BASE_URL || ENV.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const OWNER_ID = String(ENV.OWNER_ID || '').trim();               // SEU ID do Discord: só ele vê/usa a aba ADM
const CLIENT_ID = ENV.DISCORD_CLIENT_ID || '', CLIENT_SECRET = ENV.DISCORD_CLIENT_SECRET || '';
const SECRET = ENV.SESSION_SECRET || crypto.createHash('sha256').update(`${CLIENT_SECRET}|${OWNER_ID}|zhgorm`).digest('hex');
const BRIDGE_KEY = ENV.BRIDGE_KEY || '';                          // chave combinada com o bot gerenciador
const DATA_DIR = path.resolve(ENV.DATA_DIR || './data');
const SECURE = BASE_URL.startsWith('https');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

// ───────────── utilidades ─────────────
const KEY = crypto.createHash('sha256').update(SECRET).digest();
const enc = (s) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', KEY, iv); const b = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
const dec = (s) => { try { const b = Buffer.from(s, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch (_) { return ''; } };
const sign = (obj) => { const p = Buffer.from(JSON.stringify(obj)).toString('base64url'); return `${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`; };
const unsign = (tok) => { try { const [p, m] = String(tok).split('.'); const ok = crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); if (m.length !== ok.length || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(ok))) return null; const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp && o.exp < Date.now() ? null : o; } catch (_) { return null; } };
const safeEq = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const uid = () => crypto.randomBytes(8).toString('hex');
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const nowIso = () => new Date().toISOString();

// ───────────── banco (JSON, escrita adiada) ─────────────
const DB_FILE = path.join(DATA_DIR, 'db.json');
const DEFAULTS = () => ({
  cfg: {
    siteName: 'Zhgorm', version: '2.3', invite: 'https://discord.gg/kKGXmjyd45',
    heroTitle: 'ZHGORM', heroSub: 'O bot que cuida do seu servidor do primeiro ao último membro.',
    heroText: 'Moderação automática, economia com níveis, música 24h, tickets, sorteios e boas-vindas personalizadas em um único bot. Você escolhe o plano, preenche os dados do seu bot e recebe o painel: nome, imagem e comportamento mudam aqui, sem tocar em uma linha de código.',
    pixKey: '', pixName: '', pixNote: 'Depois de pagar, clique em "Já paguei". A confirmação é feita pela equipe em poucos minutos.', mp: '',
  },
  plans: [
    { id: 'starter', name: 'Starter', tag: 'Para o primeiro servidor', price: 29.9, days: 30, servers: 1, popular: false, on: true, features: ['1 servidor Discord', 'Moderação automática básica', 'Boas-vindas personalizadas', 'Atualizações inclusas', 'Suporte por ticket'] },
    { id: 'pro', name: 'Pro', tag: 'O favorito das comunidades', price: 59.9, days: 30, servers: 3, popular: true, on: true, features: ['3 servidores Discord', 'Economia, níveis e sorteios', 'Música e rádio 24h', 'Logs avançados e antiraid', 'Painel de tickets completo', 'Suporte prioritário'] },
    { id: 'elite', name: 'Elite', tag: 'Para redes de servidores', price: 119.9, days: 30, servers: 10, popular: false, on: true, features: ['10 servidores Discord', 'Bot com nome e avatar próprios', 'Comandos exclusivos sob demanda', 'Backup automático de configuração', 'API de integração', 'Suporte dedicado no WhatsApp'] },
  ],
  notices: [{ id: 'n1', kind: 'Atualização', version: 'v2.3', title: 'Segurança, XP e idiomas', text: 'Anti-raid, anti-link, captcha, log de entrada/saída, XP por chat e call, convites rastreados, sorteios com requisitos, backup automático e painéis em PT/EN/ES.', url: '', at: nowIso() }],
  tut: null, users: {}, orders: {}, bots: {}, edits: [], surveys: [], bridge: { last: 0 },
});
let db = DEFAULTS();
try { const j = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); db = { ...DEFAULTS(), ...j, cfg: { ...DEFAULTS().cfg, ...(j.cfg || {}) } }; } catch (_) {}
let dbTimer = null;
const save = () => { clearTimeout(dbTimer); dbTimer = setTimeout(flush, 700); };
function flush() { try { const t = `${DB_FILE}.tmp`; fs.writeFileSync(t, JSON.stringify(db)); fs.renameSync(t, DB_FILE); } catch (e) { console.error('[db]', e.message); } }
process.on('SIGTERM', () => { flush(); process.exit(0); });

// ───────────── tutoriais padrão (editáveis na aba ADM) ─────────────
const TOKEN_STEPS = ['Abra discord.com/developers/applications e entre com sua conta.', 'Clique em "New Application", dê um nome e crie.', 'No menu lateral, abra "Bot". Clique em "Reset Token" e copie o token (ele só aparece uma vez).', 'Ainda em "Bot", ative as 3 "Privileged Gateway Intents": Presence, Server Members e Message Content.', 'Nunca compartilhe o token com ninguém. Se vazar, clique em "Reset Token" de novo.'];
const TUT_VERSION = 3;
const PAY_PATH = 'No bot, abra /panel → Loja → Pagamentos';
const DEFAULT_TUT = () => ({
  v: TUT_VERSION,
  pay: [
    { id: 'mp', name: 'Mercado Pago', badge: 'Pix automático', desc: 'Pix confirmado sozinho. Você só informa o Access Token de produção.', steps: ['Entre em mercadopago.com.br/developers e faça login.', 'Vá em "Suas integrações" e crie uma aplicação (Pagamentos online).', 'Abra a aplicação → "Credenciais de produção" e copie o "Access Token" (começa com APP_USR-).', PAY_PATH + ' → botão "Mercado Pago".', 'Escolha Ativado, cole o token e salve.', 'Faça um Pix de teste de R$ 1 para conferir.'] },
    { id: 'efi', name: 'Efí Bank', badge: 'Certificado .p12', desc: 'Pix pela Efí. Precisa de Client ID, Client Secret, chave Pix aleatória e o certificado .p12.', steps: ['Entre na sua conta Efí (sejaefi.com.br) e abra a área de API.', 'Crie uma aplicação e ative os escopos de cobrança Pix. Use o ambiente de Produção.', 'Copie o Client ID e o Client Secret.', 'Gere/baixe o certificado de Produção (.p12).', 'Crie uma chave Pix aleatória na conta Efí e copie.', PAY_PATH + ' → "Efí Bank". Preencha Client ID, Client Secret, Chave Pix Aleatória e envie o arquivo .p12.', 'Ative o método e salve.'] },
    { id: 'delta', name: 'Delta Wallet', badge: 'Chave de API', desc: 'Receba na Delta Wallet, veja o saldo e saque pelo próprio bot.', steps: ['Crie sua conta em deltaapplications.com.br.', 'Abra a carteira (dashboard → wallet) e gere uma chave de API (começa com delta_wk_).', PAY_PATH + ' → "Delta Wallet" → "Conectar API".', 'Escolha Ativado, cole a chave e salve. Ela nunca é exibida de volta.', 'Use "Atualizar saldo" para ver o saldo e "Sacar" para enviar o dinheiro à sua chave Pix (CPF, CNPJ, e-mail, telefone ou aleatória).'] },
    { id: 'woovi', name: 'Woovi (OpenPix)', badge: 'AppID', desc: 'Pix pela Woovi. Informe o AppID da API.', steps: ['Entre no painel da Woovi (app.woovi.com).', 'Abra API/Plugins e crie uma nova API.', 'Copie o AppID.', PAY_PATH + ' → "Woovi".', 'Escolha Ativado, cole o AppID e salve.'] },
    { id: 'pushinpay', name: 'PushinPay', badge: 'Token da API', desc: 'Pix pela PushinPay. Informe o token gerado no painel.', steps: ['Entre no painel da PushinPay.', 'Gere o token da API na área de integrações/API.', PAY_PATH + ' → "PushinPay".', 'Escolha Ativado, cole o token e salve.'] },
    { id: 'abacate', name: 'AbacatePay', badge: 'Chave da API', desc: 'Pix pela AbacatePay. Use a chave de produção.', steps: ['Entre no painel da AbacatePay.', 'Gere uma chave de API. Para vender de verdade use a de produção (abc_prod_...); abc_dev_... é só teste.', PAY_PATH + ' → "AbacatePay".', 'Escolha Ativado, cole a chave e salve.'] },
    { id: 'asaas', name: 'Asaas', badge: 'Chave da API', desc: 'Pix pela Asaas. Se a conta exigir CPF do cliente, use chave|cpf.', steps: ['Entre na sua conta Asaas.', 'Em Integrações, gere a chave de API (começa com $aact_).', PAY_PATH + ' → "Asaas".', 'Cole a chave e salve. Se a sua conta exigir CPF do cliente, escreva a chave, uma barra vertical e o CPF: chave|cpf.', 'Escolha Ativado.'] },
    { id: 'manual', name: 'Pagamento manual', badge: 'Sem integração', desc: 'O cliente paga na sua chave Pix e a equipe confirma a entrega.', steps: [PAY_PATH + ' → "Pagamento manual".', 'Escolha Ativado.', 'Informe a sua chave Pix.', 'Escreva a mensagem que o cliente verá junto do pagamento (opcional) e salve.', 'Dica: use o comando /deliver dentro do carrinho para aprovar depois de conferir o pagamento.', 'Em "Bloquear bancos" você impede pagamentos vindos de bancos específicos (ex.: inter, nu).'] },
  ],
  bot: [
    { id: 'token', name: 'Como pegar o token do bot', desc: 'Onde gerar, onde guardar e como usar.', steps: TOKEN_STEPS },
    { id: 'add', name: 'Como adicionar o bot ao servidor', desc: 'Depois da compra, convide o bot para o seu servidor.', steps: ['Na aba Planos, finalize a compra e preencha nome e token do bot.', 'Escolha o servidor na lista (aparecem os servidores onde você gerencia).', 'Clique em "Adicionar ao meu servidor" e autorize.', 'Em poucos minutos o bot fica online. Edite nome, foto, banner e cor na aba Painel.'] },
    { id: 'perm', name: 'Permissões e cargo do bot', desc: 'Para moderação, XP e convites funcionarem.', steps: ['Dê ao bot: Gerenciar Servidor, Expulsar, Banir, Moderar Membros, Gerenciar Cargos e Gerenciar Mensagens.', 'Coloque o cargo do bot ACIMA dos cargos que ele precisa entregar (ex.: verificado).', 'Use /add_permission para escolher quem da equipe pode usar os comandos de administração.'] },
  ],
  cmds: [
    { group: 'Administração (equipe)', items: [
      { cmd: '/panel', desc: 'Painel de controle: Loja, Suporte, Automações, Comunidade, Segurança e Configurações. O botão pequeno troca o idioma (EN, PT-BR, ES).', use: 'Digite /panel e escolha a categoria no seletor.' },
      { cmd: '/status', desc: 'Diagnóstico rápido do bot e da loja.', use: '/status' },
      { cmd: '/feedbacks', desc: 'Configura o sistema de avaliações.', use: '/feedbacks' },
      { cmd: '/add_permission', desc: 'Dá a um usuário permissão para usar os comandos da equipe.', use: '/add_permission user:@pessoa' },
      { cmd: '/remove_permission', desc: 'Tira essa permissão de um usuário.', use: '/remove_permission user:@pessoa' },
      { cmd: '/list_permissions', desc: 'Lista quem tem permissão.', use: '/list_permissions' },
      { cmd: '/admin_recovery', desc: 'Recuperação administrativa de acesso com e-mail e código.', use: '/admin_recovery email:... code:...' },
      { cmd: '/affiliates', desc: 'Vendas, pontos e saldo de um afiliado.', use: '/affiliates user:@afiliado' },
      { cmd: '/restore_backup', desc: 'Restaura os dados do bot a partir de um arquivo de backup (só o dono).', use: '/restore_backup file:backup-....json.gz' },
    ] },
    { group: 'Loja (equipe)', items: [
      { cmd: '/manage_product', desc: 'Edita um produto (também pelo botão direito na mensagem do produto → Manage Product).', use: '/manage_product product:Nome' },
      { cmd: '/manage_item', desc: 'Gerencia um item do produto (também pelo menu Manage Items).', use: '/manage_item item:Nome' },
      { cmd: '/manage_stock', desc: 'Gerencia o estoque (também pelo menu Manage Stock).', use: '/manage_stock item:Nome' },
      { cmd: '/create_bulk_coupon', desc: 'Cria um cupom que vale para todos os produtos. Opcionais: dias, usos máximos, quantidade, cargo, compra mínima e máxima.', use: '/create_bulk_coupon name:BEMVINDO discount:10 days:7' },
      { cmd: '/remove_bulk_coupon', desc: 'Remove um cupom criado para todos os produtos.', use: '/remove_bulk_coupon name:BEMVINDO' },
      { cmd: '/generate_pix', desc: 'Gera uma cobrança Pix avulsa para um usuário.', use: '/generate_pix amount:... user:@pessoa product:... delivery:...' },
      { cmd: '/deliver', desc: 'Aprova o carrinho do canal sem pagamento (útil no pagamento manual).', use: 'Dentro do canal do carrinho: /deliver' },
      { cmd: '/stock_alert', desc: 'Aviso de estoque baixo: liga/desliga, número mínimo e canal.', use: '/stock_alert enabled:true threshold:5 channel:#logs' },
      { cmd: '/giveaway', desc: 'Sorteio com botão de participar. Aceita requisitos: cargo, convites rastreados e nível mínimo.', use: '/giveaway prize:Nitro duration:1d winners:1 role:@Membro invites:3 level:5' },
    ] },
    { group: 'Suporte (equipe)', items: [
      { cmd: '/close_ticket', desc: 'Fecha o ticket atual e envia a avaliação por DM.', use: '/close_ticket reason:Resolvido' },
      { cmd: '/archive_ticket', desc: 'Arquiva o ticket atual.', use: '/archive_ticket reason:...' },
    ] },
    { group: 'Servidor (equipe)', items: [
      { cmd: '/send_message', desc: 'Envia uma mensagem personalizada a um canal (normal, embed ou container), com imagem ou vídeo opcional.', use: '/send_message channel:#avisos style:container' },
      { cmd: '/say', desc: 'Envia um texto no canal atual.', use: '/say text:Olá!' },
      { cmd: '/dm', desc: 'Envia uma mensagem privada a um usuário.', use: '/dm user:@pessoa message:...' },
      { cmd: '/clear', desc: 'Apaga mensagens do canal (de 1 a 100).', use: '/clear amount:20' },
      { cmd: '/lock · /unlock', desc: 'Tranca e destranca o canal atual.', use: 'No canal desejado: /lock' },
      { cmd: '/close_chat · /open_chat', desc: 'Fecha e reabre o chat para os membros (canal atual ou o escolhido).', use: '/close_chat channel:#geral' },
      { cmd: '/connect', desc: 'Liga ou desliga o bot em um canal de voz (Call 24/7).', use: '/connect channel:#call' },
      { cmd: '/verify', desc: 'Abre o painel de verificação do servidor.', use: '/verify' },
      { cmd: '/sync_customers', desc: 'Dá o cargo de cliente a quem já comprou.', use: '/sync_customers' },
      { cmd: '/create_emojis', desc: 'Cria os emojis padrão do bot no servidor.', use: '/create_emojis' },
      { cmd: '/protecao_chat', desc: 'Proteção automática: bloqueia palavras/temas e imagens, com mute ou ban.', use: '/protecao_chat acao:... termo:... punicao:... duracao_minutos:60' },
    ] },
    { group: 'Membros', items: [
      { cmd: '/profile', desc: 'Gasto total, pedidos e posição no ranking de compradores (também pelo menu View Profile).', use: '/profile user:@pessoa' },
      { cmd: '/leaderboard', desc: 'Maiores compradores do servidor.', use: '/leaderboard' },
      { cmd: '/my_orders', desc: 'Suas últimas compras.', use: '/my_orders' },
      { cmd: '/music', desc: 'Player de música: call ou canal, busca, favoritas e playlists.', use: '/music' },
      { cmd: '/tutorial', desc: 'Guia do bot em texto ou vídeo.', use: '/tutorial' },
      { cmd: '/rank', desc: 'Seu nível de XP (chat e call) ou o de outro membro.', use: '/rank user:@pessoa' },
      { cmd: '/top', desc: 'Ranking Top 10 de XP do servidor.', use: '/top' },
      { cmd: '/invites', desc: 'Quantos membros você (ou outra pessoa) convidou: entradas, saídas e contas falsas.', use: '/invites user:@pessoa' },
      { cmd: '/product_link', desc: 'Gera o seu link de afiliado de um produto.', use: '/product_link' },
      { cmd: '/redeem_affiliate', desc: 'Pede o resgate dos seus ganhos de afiliado em Pix ou pontos (abre um ticket).', use: '/redeem_affiliate type:pix details:...' },
      { cmd: '/recover', desc: 'Recupera o acesso ao bot com e-mail e código de recuperação.', use: '/recover email:... code:...' },
      { cmd: '/my-applications', desc: 'Gerencia o seu bot hospedado: nome, foto, banner, cor e permissões.', use: '/my-applications' },
    ] },
    { group: 'Loja de bots (dono)', items: [
      { cmd: '/bot_store', desc: 'Abre o painel de administração da loja de bots.', use: '/bot_store' },
      { cmd: '/update_bots', desc: 'Envia o código mais novo para todos os bots hospedados.', use: '/update_bots' },
    ] },
  ],
});
db.tut = (db.tut && db.tut.v >= TUT_VERSION) ? db.tut : DEFAULT_TUT();

class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (msg, code = 400) => { throw new HttpError(code, msg); };

// ───────────── HTTP helpers ─────────────
function httpJson(url, opts = {}) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(15000) }).then(async (r) => { let j = null; try { j = await r.json(); } catch (_) {} return { ok: r.ok, status: r.status, json: j }; });
}
const parseCookies = (h) => Object.fromEntries(String(h || '').split(/;\s*/).filter(Boolean).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; }));
const cookie = (name, val, age) => `${name}=${encodeURIComponent(val)}; Path=/; HttpOnly; SameSite=Lax;${SECURE ? ' Secure;' : ''} Max-Age=${age}`;
function readBody(req, max = 6 * 1024 * 1024) {
  return new Promise((res, rej) => { let n = 0; const ch = []; req.on('data', (c) => { n += c.length; if (n > max) { rej(new HttpError(413, 'Corpo grande demais (máx. 6 MB).')); req.destroy(); } else ch.push(c); }); req.on('end', () => res(Buffer.concat(ch).toString('utf8'))); req.on('error', rej); });
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || ''; // no Render o IP real vem em x-forwarded-for
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const hits = new Map();
function limited(ip, key, max, winMs) { const k = `${key}:${ip}`; const t = Date.now(); const a = (hits.get(k) || []).filter((x) => t - x < winMs); a.push(t); hits.set(k, a); if (hits.size > 5000) hits.delete(hits.keys().next().value); return a.length > max; }

const SEC_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://discord.com" };
function send(res, code, body, headers = {}) { res.writeHead(code, { ...SEC_HEADERS, ...headers }); res.end(body); }
const sendJson = (res, code, obj) => send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });

// ───────────── sessão ─────────────
function sessionOf(req) {
  const s = unsign(parseCookies(req.headers.cookie).zs);
  if (!s || !s.id) return null;
  const u = db.users[s.id]; if (!u) return null;
  return { id: s.id, name: u.name, avatar: u.avatar, isOwner: Boolean(OWNER_ID) && safeEq(s.id, OWNER_ID) };
}
const needUser = (me) => me || bad('Entre com o Discord primeiro.', 401);
const needOwner = (me) => (me && me.isOwner ? me : bad('Acesso negado.', 403)); // ÚNICA porta da aba ADM: valida no servidor, não só na tela

// ───────────── Discord OAuth ─────────────
const redirectUri = () => `${BASE_URL}/auth/callback`;
async function handleAuth(req, res, url) {
  if (url.pathname === '/auth/login') {
    if (!CLIENT_ID || !CLIENT_SECRET) return send(res, 500, 'Configure DISCORD_CLIENT_ID e DISCORD_CLIENT_SECRET.', { 'Content-Type': 'text/plain; charset=utf-8' });
    const st = crypto.randomBytes(16).toString('hex');
    const q = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: 'code', scope: 'identify guilds', state: st, prompt: 'none' });
    return send(res, 302, '', { Location: `https://discord.com/oauth2/authorize?${q}`, 'Set-Cookie': cookie('zst', st, 600) });
  }
  if (url.pathname === '/auth/callback') {
    const st = parseCookies(req.headers.cookie).zst; const code = url.searchParams.get('code');
    if (!code || !st || !safeEq(st, url.searchParams.get('state') || '')) return send(res, 400, 'Login inválido. Tente de novo.', { 'Content-Type': 'text/plain; charset=utf-8' });
    const tk = await httpJson('https://discord.com/api/v10/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirectUri() }) });
    if (!tk.ok) return send(res, 400, 'O Discord recusou o login.', { 'Content-Type': 'text/plain; charset=utf-8' });
    const H = { Authorization: `Bearer ${tk.json.access_token}` };
    const me = await httpJson('https://discord.com/api/v10/users/@me', { headers: H });
    const gl = await httpJson('https://discord.com/api/v10/users/@me/guilds', { headers: H });
    if (!me.ok) return send(res, 400, 'Não consegui ler seu perfil.', { 'Content-Type': 'text/plain; charset=utf-8' });
    const guilds = (gl.ok && Array.isArray(gl.json) ? gl.json : []).filter((g) => g.owner || (BigInt(g.permissions || 0) & 0x28n) !== 0n).slice(0, 100).map((g) => ({ id: g.id, name: clip(g.name, 60) }));
    db.users[me.json.id] = { name: clip(me.json.global_name || me.json.username, 40), avatar: me.json.avatar ? `https://cdn.discordapp.com/avatars/${me.json.id}/${me.json.avatar}.png?size=128` : '', guilds, at: nowIso() };
    save();
    return send(res, 302, '', { Location: '/#painel', 'Set-Cookie': [cookie('zs', sign({ id: me.json.id, exp: Date.now() + 30 * 86400e3 }), 30 * 86400), cookie('zst', '', 0)] });
  }
  if (url.pathname === '/auth/logout') return send(res, 302, '', { Location: '/', 'Set-Cookie': cookie('zs', '', 0) });
}

// ───────────── conteúdo público ─────────────
const publicPlans = () => db.plans.filter((p) => p.on !== false).map(({ id, name, tag, price, days, servers, popular, features }) => ({ id, name, tag, price, days, servers, popular, features }));
function stateFor(me) {
  const out = { cfg: { siteName: db.cfg.siteName, version: db.cfg.version, invite: db.cfg.invite, heroTitle: db.cfg.heroTitle, heroSub: db.cfg.heroSub, heroText: db.cfg.heroText, pixManual: Boolean(db.cfg.pixKey), pixAuto: Boolean(db.cfg.mp || ENV.MP_ACCESS_TOKEN) }, plans: publicPlans(), notices: [...db.notices].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 50), tut: db.tut, me: null, loginUrl: '/auth/login', loginReady: Boolean(CLIENT_ID && CLIENT_SECRET) };
  if (me) {
    const u = db.users[me.id];
    out.me = { id: me.id, name: me.name, avatar: me.avatar, isOwner: me.isOwner, guilds: (u.guilds || []).slice(0, 100) };
    out.orders = Object.values(db.orders).filter((o) => o.userId === me.id).sort((a, b) => b.at.localeCompare(a.at)).map(orderView);
    out.bots = Object.values(db.bots).filter((b) => b.userId === me.id).map((b) => ({ id: b.id, name: b.botName, plan: b.planLabel, status: b.status, expiresAt: b.expiresAt || null, pending: db.edits.filter((e) => e.botId === b.id && e.status !== 'done' && e.status !== 'error').length, last: lastResult(b.id) }));
  }
  return out;
}
const lastResult = (botId) => { const e = [...db.edits].reverse().find((x) => x.botId === botId && (x.status === 'done' || x.status === 'error')); return e ? { ok: e.status === 'done', msg: e.msg || '', at: e.doneAt || e.at } : null; };
const orderView = (o) => ({ id: o.id, planName: o.planName, price: o.price, status: o.status, at: o.at, pix: o.pix ? { code: o.pix.code, qr: o.pix.qr } : null, manual: o.manual || false, botName: o.botName || '', msg: o.msg || '', invite: o.invite || '', guildId: o.guildId || '' });

// ───────────── pagamentos ─────────────
const mpToken = () => (db.cfg.mp ? dec(db.cfg.mp) : '') || ENV.MP_ACCESS_TOKEN || '';
async function createPix(order) {
  const t = mpToken();
  if (!t) { order.manual = true; return; }
  const r = await httpJson('https://api.mercadopago.com/v1/payments', { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': order.id }, body: JSON.stringify({ transaction_amount: Number(order.price), description: `Zhgorm - ${order.planName}`, payment_method_id: 'pix', payer: { email: 'cliente@zhgorm.app' }, external_reference: order.id }) });
  const d = r.json && r.json.point_of_interaction && r.json.point_of_interaction.transaction_data;
  if (!r.ok || !d) { console.error('[mp]', r.status, JSON.stringify(r.json).slice(0, 300)); bad('Não consegui gerar o Pix agora. Tente de novo em instantes.', 502); }
  order.mpId = String(r.json.id); order.pix = { code: d.qr_code, qr: d.qr_code_base64 };
}
async function refreshOrder(o) {
  if (o.status === 'awaiting_payment' && o.mpId && mpToken()) {
    const r = await httpJson(`https://api.mercadopago.com/v1/payments/${o.mpId}`, { headers: { Authorization: `Bearer ${mpToken()}` } });
    if (r.ok && r.json.status === 'approved' && Number(r.json.transaction_amount) >= Number(o.price)) { o.status = 'paid'; o.paidAt = nowIso(); save(); }
  }
}
function botIdFromToken(token) { try { return Buffer.from(String(token).split('.')[0], 'base64').toString('utf8'); } catch (_) { return ''; } }
const inviteUrl = (clientId, guildId) => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: clientId, permissions: '8', scope: 'bot applications.commands', ...(guildId ? { guild_id: guildId, disable_guild_select: 'true' } : {}) })}`;

// ───────────── upload de imagem (foto/banner) ─────────────
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
function parseUpload(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || '')) || bad('Imagem inválida (use PNG, JPG, WEBP ou GIF).');
  const buf = Buffer.from(m[2], 'base64'); if (!buf.length || buf.length > 4 * 1024 * 1024) bad('A imagem precisa ter até 4 MB.');
  return { buf, ext: EXT[m[1]] };
}
function writeUpload(u) { const id = `${uid()}.${u.ext}`; fs.writeFileSync(path.join(DATA_DIR, 'uploads', id), u.buf); return `${BASE_URL}/u/${id}`; }

// ───────────── API ─────────────
const COLOR = /^#?[0-9a-f]{6}$/i;
const SNOW = /^\d{15,25}$/;
async function api(req, res, url, me, body) {
  const p = url.pathname.slice(5); const ip = clientIp(req);
  const post = req.method === 'POST';
  if (post) { const o = req.headers.origin; if (o && o !== BASE_URL && !o.startsWith('http://localhost')) bad('Origem inválida.', 403); if (limited(ip, 'p', 90, 60000)) bad('Muitas requisições. Espere um pouco.', 429); }

  // ----- ponte com o bot gerenciador (chave secreta, sem sessão) -----
  if (p === 'bridge/sync' && post) {
    if (!BRIDGE_KEY || !safeEq(req.headers['x-bridge-key'] || '', BRIDGE_KEY)) bad('Chave inválida.', 401);
    if (Array.isArray(body.bots)) { db.bots = {}; for (const b of body.bots.slice(0, 5000)) if (b && /^[\w-]{1,64}$/.test(String(b.id)) && !['__proto__', 'constructor', 'prototype'].includes(String(b.id)) && SNOW.test(String(b.userId))) db.bots[String(b.id)] = { id: String(b.id), userId: String(b.userId), botName: clip(b.botName, 40), planLabel: clip(b.planLabel, 40), status: clip(b.status, 20), expiresAt: b.expiresAt || null }; }
    for (const a of (body.acks || []).slice(0, 200)) { const e = db.edits.find((x) => x.id === a.id); if (e) { e.status = a.ok ? 'done' : 'error'; e.msg = clip(a.message, 300); e.doneAt = nowIso(); } }
    for (const a of (body.provisionAcks || []).slice(0, 50)) { const o = db.orders[a.id]; if (o) { o.status = a.ok ? 'active' : 'failed'; o.msg = clip(a.message, 300); delete o.tokenEnc; } }
    db.bridge.last = Date.now();
    const t = Date.now();
    const edits = db.edits.filter((e) => e.status === 'pending' || (e.status === 'sent' && t - e.sentAt > 10 * 60000)).slice(0, 20);
    edits.forEach((e) => { e.status = 'sent'; e.sentAt = t; });
    const provisions = Object.values(db.orders).filter((o) => o.status === 'setup_sent' && o.tokenEnc).slice(0, 5).map((o) => ({ orderId: o.id, userId: o.userId, planLabel: o.planName, days: o.days, price: o.price, name: o.botName, token: dec(o.tokenEnc) }));
    provisions.forEach((x) => { db.orders[x.orderId].status = 'provisioning'; });
    save();
    return { edits: edits.map(({ id, botId, userId, action, value }) => ({ id, botId, userId, action, value })), provisions };
  }

  if (p === 'state') return stateFor(me);

  if (p === 'survey' && post) {
    if (limited(ip, 'sv', 5, 3600e3)) bad('Obrigado! Já recebemos sua resposta.');
    db.surveys.push({ at: nowIso(), userId: me ? me.id : null, skipped: Boolean(body.skip), kind: clip(body.kind, 30), text: clip(body.text, 200) }); if (db.surveys.length > 3000) db.surveys.shift(); save();
    return { ok: true };
  }

  // ----- compra -----
  if (p === 'checkout' && post) {
    needUser(me); if (limited(ip, 'co', 10, 3600e3)) bad('Muitas tentativas. Espere um pouco.', 429);
    const plan = db.plans.find((x) => x.id === body.planId && x.on !== false) || bad('Plano inválido.');
    const o = { id: uid(), userId: me.id, planId: plan.id, planName: plan.name, price: Number(plan.price), days: plan.days === null ? null : Number(plan.days), status: 'awaiting_payment', at: nowIso() };
    await createPix(o); db.orders[o.id] = o; save();
    return { order: orderView(o), pixKey: o.manual ? { key: db.cfg.pixKey, name: db.cfg.pixName, note: db.cfg.pixNote } : null };
  }
  if (p.startsWith('order/')) {
    needUser(me); const [, id, act] = p.split('/'); const o = db.orders[id]; if (!o || o.userId !== me.id) bad('Pedido não encontrado.', 404);
    if (!act) { await refreshOrder(o); return { order: orderView(o), pixKey: o.manual ? { key: db.cfg.pixKey, name: db.cfg.pixName, note: db.cfg.pixNote } : null }; }
    if (act === 'paid' && post) { if (o.status !== 'awaiting_payment' || !o.manual) bad('Ação indisponível.'); o.status = 'review'; o.reviewAt = nowIso(); save(); return { order: orderView(o) }; }
    if (act === 'setup' && post) {
      await refreshOrder(o); if (!['paid', 'failed'].includes(o.status)) bad('O pagamento ainda não foi confirmado.');
      const name = clip(body.name, 32).trim(); const token = String(body.token || '').trim();
      if (name.length < 2) bad('Dê um nome ao bot (2 a 32 letras).');
      if (!/^[\w.-]{50,120}$/.test(token)) bad('Token inválido. Copie de novo no Portal do Desenvolvedor.');
      const gid = body.guildId ? String(body.guildId) : ''; if (gid && !(db.users[me.id].guilds || []).some((g) => g.id === gid)) bad('Servidor inválido.');
      const chk = await httpJson('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bot ${token}` } });
      if (!chk.ok) bad('O Discord não aceitou esse token. Gere um novo e cole de novo.');
      o.botName = name; o.tokenEnc = enc(token); o.clientId = chk.json.id; o.guildId = gid; o.invite = inviteUrl(chk.json.id, gid); o.status = 'setup_sent'; o.msg = ''; save();
      return { order: orderView(o) };
    }
  }

  // ----- editar bot (SÓ quem comprou: o servidor compara o dono do bot com a sessão) -----
  if (p === 'edit' && post) {
    needUser(me); if (limited(ip, 'ed', 40, 3600e3)) bad('Muitas edições. Espere um pouco.', 429);
    const botId = String(body.botId == null ? '' : body.botId);
    const bot = hasOwn(db.bots, botId) ? db.bots[botId] : null;
    if (!bot || bot.userId !== me.id) bad('Esse bot não é seu.', 403);   // mesma resposta para "não existe" e "é de outro": não revela nada
    if (bot.status !== 'active') bad('Esse bot não está ativo. Renove o plano para editar.');
    if (bot.expiresAt && new Date(bot.expiresAt).getTime() < Date.now()) bad('O plano desse bot venceu. Renove para editar.');
    // 1ª fase: valida TUDO (nada é gravado se algum campo estiver errado)
    const jobs = [];
    if (body.name != null && String(body.name).trim()) { const v = clip(body.name, 32).trim(); if (v.length < 2) bad('O nome precisa ter de 2 a 32 caracteres.'); jobs.push({ action: 'name', value: v }); }
    for (const k of ['avatar', 'banner']) {
      if (body[`${k}Data`]) jobs.push({ action: k, upload: parseUpload(body[`${k}Data`]) });
      else if (body[k] && String(body[k]).trim()) { const v = String(body[k]).trim(); if (!/^https:\/\/\S+$/i.test(v) || v.length > 500) bad('Use um link HTTPS (até 500 caracteres) ou envie um arquivo.'); jobs.push({ action: k, value: v }); }
    }
    if (body.color) { if (!COLOR.test(String(body.color))) bad('Cor inválida.'); jobs.push({ action: 'color', value: `#${String(body.color).replace('#', '')}` }); }
    for (const k of ['perms', 'unperms']) if (body[k] && String(body[k]).trim()) { const ids = String(body[k]).split(/[\s,;]+/).filter(Boolean); if (!ids.length || ids.length > 20 || ids.some((x) => !SNOW.test(x))) bad('IDs inválidos (use IDs numéricos do Discord, até 20).'); jobs.push({ action: k, value: ids.join(' ') }); }
    if (!jobs.length) bad('Nada para alterar.');
    // 2ª fase: grava. Um pedido novo do mesmo tipo substitui o que ainda estava na fila (evita acumular)
    for (const j of jobs) {
      const value = j.upload ? writeUpload(j.upload) : j.value;
      db.edits = db.edits.filter((e) => !(e.botId === bot.id && e.action === j.action && e.status === 'pending'));
      db.edits.push({ id: uid(), botId: bot.id, userId: me.id, action: j.action, value, status: 'pending', at: nowIso() });
    }
    db.edits = db.edits.slice(-800); save();
    return { ok: true, queued: jobs.length };
  }

  // ----- ADM (somente o dono) -----
  if (p.startsWith('admin/')) {
    needOwner(me); const a = p.slice(6);
    if (a === 'data') return { cfg: { ...db.cfg, mp: undefined, hasMp: Boolean(db.cfg.mp), envMp: Boolean(ENV.MP_ACCESS_TOKEN) }, plans: db.plans, notices: db.notices, tut: db.tut, orders: Object.values(db.orders).sort((x, y) => y.at.localeCompare(x.at)).slice(0, 100).map((o) => ({ ...orderView(o), userId: o.userId, planId: o.planId })), surveys: db.surveys.slice(-100).reverse(), bots: Object.keys(db.bots).length, bridge: { last: db.bridge.last, configured: Boolean(BRIDGE_KEY) }, edits: db.edits.slice(-30).reverse() };
    if (!post) bad('Método inválido.', 405);
    if (a === 'plans') { const list = (Array.isArray(body.plans) ? body.plans : bad('Lista inválida.')).slice(0, 12).map((x) => ({ id: clip(x.id || uid(), 24).replace(/[^\w-]/g, '') || uid(), name: clip(x.name, 30) || 'Plano', tag: clip(x.tag, 80), price: num(x.price, 0, 0, 100000), days: x.days === null || x.days === '' ? null : num(x.days, 30, 1, 3650), servers: num(x.servers, 1, 1, 1000), popular: Boolean(x.popular), on: x.on !== false, features: (Array.isArray(x.features) ? x.features : []).map((f) => clip(f, 90)).filter(Boolean).slice(0, 12) })); if (!list.length) bad('Mantenha ao menos um plano.'); db.plans = list; save(); return { ok: true }; }
    if (a === 'cfg') {
      const c = db.cfg; for (const k of ['siteName', 'version', 'heroTitle', 'heroSub', 'heroText', 'pixKey', 'pixName', 'pixNote', 'invite']) if (body[k] != null) c[k] = clip(body[k], k === 'heroText' ? 800 : 200);
      if (body.invite && !/^https:\/\//.test(c.invite)) c.invite = 'https://discord.gg/kKGXmjyd45';
      if (body.mpClear) c.mp = ''; else if (body.mp && String(body.mp).trim()) c.mp = enc(String(body.mp).trim());
      save(); return { ok: true };
    }
    if (a === 'notice') { const n = { id: uid(), kind: clip(body.kind, 20) || 'Atualização', version: clip(body.version, 16), title: clip(body.title, 100) || bad('Informe o título.'), text: clip(body.text, 600), url: /^https:\/\//.test(body.url || '') ? clip(body.url, 300) : '', at: nowIso() }; db.notices.push(n); save(); return { ok: true }; }
    if (a === 'notice/delete') { db.notices = db.notices.filter((n) => n.id !== body.id); save(); return { ok: true }; }
    if (a === 'tut') { const t = body.tut; if (!t || !Array.isArray(t.pay) || !Array.isArray(t.bot) || !Array.isArray(t.cmds)) bad('JSON inválido.'); t.v = TUT_VERSION; db.tut = t; save(); return { ok: true }; }
    if (a === 'tut/reset') { db.tut = DEFAULT_TUT(); save(); return { ok: true }; }
    if (a === 'order') { const o = db.orders[body.id] || bad('Pedido não encontrado.', 404); if (body.action === 'confirm' && ['awaiting_payment', 'review'].includes(o.status)) { o.status = 'paid'; o.paidAt = nowIso(); } else if (body.action === 'cancel') o.status = 'canceled'; else if (body.action === 'retry' && o.status === 'failed') o.status = 'paid'; else bad('Ação inválida.'); save(); return { ok: true }; }
  }
  bad('Rota não encontrada.', 404);
}

// ───────────── servidor ─────────────
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, BASE_URL);
    if (url.pathname === '/healthz') return send(res, 200, 'ok');
    if (url.pathname.startsWith('/auth/')) return await handleAuth(req, res, url);
    if (url.pathname.startsWith('/u/')) {
      const f = path.basename(url.pathname); const ext = f.split('.').pop(); const type = Object.entries(EXT).find(([, v]) => v === ext);
      if (!type || !/^[a-f0-9]{16}\.\w+$/.test(f)) return send(res, 404, 'Not found');
      try { return send(res, 200, fs.readFileSync(path.join(DATA_DIR, 'uploads', f)), { 'Content-Type': type[0], 'Cache-Control': 'public, max-age=86400' }); } catch (_) { return send(res, 404, 'Not found'); }
    }
    if (url.pathname.startsWith('/api/')) {
      let body = {};
      if (req.method === 'POST') { const raw = await readBody(req); try { body = raw ? JSON.parse(raw) : {}; } catch (_) { bad('JSON inválido.'); } if (!/json/.test(req.headers['content-type'] || '')) bad('Tipo inválido.'); }
      return sendJson(res, 200, await api(req, res, url, sessionOf(req), body));
    }
    if (req.method === 'GET' && (url.pathname === '/' || !path.extname(url.pathname))) return send(res, 200, PAGE, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    send(res, 404, 'Not found');
  } catch (e) {
    if (e instanceof HttpError) return sendJson(res, e.code, { error: e.message });
    console.error('[erro]', e); sendJson(res, 500, { error: 'Erro interno.' });
  }
});
server.listen(PORT, () => { console.log(`[zhgorm-site] no ar em ${BASE_URL} (porta ${PORT})`); if (!OWNER_ID) console.warn('[aviso] OWNER_ID vazio: ninguém terá acesso à aba ADM.'); if (!CLIENT_ID) console.warn('[aviso] Falta DISCORD_CLIENT_ID/SECRET: o login não funcionará.'); });

// ───────────── página (HTML/CSS/JS embutidos) ─────────────
const PAGE = String.raw`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Zhgorm — Bot de Discord</title><meta name="description" content="Zhgorm: bot de Discord com moderação, economia, música, tickets e sorteios. Compre, adicione ao seu servidor e edite pelo site."><meta name="theme-color" content="#000000"><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Crect width=%2732%27 height=%2732%27 rx=%278%27 fill=%27%23fff%27/%3E%3Ctext x=%2716%27 y=%2723%27 font-size=%2720%27 font-weight=%27900%27 text-anchor=%27middle%27 fill=%27%23000%27%3EZ%3C/text%3E%3C/svg%3E"><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet"><style>:root{--bg:#000;--card:#0a0a0a;--card2:#111;--line:#232323;--tx:#f4f4f4;--mu:#8b8b8b;--ok:#4ade80;--er:#f87171}
*{box-sizing:border-box;margin:0;-webkit-tap-highlight-color:transparent}
html{scroll-behavior:smooth}
body{background:#000;color:var(--tx);font-family:'Inter',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.5;padding-bottom:84px;min-height:100vh;background-image:radial-gradient(circle at 20% -10%,#1c1c1c 0,#000 45%)}
a{color:inherit}
button,input,textarea,select{font:inherit;color:inherit}
.wrap{max-width:880px;margin:0 auto;padding:0 18px}
header{position:sticky;top:0;z-index:20;background:rgba(0,0,0,.82);backdrop-filter:blur(14px);border-bottom:1px solid var(--line)}
header .wrap{display:flex;align-items:center;gap:12px;height:62px}
.logo{display:flex;align-items:center;gap:10px;font-weight:800;letter-spacing:.04em;cursor:pointer}
.mark{width:32px;height:32px;border-radius:10px;background:linear-gradient(135deg,#fff,#555 60%,#000);display:grid;place-items:center;color:#000;font-weight:900;border:1px solid #444}
.sp{flex:1}
.pill{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);border-radius:999px;padding:6px 14px;font-size:13px;color:var(--mu);background:#0c0c0c}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid #333;border-radius:14px;padding:12px 20px;font-weight:600;background:#0b0b0b;cursor:pointer;transition:.18s}
.btn:hover{border-color:#777;transform:translateY(-1px)}
.btn.w{background:#fff;color:#000;border-color:#fff}
.btn.sm{padding:8px 14px;font-size:14px;border-radius:12px}
.btn.full{width:100%}
.btn:disabled{opacity:.45;cursor:not-allowed;transform:none}
.gbtn{background:linear-gradient(115deg,#fff 0%,#bdbdbd 30%,#4d4d4d 68%,#050505 100%);color:#fff;border:1px solid #6a6a6a;font-weight:800;text-shadow:0 0 3px #000,0 0 7px #000,0 1px 2px #000;box-shadow:0 8px 28px rgba(255,255,255,.08)}
.gbtn:hover{filter:brightness(1.12);border-color:#fff}
.avatar{width:34px;height:34px;border-radius:50%;border:1px solid #444;object-fit:cover;background:#222}
.crown{width:38px;height:38px;border-radius:12px;border:1px solid #6b5a2a;background:#1f1a0d;display:grid;place-items:center;cursor:pointer;color:#f5c542}
section.tab{display:none;padding:26px 0 40px}
section.tab.on{display:block;animation:in .25s ease}
@keyframes in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.kick{font-size:12px;letter-spacing:.24em;color:var(--mu);text-transform:uppercase;margin-bottom:8px}
h1{font-size:clamp(46px,13vw,92px);line-height:.95;font-weight:900;letter-spacing:-.02em}
h2{font-size:clamp(26px,6vw,38px);font-weight:800;letter-spacing:-.01em;line-height:1.15}
h3{font-size:19px;font-weight:700}
.mu{color:var(--mu)}
.hero{border:1px solid var(--line);border-radius:30px;padding:34px 24px;background:linear-gradient(160deg,#171717 0%,#050505 55%,#000 100%);position:relative;overflow:hidden}
.hero:after{content:"";position:absolute;right:-90px;top:-90px;width:300px;height:300px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.16),transparent 70%)}
.hero p.lead{font-size:clamp(20px,4.6vw,26px);font-weight:600;margin:18px 0 12px;max-width:560px}
.row{display:flex;gap:12px;flex-wrap:wrap;margin-top:22px}
.card{border:1px solid var(--line);border-radius:24px;background:var(--card);padding:22px;margin-top:16px}
.grid{display:grid;gap:16px}
@media(min-width:760px){.g3{grid-template-columns:repeat(3,1fr)}.g2{grid-template-columns:repeat(2,1fr)}}
.plan{position:relative;display:flex;flex-direction:column;gap:6px}
.plan.pop{border-color:#8a8a8a;background:linear-gradient(180deg,#151515,#0a0a0a)}
.badge{position:absolute;top:-13px;left:22px;background:#fff;color:#000;font-size:11px;font-weight:800;letter-spacing:.14em;padding:6px 14px;border-radius:999px}
.price{font-size:44px;font-weight:900;letter-spacing:-.03em;margin-top:8px}
.price small{font-size:15px;font-weight:500;color:var(--mu);letter-spacing:0}
.feat{list-style:none;display:grid;gap:10px;margin:14px 0 20px;padding:0}
.feat li{display:flex;gap:10px;align-items:flex-start}
.feat svg{flex:none;margin-top:3px}
.acc{border:1px solid var(--line);border-radius:22px;background:var(--card);overflow:hidden;margin-top:16px}
.acc>div.it{padding:18px 22px;border-top:1px solid var(--line);cursor:pointer}
.acc>div.it:first-child{border-top:0}
.acc .hd{display:flex;gap:12px;align-items:center}
.acc .hd .t{flex:1}
.acc .tag{font-size:11px;letter-spacing:.18em;color:var(--mu);text-transform:uppercase}
.acc .bd{display:none;margin-top:12px;color:#cfcfcf}
.acc .it.open .bd{display:block}
.acc .it.open .chev{transform:rotate(180deg)}
.chev{transition:.2s;color:var(--mu)}
ol.steps{padding-left:20px;display:grid;gap:8px}
code,.mono{font-family:ui-monospace,Menlo,Consolas,monospace;background:#161616;border:1px solid #262626;border-radius:8px;padding:2px 7px;font-size:.92em}
.pay{background:linear-gradient(160deg,#141414,#070707);border:1px solid #2a2a2a;border-radius:22px;padding:18px;display:flex;flex-direction:column;gap:10px}
.pay .top{display:flex;align-items:center;justify-content:space-between}
.ic{width:46px;height:46px;border-radius:14px;background:#fff;color:#000;display:grid;place-items:center;font-weight:900}
.st{font-size:12px;border:1px solid #333;border-radius:999px;padding:3px 10px;background:#0f0f0f}
.st.g{color:var(--ok);border-color:#14532d}
.tabs{display:flex;gap:8px;overflow-x:auto;padding:4px 0 2px;margin:16px 0 4px}
.tabs button{border:1px solid var(--line);background:#0b0b0b;border-radius:999px;padding:9px 18px;cursor:pointer;white-space:nowrap;color:var(--mu)}
.tabs button.on{background:#fff;color:#000;border-color:#fff;font-weight:700}
label{display:block;font-size:14px;color:#cfcfcf;margin:14px 0 6px}
input,textarea,select{width:100%;background:#0e0e0e;border:1px solid #2b2b2b;border-radius:14px;padding:12px 14px;outline:none}
input:focus,textarea:focus,select:focus{border-color:#aaa}
input[type=color]{padding:3px;height:46px}
input[type=checkbox]{width:auto}
textarea{min-height:90px;resize:vertical}
.note{border:1px solid var(--line);border-radius:14px;padding:12px 14px;font-size:14px;color:var(--mu);background:#090909;margin-top:12px}
.ok{color:var(--ok)}.er{color:var(--er)}
.notice{display:flex;flex-direction:column;gap:8px}
.notice .m{display:flex;justify-content:space-between;align-items:center}
.k{display:inline-block;border:1px solid #444;border-radius:999px;padding:5px 14px;font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;background:#fff;color:#000}
.k.m2{background:transparent;color:var(--mu);border-color:#333}
nav.bot{position:fixed;left:0;right:0;bottom:0;z-index:30;background:rgba(0,0,0,.92);backdrop-filter:blur(14px);border-top:1px solid var(--line)}
nav.bot .wrap{display:flex;justify-content:space-around;padding:8px 6px}
nav.bot button{background:none;border:0;display:flex;flex-direction:column;align-items:center;gap:3px;color:#777;font-size:12px;padding:6px 10px;cursor:pointer;border-radius:12px;min-width:62px}
nav.bot button.on{color:#fff}
nav.bot button.on svg{filter:drop-shadow(0 0 6px #fff)}
.ov{position:fixed;inset:0;z-index:60;display:grid;place-items:center;padding:18px;background:rgba(0,0,0,.72);backdrop-filter:blur(8px)}
.md{width:100%;max-width:520px;max-height:92vh;overflow:auto;background:#0a0a0a;border:1px solid #2f2f2f;border-radius:26px;padding:24px;animation:in .2s}
.md .x{float:right;background:none;border:0;font-size:26px;cursor:pointer;color:var(--mu)}
.survey{background:linear-gradient(135deg,#000 0%,#2a2a2a 45%,#e8e8e8 100%);border:1px solid #666;box-shadow:0 30px 90px rgba(0,0,0,.7)}
.survey .chip{border:1px solid #777;background:rgba(0,0,0,.55);border-radius:999px;padding:9px 16px;cursor:pointer;font-weight:600}
.survey .chip.on{background:#fff;color:#000;border-color:#fff}
.survey input,.survey textarea{background:rgba(0,0,0,.6);border-color:#777}
.qr{background:#fff;border-radius:18px;padding:12px;width:230px;max-width:100%;display:block;margin:12px auto}
.prev{border:1px solid var(--line);border-radius:22px;overflow:hidden;background:#080808}
.prev .bn{height:110px;background:linear-gradient(120deg,#222,#050505) center/cover}
.prev .ab{display:flex;align-items:center;gap:14px;padding:0 18px 18px;margin-top:-34px}
.prev img.av{width:72px;height:72px;border-radius:50%;border:4px solid #080808;background:#222;object-fit:cover}
.toast{position:fixed;left:50%;bottom:98px;transform:translateX(-50%);background:#fff;color:#000;border-radius:14px;padding:12px 18px;z-index:90;font-weight:600;max-width:90vw;box-shadow:0 10px 40px rgba(0,0,0,.6)}
.toast.er{background:#2a0d0d;color:#fecaca;border:1px solid #7f1d1d}
table{width:100%;border-collapse:collapse;font-size:14px}
td,th{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.sec{margin-top:26px}
footer{color:var(--mu);font-size:13px;text-align:center;padding:30px 0}
</style></head><body><header id="hd"></header><main><section class="tab on" id="t-home"></section><section class="tab" id="t-painel"></section><section class="tab" id="t-planos"></section><section class="tab" id="t-tut"></section><section class="tab" id="t-avisos"></section><section class="tab" id="t-adm"></section></main><footer>Zhgorm · Zero Humans Global · © 2026</footer><nav class="bot" id="nv"></nav><script>(function(){
'use strict';
var $=function(s,r){return (r||document).querySelector(s)};
var BLANK='data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
function h(t,a){var e=document.createElement(t);a=a||{};for(var k in a){var v=a[k];if(k==='class')e.className=v;else if(k.slice(0,2)==='on')e.addEventListener(k.slice(2),v);else if(k==='value')e.value=v;else if(v===true)e.setAttribute(k,'');else if(v!==false&&v!=null)e.setAttribute(k,v);}
 for(var i=2;i<arguments.length;i++){(function add(x){if(Array.isArray(x))x.forEach(add);else if(x!=null&&x!==false)e.append(x.nodeType?x:document.createTextNode(String(x)));})(arguments[i]);}return e;}
function svg(d,s){var w=document.createElement('span');w.innerHTML='<svg width="'+(s||22)+'" height="'+(s||22)+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+d+'</svg>';return w.firstChild;}
var IC={grid:'<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',cart:'<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.6 12.4a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/>',book:'<path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z"/><path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/>',bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',chat:'<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 1 1 21 11.5z"/>',crown:'<path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/>',check:'<path d="M20 6 9 17l-5-5"/>',chev:'<path d="m6 9 6 6 6-6"/>'};
var ic=function(n,s){return svg(IC[n],s)};
var S=null,tab='home',timer=null;
function api(p,b){return fetch('/api/'+p,{method:b?'POST':'GET',headers:b?{'content-type':'application/json'}:{},body:b?JSON.stringify(b):undefined}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Erro');return j;});});}
function toast(m,err){var t=h('div',{class:'toast'+(err?' er':'')},m);document.body.append(t);setTimeout(function(){t.remove()},3800);}
function fail(e){toast(e.message||'Erro',true);}
var brl=function(n){return 'R$ '+Number(n).toFixed(2).replace('.',',');};
var fdate=function(s){try{return new Date(s).toLocaleDateString('pt-BR',{day:'2-digit',month:'short',year:'numeric'});}catch(e){return ''}};
function field(label,input){return h('div',{},h('label',{},label),input);}
function modal(content,cls,onClose){var ov=h('div',{class:'ov'});var m=h('div',{class:'md '+(cls||'')},h('button',{class:'x',onclick:close},'×'),content);ov.append(m);document.body.append(ov);ov.addEventListener('mousedown',function(e){if(e.target===ov&&!cls)close();});function close(){clearInterval(timer);ov.remove();if(onClose)onClose();}return {close:close,box:m};}
function acc(items){var box=h('div',{class:'acc'});items.forEach(function(it){var row=h('div',{class:'it'},h('div',{class:'hd'},h('div',{class:'t'},it.tag?h('div',{class:'tag'},it.tag):null,h('h3',{},it.title),it.sub?h('div',{class:'mu',style:'margin-top:4px;font-size:15px'},it.sub):null),h('span',{class:'chev'},ic('chev'))),h('div',{class:'bd'},it.body));row.addEventListener('click',function(e){if(e.target.closest('.bd a,.bd button,.bd input'))return;row.classList.toggle('open');});box.append(row);});return box;}
function steps(list){return h('ol',{class:'steps'},(list||[]).map(function(s){return h('li',{},s);}));}
function login(){location.href='/auth/login';}

/* ---------- navegação ---------- */
var TABS=[['painel','Painel','grid'],['planos','Planos','cart'],['tut','Tutoriais','book'],['avisos','Avisos','bell'],['servidor','Servidor','chat']];
function go(t){if(t==='servidor'){window.open(S.cfg.invite,'_blank','noopener');return;}tab=t;location.hash=t;render();window.scrollTo(0,0);}
function shell(){
 var hd=$('#hd');hd.innerHTML='';
 hd.append(h('div',{class:'wrap'},h('div',{class:'logo',onclick:function(){go('home')}},h('div',{class:'mark'},'Z'),S.cfg.siteName),h('div',{class:'sp'}),
  S.me&&S.me.isOwner?h('div',{class:'crown',title:'ADM',onclick:function(){go('adm')}},ic('crown')):null,
  S.me?h('div',{style:'display:flex;gap:10px;align-items:center'},h('img',{class:'avatar',src:S.me.avatar||BLANK,alt:''}),h('a',{class:'pill',href:'/auth/logout'},'Sair')):h('button',{class:'btn sm w',onclick:login},'Entrar com Discord')));
 var nv=$('#nv');nv.innerHTML='';nv.append(h('div',{class:'wrap'},TABS.map(function(t){return h('button',{class:tab===t[0]?'on':'',onclick:function(){go(t[0])}},ic(t[2]),t[1]);})));
}
function render(){
 shell();document.querySelectorAll('section.tab').forEach(function(s){s.classList.toggle('on',s.id==='t-'+tab);});
 var el=$('#t-'+tab);if(!el)return;el.innerHTML='';var fn={home:vHome,painel:vPanel,planos:vPlans,tut:vTut,avisos:vNotices,adm:vAdmin}[tab];if(fn)el.append(h('div',{class:'wrap'},fn()));
}

/* ---------- início ---------- */
function vHome(){
 var c=S.cfg;
 return [h('div',{class:'hero'},h('div',{class:'kick'},'Bot de Discord · v'+c.version),h('h1',{},c.heroTitle),h('p',{class:'lead'},c.heroSub),h('p',{class:'mu'},c.heroText),
  h('div',{class:'row'},h('button',{class:'btn w',onclick:function(){go('planos')}},'Adquirir o '+c.siteName+' →'),h('button',{class:'btn',onclick:function(){tutTab='bot';go('tut');}},'Como pegar o token'))),
  h('div',{class:'sec'},h('div',{class:'kick'},'Tutoriais'),h('h2',{},'Tokens e comandos, explicados'),h('p',{class:'mu',style:'margin-top:6px'},'De onde vem o token do bot, como configurar cada pagamento e como cada comando funciona no servidor.'),
   acc(S.tut.bot.map(function(t){return {tag:'Passo a passo',title:t.name,sub:t.desc,body:steps(t.steps)};})),
   h('div',{class:'row'},h('button',{class:'btn',onclick:function(){go('tut')}},'Ver todos os tutoriais →'))),
  h('div',{class:'sec'},h('div',{class:'kick'},'Avisos'),h('h2',{},'Últimas atualizações'),S.notices.slice(0,2).map(noticeCard),h('div',{class:'row'},h('button',{class:'btn',onclick:function(){go('avisos')}},'Todos os avisos →')))];
}
function noticeCard(n){return h('div',{class:'card notice'},h('div',{class:'m'},h('span',{class:'k'},n.kind),h('span',{class:'mono mu'},n.version)),h('h3',{},n.title),h('p',{class:'mu'},n.text),h('div',{class:'m',style:'border-top:1px solid var(--line);padding-top:10px;margin-top:6px'},h('span',{class:'mu',style:'font-size:14px'},fdate(n.at)),n.url?h('a',{href:n.url,target:'_blank',rel:'noopener noreferrer'},'Ler ↗'):null));}
function vNotices(){return [h('div',{class:'kick'},'Avisos'),h('h2',{},'Últimas atualizações'),h('p',{class:'mu',style:'margin:6px 0 4px'},'Notas de versão e comunicados publicados pelo dono do bot.'),S.notices.length?S.notices.map(noticeCard):h('div',{class:'note'},'Nenhum aviso ainda.')];}

/* ---------- planos + compra ---------- */
function vPlans(){
 return [h('div',{class:'kick'},'Planos'),h('h2',{},'Escolha o plano do seu bot'),h('p',{class:'mu',style:'margin:6px 0 22px'},'Pague pelo Pix, informe o token do seu bot e adicione ao seu servidor. Tudo pelo site.'),
  h('div',{class:'grid g3'},S.plans.map(function(p){return h('div',{class:'card plan'+(p.popular?' pop':''),style:'margin-top:'+(p.popular?'14px':'16px')},p.popular?h('div',{class:'badge'},'MAIS POPULAR'):null,h('h3',{},p.name),h('div',{class:'mu'},p.tag),h('div',{class:'price'},brl(p.price),h('small',{},p.days?' /'+(p.days===30?'mês':p.days+' dias'):' vitalício')),h('div',{class:'mu',style:'letter-spacing:.14em;font-size:13px;text-transform:uppercase'},p.servers+(p.servers>1?' servidores':' servidor')),
   h('ul',{class:'feat'},(p.features||[]).map(function(f){return h('li',{},ic('check',18),h('span',{},f));})),h('button',{class:'btn gbtn full',style:'margin-top:auto;padding:15px',onclick:function(){buy(p)}},'Comprar '+p.name));}))];
}
function buy(p){if(!S.me){toast('Entre com o Discord para comprar.');return setTimeout(login,700);}
 api('checkout',{planId:p.id}).then(function(r){openOrder(r.order.id);load(true);}).catch(fail);}
function openOrder(id){
 var m=modal(h('div',{}),'',function(){load(true);});var box=m.box;var cur=null;
 function draw(r){var o=r.order,k=r.pixKey;var body=h('div',{class:'bd2'});cur=o.status;
  body.append(h('h2',{style:'font-size:26px'},o.planName),h('div',{class:'mu'},brl(o.price)));
  if(o.status==='awaiting_payment'){
   if(o.pix){body.append(h('p',{class:'mu',style:'margin-top:14px'},'Escaneie o QR Code ou copie o código Pix. A confirmação é automática.'),h('img',{class:'qr',alt:'QR Pix',src:'data:image/png;base64,'+o.pix.qr}),h('button',{class:'btn full',onclick:function(){navigator.clipboard.writeText(o.pix.code).then(function(){toast('Código Pix copiado!')});}},'Copiar código Pix'),h('div',{class:'note'},'Aguardando o pagamento…'));}
   else{body.append(h('div',{class:'card',style:'margin-top:14px'},h('div',{class:'kick'},'Pix manual'),h('div',{},'Chave: ',h('span',{class:'mono'},(k&&k.key)||'(o dono ainda não definiu a chave)')),k&&k.name?h('div',{class:'mu'},'Nome: '+k.name):null,h('div',{style:'margin-top:8px'},'Valor: ',h('b',{},brl(o.price)))),h('div',{class:'note'},(k&&k.note)||''),h('button',{class:'btn gbtn full',style:'margin-top:14px',onclick:function(){api('order/'+o.id+'/paid',{}).then(function(x){draw(x);}).catch(fail);}},'Já paguei'));}
  }else if(o.status==='review'){body.append(h('div',{class:'note'},'Recebemos o seu aviso. Estamos conferindo o pagamento; esta janela atualiza sozinha.'));}
  else if(o.status==='paid'||o.status==='failed'){
   var nm=h('input',{placeholder:'Nome do bot',maxlength:32}),tk=h('input',{type:'password',placeholder:'Token do bot',autocomplete:'off'});
   var gs=h('select',{},h('option',{value:''},'Escolher o servidor na hora de autorizar'),(S.me.guilds||[]).map(function(g){return h('option',{value:g.id},g.name);}));
   body.append(h('p',{class:o.status==='failed'?'er':'ok',style:'margin-top:14px'},o.status==='failed'?('Não consegui subir o bot: '+(o.msg||'erro')+'. Confira o token e tente de novo.'):'Pagamento confirmado! Agora configure o seu bot.'),field('Nome do bot',nm),field('Token do bot',tk),h('div',{class:'mu',style:'font-size:13px;margin-top:6px'},'Não sabe pegar o token? Veja em Tutoriais → Bot e token. Ele é guardado criptografado e apagado depois que o bot sobe.'),field('Servidor',gs),
    h('button',{class:'btn gbtn full',style:'margin-top:16px',onclick:function(){api('order/'+o.id+'/setup',{name:nm.value,token:tk.value,guildId:gs.value}).then(function(x){draw({order:x.order});}).catch(fail);}},'Criar meu bot'));
  }else if(o.status==='setup_sent'||o.status==='provisioning'){body.append(h('div',{class:'note'},'Estamos criando o seu bot (alguns minutos). Enquanto isso, adicione-o ao seu servidor:'),o.invite?h('a',{class:'btn w full',style:'margin-top:14px',href:o.invite,target:'_blank',rel:'noopener noreferrer'},'Adicionar ao meu servidor'):null,h('div',{class:'mu',style:'font-size:13px;margin-top:10px'},'No Portal do Discord, ative as 3 Privileged Gateway Intents do bot.'));}
  else if(o.status==='active'){body.append(h('p',{class:'ok',style:'margin-top:14px'},'Seu bot está no ar!'),h('button',{class:'btn w full',style:'margin-top:12px',onclick:function(){m.close();go('painel');}},'Editar meu bot'));}
  else body.append(h('div',{class:'note'},'Pedido: '+o.status+'.'));
  var old=box.querySelector('.bd2');if(old)old.remove();box.append(body);
  clearInterval(timer);if(['awaiting_payment','review','setup_sent','provisioning'].indexOf(o.status)>-1&&!(o.status==='awaiting_payment'&&o.manual)){timer=setInterval(function(){api('order/'+o.id).then(function(x){if(x.order.status!==cur)draw(x);}).catch(function(){});},4000);}
 }
 api('order/'+id).then(draw).catch(fail);
}

/* ---------- painel: editar bot ---------- */
function vPanel(){
 var out=[h('div',{class:'kick'},'Painel rápido'),h('h2',{},'Seu bot, do seu jeito')];
 if(!S.me)return out.concat([h('p',{class:'mu',style:'margin:8px 0 16px'},'Entre com o Discord para ver os bots que você comprou e editá-los.'),h('button',{class:'btn gbtn',onclick:login,style:'padding:15px 26px'},'Entrar com Discord')]);
 out.push(h('span',{class:'pill',style:'margin:8px 0'},'Só você edita'));
 var pend=S.orders.filter(function(o){return ['awaiting_payment','review','paid','failed','setup_sent','provisioning'].indexOf(o.status)>-1;});
 if(pend.length)out.push(h('div',{class:'card'},h('h3',{},'Pedidos em andamento'),pend.map(function(o){return h('div',{style:'display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:12px'},h('div',{},h('b',{},o.planName),h('div',{class:'mu',style:'font-size:13px'},brl(o.price)+' · '+o.status)),h('button',{class:'btn sm',onclick:function(){openOrder(o.id)}},'Continuar'));})));
 if(!S.bots.length){out.push(h('div',{class:'card'},h('p',{class:'mu'},'Você ainda não tem bots ativos. Comprou pelo Discord? Entre com a mesma conta e ele aparece aqui sozinho (pode levar até 1 minuto). Ou veja os planos.'),h('button',{class:'btn gbtn',style:'margin-top:14px;padding:14px 24px',onclick:function(){go('planos')}},'Ver planos')));return out;}
 var sel=h('select',{},S.bots.map(function(b){return h('option',{value:b.id},b.name+' · '+b.plan);}));var holder=h('div',{});
 function form(){var b=S.bots.filter(function(x){return x.id===sel.value})[0];holder.innerHTML='';
  var nm=h('input',{placeholder:'Novo nome',maxlength:32,value:b.name||''}),av=h('input',{placeholder:'Link da foto (https://…) ou envie um arquivo abaixo'}),avf=h('input',{type:'file',accept:'image/*'}),bn=h('input',{placeholder:'Link do banner (https://…) ou envie um arquivo abaixo'}),bnf=h('input',{type:'file',accept:'image/*'}),co=h('input',{type:'color',value:'#ffffff'}),useCo=h('input',{type:'checkbox'}),pa=h('input',{placeholder:'IDs que podem usar os comandos (separe por espaço)'}),pr=h('input',{placeholder:'IDs para remover a permissão'});
  var pv=h('div',{class:'prev'},h('div',{class:'bn'}),h('div',{class:'ab'},h('img',{class:'av',alt:'',src:BLANK}),h('div',{},h('b',{style:'font-size:18px'},b.name),h('div',{class:'mu',style:'font-size:13px'},'Plano '+b.plan+(b.expiresAt?' · até '+fdate(b.expiresAt):' · vitalício')+' · '+b.status))));
  function rd(f,cb){if(!f.files[0])return cb(null);if(f.files[0].size>4*1024*1024){toast('Imagem acima de 4 MB.',true);return;}var r=new FileReader();r.onload=function(){cb(r.result)};r.readAsDataURL(f.files[0]);}
  avf.addEventListener('change',function(){rd(avf,function(d){if(d)pv.querySelector('img.av').src=d;});});bnf.addEventListener('change',function(){rd(bnf,function(d){if(d)pv.querySelector('.bn').style.backgroundImage='url('+d+')';});});
  var btn=h('button',{class:'btn gbtn full',style:'margin-top:20px;padding:15px',onclick:function(){
   btn.disabled=true;rd(avf,function(ad){rd(bnf,function(bd){var body={botId:b.id};if(nm.value.trim()&&nm.value.trim()!==b.name)body.name=nm.value.trim();if(ad)body.avatarData=ad;else if(av.value.trim())body.avatar=av.value.trim();if(bd)body.bannerData=bd;else if(bn.value.trim())body.banner=bn.value.trim();if(useCo.checked)body.color=co.value;if(pa.value.trim())body.perms=pa.value.trim();if(pr.value.trim())body.unperms=pr.value.trim();
    api('edit',body).then(function(r){toast('Enviado ao bot! ('+r.queued+' alteração'+(r.queued>1?'ões':'')+')');load(true);}).catch(fail).then(function(){btn.disabled=false;});});});}},'Aplicar no bot');
  holder.append(pv,field('Nome do bot',nm),field('Foto do bot',av),avf,field('Banner',bn),bnf,field('Cor dos painéis',h('div',{style:'display:flex;gap:10px;align-items:center'},co,h('label',{style:'margin:0;white-space:nowrap'},useCo,' alterar'))),field('Dar permissão de comandos',pa),field('Remover permissão',pr),btn,
   h('div',{class:'note'},'Você pode mudar nome, foto, banner, cor e permissões. A descrição do perfil não é editável. O Discord limita trocas de nome (cerca de 2 por hora).'),
   b.pending?h('div',{class:'note'},b.pending+' alteração(ões) aguardando o bot aplicar…'):null,b.last?h('div',{class:'note '+(b.last.ok?'ok':'er')},'Última mudança: '+b.last.msg):null);}
 sel.addEventListener('change',form);out.push(h('div',{class:'card'},field('Seu bot',sel),holder));form();return out;
}

/* ---------- tutoriais ---------- */
var tutTab='pay',cq='';
function vTut(){
 var T=S.tut;var tabs=[['pay','Pagamentos'],['cmds','Comandos'],['bot','Bot e token']];
 var out=[h('div',{class:'kick'},'Tutoriais'),h('h2',{},'Aprenda a usar tudo'),h('div',{class:'tabs'},tabs.map(function(t){return h('button',{class:tutTab===t[0]?'on':'',onclick:function(){tutTab=t[0];render();}},t[1]);}))];
 if(tutTab==='pay'){out.push(h('p',{class:'mu'},'Toque em um método para ver como configurar no bot.'),h('div',{class:'grid g2',style:'margin-top:14px'},T.pay.map(function(p){return h('div',{class:'pay'},h('div',{class:'top'},h('div',{class:'ic'},p.name.slice(0,2).toUpperCase()),h('span',{class:'st g'},p.badge||'')),h('h3',{},p.name),h('div',{class:'mu',style:'font-size:15px'},p.desc),h('button',{class:'btn w full',onclick:function(){modal(h('div',{},h('h2',{style:'font-size:24px;margin-bottom:6px'},p.name),h('p',{class:'mu',style:'margin-bottom:14px'},p.desc),steps(p.steps)));}},'Ver tutorial'));})));}
 if(tutTab==='bot')out.push(acc(T.bot.map(function(t){return {tag:'Passo a passo',title:t.name,sub:t.desc,body:steps(t.steps)};})));
 if(tutTab==='cmds'){var q=h('input',{placeholder:'Buscar comando…',value:cq});var list=h('div',{});var draw=function(){list.innerHTML='';var qq=cq.toLowerCase();T.cmds.forEach(function(g){var items=g.items.filter(function(i){return !qq||(i.cmd+i.desc).toLowerCase().indexOf(qq)>-1;});if(!items.length)return;list.append(h('div',{class:'kick',style:'margin-top:22px'},g.group),acc(items.map(function(i){return {title:i.cmd,sub:i.desc,body:h('div',{},h('div',{class:'mu'},'Como usar:'),h('div',{style:'margin-top:4px'},h('span',{class:'mono'},i.use||i.cmd)))};})));});if(!list.children.length)list.append(h('div',{class:'note'},'Nenhum comando encontrado.'));};
  q.addEventListener('input',function(){cq=q.value;draw();});out.push(h('p',{class:'mu',style:'margin-bottom:10px'},'Explicação de todos os comandos do bot.'),q,list);draw();}
 return out;
}

/* ---------- ADM (só o dono; o servidor também valida) ---------- */
var A=null,at='plans';
function vAdmin(){
 if(!S.me||!S.me.isOwner)return [h('div',{class:'note'},'Acesso negado.')];
 var box=h('div',{},h('div',{class:'mu'},'Carregando…'));
 api('admin/data').then(function(d){A=d;box.innerHTML='';box.append(adminBody());}).catch(function(e){box.innerHTML='';box.append(h('div',{class:'note er'},e.message));});
 return [h('div',{class:'kick'},'Administração'),h('h2',{},'Painel do dono'),box];
}
function adminBody(){
 var tabs=[['plans','Planos'],['pay','Pagamento'],['notices','Avisos'],['site','Site'],['tut','Tutoriais'],['orders','Pedidos'],['surveys','Respostas']];
 var body=h('div',{});
 var bar=h('div',{class:'tabs'},tabs.map(function(t){return h('button',{class:at===t[0]?'on':'',onclick:function(){at=t[0];render();}},t[1]);}));
 var f={plans:aPlans,pay:aPay,notices:aNotices,site:aSite,tut:aTut,orders:aOrders,surveys:aSurveys}[at];body.append(f());
 return h('div',{},bar,body,h('div',{class:'note'},'Ponte com o bot: '+(A.bridge.configured?(A.bridge.last?'última sincronização '+new Date(A.bridge.last).toLocaleString('pt-BR'):'configurada, aguardando o bot'):'BRIDGE_KEY não configurada')+' · '+A.bots+' bot(s) sincronizado(s)'));
}
function post(p,b,ok){return api('admin/'+p,b).then(function(){toast(ok||'Salvo!');return api('admin/data');}).then(function(d){A=d;render();}).catch(fail);}
function aPlans(){
 var rows=A.plans.map(function(p){return JSON.parse(JSON.stringify(p));});var wrap=h('div',{});
 function draw(){wrap.innerHTML='';rows.forEach(function(p,i){var n=h('input',{value:p.name}),t=h('input',{value:p.tag||''}),pr=h('input',{type:'number',step:'0.01',value:p.price}),d=h('input',{type:'number',value:p.days===null?'':p.days,placeholder:'vazio = vitalício'}),sv=h('input',{type:'number',value:p.servers}),ft=h('textarea',{},(p.features||[]).join('\n')),po=h('input',{type:'checkbox'}),on=h('input',{type:'checkbox'});po.checked=!!p.popular;on.checked=p.on!==false;
  var sync=function(){p.name=n.value;p.tag=t.value;p.price=Number(pr.value);p.days=d.value===''?null:Number(d.value);p.servers=Number(sv.value);p.features=ft.value.split('\n').map(function(x){return x.trim()}).filter(Boolean);p.popular=po.checked;p.on=on.checked;};
  [n,t,pr,d,sv,ft,po,on].forEach(function(e){e.addEventListener('input',sync);e.addEventListener('change',sync);});
  wrap.append(h('div',{class:'card'},h('div',{class:'grid g2'},field('Nome',n),field('Subtítulo',t),field('Preço (R$)',pr),field('Dias de validade',d),field('Servidores',sv),field('Recursos (um por linha)',ft)),h('div',{style:'display:flex;gap:18px;margin-top:12px;align-items:center'},h('label',{style:'margin:0'},po,' Mais popular'),h('label',{style:'margin:0'},on,' Visível'),h('div',{class:'sp'}),h('button',{class:'btn sm',onclick:function(){rows.splice(i,1);draw();}},'Remover'))));});}
 draw();return h('div',{},wrap,h('div',{class:'row'},h('button',{class:'btn',onclick:function(){rows.push({id:'p'+Date.now().toString(36),name:'Novo plano',tag:'',price:10,days:30,servers:1,popular:false,on:true,features:[]});draw();}},'+ Adicionar plano'),h('button',{class:'btn gbtn',onclick:function(){post('plans',{plans:rows});}},'Salvar planos')));
}
function aPay(){
 var c=A.cfg;var mp=h('input',{type:'password',placeholder:c.hasMp?'(token salvo — digite para trocar)':'Access Token do Mercado Pago',autocomplete:'off'}),pk=h('input',{value:c.pixKey||'',placeholder:'Chave Pix (CPF, e-mail, telefone ou aleatória)'}),pn=h('input',{value:c.pixName||'',placeholder:'Nome do recebedor'}),nt=h('textarea',{},c.pixNote||'');
 return h('div',{},h('div',{class:'card'},h('h3',{},'Onde o Pix cai'),h('p',{class:'mu',style:'margin-top:6px'},'1) Pix automático: informe o Access Token do Mercado Pago. O Pix cai na SUA conta Mercado Pago e o pedido é confirmado sozinho. 2) Pix manual: se não houver token, o cliente paga na chave abaixo e você confirma em Pedidos.'),field('Access Token Mercado Pago '+(c.hasMp||c.envMp?'(ativo)':'(vazio)'),mp),h('div',{class:'row'},h('button',{class:'btn sm',onclick:function(){post('cfg',{mpClear:true},'Token removido');}},'Remover token')),field('Chave Pix (modo manual)',pk),field('Nome do recebedor',pn),field('Instruções ao cliente',nt),h('button',{class:'btn gbtn full',style:'margin-top:16px',onclick:function(){post('cfg',{mp:mp.value,pixKey:pk.value,pixName:pn.value,pixNote:nt.value});}},'Salvar pagamento')));
}
function aNotices(){
 var k=h('select',{},['Atualização','Manutenção','Novidade','Aviso'].map(function(x){return h('option',{},x);})),v=h('input',{placeholder:'v2.4'}),t=h('input',{placeholder:'Título'}),x=h('textarea',{placeholder:'Texto do aviso'}),u=h('input',{placeholder:'Link (opcional, https://…)'});
 return h('div',{},h('div',{class:'card'},h('h3',{},'Publicar aviso'),field('Tipo',k),field('Versão',v),field('Título',t),field('Texto',x),field('Link',u),h('button',{class:'btn gbtn full',style:'margin-top:16px',onclick:function(){post('notice',{kind:k.value,version:v.value,title:t.value,text:x.value,url:u.value},'Aviso publicado!');}},'Publicar')),
  A.notices.slice().reverse().map(function(n){return h('div',{class:'card',style:'display:flex;justify-content:space-between;gap:10px;align-items:center'},h('div',{},h('b',{},n.title),h('div',{class:'mu',style:'font-size:13px'},n.kind+' '+n.version+' · '+fdate(n.at))),h('button',{class:'btn sm',onclick:function(){if(confirm('Apagar este aviso?'))post('notice/delete',{id:n.id},'Removido');}},'Apagar'));}));
}
function aSite(){
 var c=A.cfg,i={};['siteName','version','heroTitle','heroSub','invite'].forEach(function(k){i[k]=h('input',{value:c[k]||''});});i.heroText=h('textarea',{},c.heroText||'');
 return h('div',{class:'card'},field('Nome do site',i.siteName),field('Versão',i.version),field('Título grande',i.heroTitle),field('Frase de destaque',i.heroSub),field('Texto',i.heroText),field('Link do servidor Discord',i.invite),h('button',{class:'btn gbtn full',style:'margin-top:16px',onclick:function(){var b={};for(var k in i)b[k]=i[k].value;post('cfg',b);}},'Salvar site'));
}
function aTut(){
 var ta=h('textarea',{style:'min-height:380px;font-family:ui-monospace,monospace;font-size:13px'},JSON.stringify(A.tut,null,2));
 return h('div',{class:'card'},h('p',{class:'mu'},'Edite os tutoriais de pagamento (pay), do bot (bot) e dos comandos (cmds) em JSON.'),ta,h('div',{class:'row'},h('button',{class:'btn gbtn',onclick:function(){var j;try{j=JSON.parse(ta.value);}catch(e){return toast('JSON inválido: '+e.message,true);}post('tut',{tut:j});}},'Salvar tutoriais'),h('button',{class:'btn',onclick:function(){if(confirm('Voltar aos tutoriais padrão?'))post('tut/reset',{});}},'Restaurar padrão')));
}
function aOrders(){
 if(!A.orders.length)return h('div',{class:'note'},'Nenhum pedido ainda.');
 return h('div',{},A.orders.map(function(o){return h('div',{class:'card'},h('div',{style:'display:flex;justify-content:space-between;gap:8px'},h('b',{},o.planName+' · '+brl(o.price)),h('span',{class:'st'},o.status)),h('div',{class:'mu',style:'font-size:13px'},'Discord ID '+o.userId+' · '+new Date(o.at).toLocaleString('pt-BR')+(o.botName?' · bot '+o.botName:'')),o.msg?h('div',{class:'er',style:'font-size:13px'},o.msg):null,h('div',{class:'row',style:'margin-top:10px'},
  ['awaiting_payment','review'].indexOf(o.status)>-1?h('button',{class:'btn sm w',onclick:function(){post('order',{id:o.id,action:'confirm'},'Pagamento confirmado');}},'Confirmar pagamento'):null,o.status==='failed'?h('button',{class:'btn sm',onclick:function(){post('order',{id:o.id,action:'retry'});}},'Liberar nova tentativa'):null,['awaiting_payment','review'].indexOf(o.status)>-1?h('button',{class:'btn sm',onclick:function(){post('order',{id:o.id,action:'cancel'});}},'Cancelar'):null));}));
}
function aSurveys(){
 if(!A.surveys.length)return h('div',{class:'note'},'Ninguém respondeu ainda.');
 var cnt={};A.surveys.forEach(function(s){var k=s.skipped?'(pulou)':(s.kind||'outro');cnt[k]=(cnt[k]||0)+1;});
 return h('div',{},h('div',{class:'card'},Object.keys(cnt).map(function(k){return h('div',{},k+': ',h('b',{},cnt[k]));})),h('div',{class:'card'},h('table',{},A.surveys.filter(function(s){return !s.skipped}).slice(0,50).map(function(s){return h('tr',{},h('td',{},new Date(s.at).toLocaleDateString('pt-BR')),h('td',{},s.kind),h('td',{},s.text));}))));
}

/* ---------- painel inicial (pesquisa) ---------- */
function survey(){
 try{if(localStorage.getItem('zsv'))return;}catch(e){}
 var kind='',chips=['Comunidade','Vendas','Jogos','Outro'];var tx=h('textarea',{placeholder:'Escreva aqui o ramo do seu servidor…',maxlength:200});var cw=h('div',{style:'display:flex;gap:8px;flex-wrap:wrap;margin:14px 0'});
 function dc(){cw.innerHTML='';chips.forEach(function(c){cw.append(h('button',{class:'chip'+(kind===c?' on':''),onclick:function(){kind=c;dc();}},c));});}dc();
 function done(skip){try{localStorage.setItem('zsv','1');}catch(e){}api('survey',skip?{skip:true}:{kind:kind,text:tx.value}).catch(function(){});ov.remove();}
 var ov=h('div',{class:'ov'},h('div',{class:'md survey'},h('div',{class:'kick',style:'color:#ddd'},'Antes de começar'),h('h2',{},'Sobre o seu servidor'),h('p',{style:'margin-top:8px;color:#e5e5e5'},'Qual é o ramo dele? Comunidade, vendas, jogos ou outra coisa? Conte para a gente.'),cw,tx,h('div',{class:'row'},h('button',{class:'btn w',onclick:function(){done(false)}},'Enviar'),h('button',{class:'btn',style:'background:rgba(0,0,0,.55)',onclick:function(){done(true)}},'Pular'))));
 document.body.append(ov);
}

function load(quiet){return api('state').then(function(s){S=s;if(quiet&&document.querySelector('.ov'))return;render();});}
window.addEventListener('hashchange',function(){var t=location.hash.slice(1);if(t&&t!==tab&&t!=='servidor'&&S){tab=t;render();}});
var t0=location.hash.slice(1);if(t0&&['painel','planos','tut','avisos','adm'].indexOf(t0)>-1)tab=t0;
load().then(function(){survey();}).catch(function(e){document.body.append(h('div',{class:'wrap'},h('div',{class:'note er'},'Não consegui carregar: '+e.message)));});
setInterval(function(){var a=document.activeElement;if(S&&S.me&&S.bots&&S.bots.some(function(b){return b.pending})&&tab==='painel'&&!document.querySelector('.ov')&&!(a&&(a.tagName==='INPUT'||a.tagName==='TEXTAREA'||a.tagName==='SELECT'))){load(true);}},45000);
})();
</script></body></html>`;
