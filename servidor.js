// AVALIADOR DE SKINS: lê a live do TikTok, busca a skin e os preços no Roblox e entrega a página. Não usa senha.
import http from 'node:http';
import fs from 'node:fs';

const porta = process.env.PORT || 3000;
const pagina = fs.readFileSync(new URL('./pagina.html', import.meta.url));

// ---------- O QUE CADA PRESENTE FAZ: rosa, vip, capa, ouro, kick ou nada ----------
const CONFIG = {
  esperaParaVoltarSegundos: 60, maximoNaFila: 100,
  presentes: [
    { nome: 'Rosa', id: 5655, apelidos: ['rose'], acao: 'rosa' },
    { nome: 'Rosa grande', id: 8913, apelidos: ['rosa'], acao: 'vip' },
    { nome: 'Perfume', id: 5658, apelidos: ['perfume'], acao: 'capa' },
    { nome: 'Rosquinha', id: 5879, apelidos: ['doughnut', 'donut', 'rosquinha'], acao: 'ouro' },
    { nome: 'Coração com os dedos', id: 5487, apelidos: ['finger heart', 'coracao com os dedos', 'coracao de dedos'], acao: 'kick' },
  ],
};

// ---------- fila ----------
const ACOES = {
  rosa: { titulo: 'FURA FILA', rank: 1 },
  vip: { titulo: 'VIP', rank: 2 },
  capa: { titulo: 'CAPA DE REVISTA', rank: 3 },
  ouro: { titulo: 'FOTO DE OURO', rank: 4 },
  kick: { titulo: 'EXPULSAR', rank: 0 },
  nada: { titulo: 'Não faz nada', rank: 0 },
};
// Palavras comuns do chat que também são nicks válidos no Roblox.
const COMUNS = new Set(('oii oie ola opa eai sim nao não vai top lol mds pfv eu quero meu minha skin nick roblox live bom boa dia noite tarde ' +
  'linda lindo legal amei kkk obrigado obrigada valeu salve hello hey yes please pls rosa rose robux avalia avaliar vez agora proximo').split(' '));

const normal = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function lerNick(texto) {
  let t = String(texto ?? '').trim();
  const comando = t.match(/^!\s*(?:nick|skin)\s+(\S+)$/i);
  if (comando) t = comando[1];
  t = t.replace(/^@/, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_]{1,18}[A-Za-z0-9]$/.test(t)) return null;
  if ((t.match(/_/g) || []).length > 1) return null;
  if (!comando && (COMUNS.has(t.toLowerCase()) || /^(k+|(ha)+h?|(rs)+|\d{1,3})$/i.test(t))) return null;
  return t;
}

class Fila {
  constructor(config, agora = () => Date.now()) {
    this.config = config; this.agora = agora;
    this.itens = []; this.efeitos = []; this.nicks = new Map(); this.ultimaVez = new Map();
    this.combos = new Map(); this.recebidos = []; this.seq = 0; this.pausada = false;
  }
  comentario(usuario, nome, texto) {
    const nick = lerNick(texto);
    if (!nick || !usuario) return null;
    this.nicks.set(usuario, nick);
    const minhas = this.itens.filter((e) => e.usuario === usuario);
    if (minhas.length) { for (const e of minhas) e.roblox = nick; return minhas[0]; }
    const antes = this.ultimaVez.get(usuario);
    if (antes && this.agora() - antes < this.config.esperaParaVoltarSegundos * 1000) return null;
    if (this.itens.length >= this.config.maximoNaFila) return null;
    return this.entrar(usuario, nome, nick, 'normal');
  }
  entrar(usuario, nome, roblox, tipo) {
    const e = { id: ++this.seq, usuario, nome: nome || usuario, roblox: roblox || null, tipo,
      rank: ACOES[tipo]?.rank ?? 0, quando: this.agora() };
    this.itens.push(e); this.ordenar(); return e;
  }
  ordenar() { this.itens.sort((a, b) => b.rank - a.rank || a.id - b.id); }
  acharPresente(id, nome) {
    const n = normal(nome), lista = this.config.presentes;
    return lista.find((p) => p.id && Number(p.id) === Number(id)) ||
      lista.find((p) => n && (p.apelidos || []).some((a) => normal(a) === n)) || null;
  }
  // Cada combo de presentes conta uma vez, logo no primeiro envio.
  presente({ usuario, nome, id, presente, tipoPresente, fim, quantidade }) {
    const chave = usuario + ':' + (id ?? presente), agora = this.agora();
    if (Number(tipoPresente) === 1) {
      const ultimo = this.combos.get(chave);
      const emCombo = ultimo && agora - ultimo < 15000;
      if (fim) this.combos.delete(chave); else this.combos.set(chave, agora);
      if (emCombo) return null;
    }
    const p = this.acharPresente(id, presente);
    this.recebidos.unshift({ id: id ?? null, presente: presente || '', de: nome || usuario, quantidade: quantidade || 1, acao: p?.acao || null });
    this.recebidos.length = Math.min(this.recebidos.length, 15);
    if (!p || p.acao === 'nada') return null;
    return this.acionar(p.acao, usuario, nome);
  }
  acionar(acao, usuario, nome) {
    if (acao === 'kick') { this.efeitos.push({ tipo: 'kick', por: nome || usuario }); return { tipo: 'kick' }; }
    const gratis = this.itens.find((e) => e.usuario === usuario && e.tipo === 'normal');
    if (gratis) { gratis.tipo = acao; gratis.rank = ACOES[acao].rank; this.ordenar(); return gratis; }
    return this.entrar(usuario, nome, this.nicks.get(usuario), acao);
  }
  proximo() {
    if (this.pausada) return null;
    // Quem mandou presente sem dizer o nick tem 20 s para comentar; depois entra com boneco padrão.
    const i = this.itens.findIndex((e) => e.roblox || this.agora() - e.quando > 20000);
    if (i < 0) return null;
    const [e] = this.itens.splice(i, 1);
    this.ultimaVez.set(e.usuario, this.agora());
    return e;
  }
  tirarEfeitos() { return this.efeitos.splice(0); }
}

// ---------- Roblox ----------
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
// Respeita o limite do Roblox: se um endereço pede calma, ninguém insiste nele até passar o tempo.
const calma = new Map();
async function pedir(url, op = {}, tentativas = 3) {
  const lugar = new URL(url).host;
  for (let i = 0; ; i++) {
    let espera = 700 * (i + 1);
    try {
      const falta = (calma.get(lugar) || 0) - Date.now();
      if (falta > 6000) throw Object.assign(new Error(`${lugar} pediu calma por ${Math.ceil(falta / 1000)} s`), { fatal: true });
      if (falta > 0) await esperar(falta);
      const r = await fetch(url, { ...op, signal: AbortSignal.timeout(9000), headers: { accept: 'application/json', ...(op.body ? { 'content-type': 'application/json' } : {}), ...op.headers } });
      if (r.status === 429) { espera = Math.min(30, Number(r.headers.get('retry-after')) || 3 * (i + 1)) * 1000; calma.set(lugar, Date.now() + espera); }
      if (r.ok || (op.cru && r.status !== 429)) return op.cru ? r : await r.json();
      throw Object.assign(new Error(`${lugar} ${r.status}`), { fatal: r.status !== 429 && r.status < 500 });
    } catch (e) { if (e.fatal || i + 1 >= tentativas) throw e.message.includes(lugar) ? e : new Error(`${lugar} ${e.name}`); await esperar(Math.min(espera, 5000)); }
  }
}
// Roupas e acessórios têm preço próprio. Corpo, cabeça e animações são vendidos em pacotes (veja buscarPacotes).
const ROUPAS = new Set([2, 8, 11, 12, 18, 19, 41, 42, 43, 44, 45, 46, 47, 64, 65, 66, 67, 68, 69, 70, 71, 72, 76, 77, 88, 89, 90]);
const precos = new Map(), skins = new Map();
let csrf = '';
const HORA = 3600e3;
const guardar = (mapa, k, v) => { if (mapa.size > 3000) mapa.delete(mapa.keys().next().value); mapa.set(k, v); };

function lerPreco(d) {
  const limitado = (d.itemRestrictions || []).some((x) => /limited|collectible/i.test(x));
  const revenda = Number(d.lowestResalePrice) || 0;
  let preco = 0, situacao = 'FORA DE VENDA';
  if (d.priceStatus === 'Free' && !d.isOffSale) situacao = 'GRÁTIS';
  else if ((d.isOffSale || (limitado && !d.unitsAvailableForConsumption)) && revenda > 0) { preco = revenda; situacao = 'VENDA'; }
  else if (d.isOffSale || /off ?sale|no resellers/i.test(d.priceStatus || '')) situacao = limitado ? 'LIMITADO' : 'FORA DE VENDA';
  else if (Number(d.price) > 0) { preco = Number(d.price); situacao = 'VENDA'; }
  else if (d.price === 0) situacao = 'GRÁTIS';
  return { nome: d.name, preco, situacao, ate: Date.now() + HORA };
}
async function buscarPrecos(ids) {
  let faltam = ids.filter((id) => !(precos.get(id)?.ate > Date.now()));
  if (faltam.length) try {
    const corpo = JSON.stringify({ items: faltam.map((id) => ({ itemType: 'Asset', id })) });
    for (let i = 0; i < 2; i++) {
      const r = await pedir('https://catalog.roblox.com/v1/catalog/items/details', { method: 'POST', body: corpo, cru: true, headers: { 'x-csrf-token': csrf } }, 1);
      if (r.ok) { for (const d of (await r.json()).data || []) guardar(precos, d.id, lerPreco(d)); break; }
      const novo = r.headers.get('x-csrf-token');
      if (r.status !== 403 || !novo) break;
      csrf = novo;
    }
  } catch {}
  faltam = ids.filter((id) => !(precos.get(id)?.ate > Date.now()));
  const um = async () => { for (let id; (id = faltam.shift());) try {
    guardar(precos, id, lerPreco(await pedir(`https://catalog.roblox.com/v1/catalog/items/${id}/details?itemType=Asset`, {}, 2)));
  } catch {} };
  await Promise.all([um(), um(), um(), um()]);
}
// ---------- pacotes: corpo, cabeça e animações ----------
const MEMBROS = new Set([27, 28, 29, 30, 31]), CABECA = new Set([17, 79]), ANIMACOES = new Set([48, 49, 50, 51, 52, 53, 54, 55, 56]);
const pacotesDe = new Map();
async function pacotesDoItem(id) {
  const g = pacotesDe.get(id);
  if (g?.ate > Date.now()) return g.lista;
  const lista = (await pedir(`https://catalog.roblox.com/v1/assets/${id}/bundles?limit=10`, {}, 2)).data || [];
  guardar(pacotesDe, id, { lista, ate: Date.now() + HORA });
  return lista;
}
function precoPacote(b) {
  const c = b.collectibleItemDetail || {}, p = b.product || {};
  const venda = c.saleStatus ? c.saleStatus === 'OnSale' : !!p.isForSale;
  const preco = Number(c.price ?? p.priceInRobux) || 0, revenda = Number(c.lowestResalePrice) || 0;
  if (venda) return { preco, situacao: preco ? 'VENDA' : 'GRÁTIS' };
  return revenda ? { preco: revenda, situacao: 'VENDA' } : { preco: 0, situacao: 'FORA DE VENDA' };
}
async function buscarPacotes(assets) {
  const tipo = (a) => Number(a.assetType?.id), usados = new Set(assets.map((a) => a.id)), cobertos = new Set(), achados = [];
  const grupo = async (tipos, aceita) => {
    for (const a of assets) {
      if (!tipos.has(tipo(a)) || cobertos.has(a.id)) continue;
      let lista = [];
      try { lista = (await pacotesDoItem(a.id)).filter((b) => aceita.test(b.bundleType)); } catch {}
      // Fica com o pacote que mais combina com o que a pessoa está usando.
      const nota = (b) => b.items.filter((i) => i.type === 'Asset' && usados.has(i.id)).length;
      const melhor = lista.sort((x, y) => nota(y) - nota(x) || precoPacote(x).preco - precoPacote(y).preco)[0];
      if (!melhor) continue;
      for (const i of melhor.items) if (i.type === 'Asset') cobertos.add(i.id);
      achados.push(melhor);
    }
  };
  await grupo(MEMBROS, /body/i);
  await grupo(CABECA, /head/i);
  await grupo(CABECA, /body/i);
  await grupo(ANIMACOES, /anim/i);
  return { achados, cobertos };
}

// ---------- modelo 3D oficial (só com a chave grátis ROBLOX_API_KEY, permissão thumbnails: read) ----------
const CHAVE3D = (process.env.ROBLOX_API_KEY || '').trim(), modelos = new Map();
async function cdn(h) {
  let i = 31; for (const c of h.slice(0, 38)) i ^= c.charCodeAt(0);
  const ordem = [...new Set([`t${i % 8}`, 'tr', ...Array.from({ length: 8 }, (_, n) => `t${n}`)])];
  for (const s of ordem) { const x = await fetch(`https://${s}.rbxcdn.com/${h}`, { signal: AbortSignal.timeout(9000) }).catch(() => null); if (x?.ok) return x; }
  throw new Error('arquivo 3D');
}
async function pedir3d(id) {
  const motivos = [];
  for (const base of ['https://thumbnails.roblox.com', 'https://apis.roblox.com/legacy-thumbnails']) {
    const x = await fetch(`${base}/v1/users/avatar-3d?userId=${id}`, { headers: { 'x-api-key': CHAVE3D, accept: 'application/json' }, signal: AbortSignal.timeout(9000) }).catch((e) => ({ status: 0, text: async () => e.name }));
    const t = (await x.text()).split(CHAVE3D).join('***');
    let d; try { d = JSON.parse(t); } catch {}
    if (x.ok && d?.state) return d;
    motivos.push(`${new URL(base).host} ${x.status} ${d?.errors?.[0]?.message || d?.message || t.slice(0, 80)}`);
  }
  throw new Error(motivos.join(' | '));
}
async function buscarModelo(id) {
  for (let i = 0; i < 8; i++) {
    const d = await pedir3d(id);
    if (d.state === 'Completed') {
      let m; try { m = await pedir(d.imageUrl); } catch (e) { throw new Error('lista de arquivos: ' + e.message); }
      const [obj, mtl] = await Promise.all([m.obj, m.mtl].map(async (h) => (await cdn(h)).text()));
      return { obj, mtl, camera: m.camera, aabb: m.aabb };
    }
    if (d.state !== 'Pending') throw new Error('estado ' + d.state);
    await esperar(900);
  }
  throw new Error('demorou');
}

async function foto(url) {
  for (let i = 0; i < 6; i++) {
    const d = (await pedir(url)).data?.[0];
    if (d?.state === 'Completed') return d.imageUrl;
    if (d?.state !== 'Pending') return '';
    await esperar(900);
  }
  return '';
}
const nicks = new Map(), ultimas = new Map();
async function buscarSkin(nick) {
  const k = nick.toLowerCase(), g = skins.get(k);
  if (g && g.ate > Date.now()) return g.dados;
  const dados = montarSkin(nick).then((d) => { 
    if (d.semPreco) { skins.delete(k); return ultimas.get(k) || d; }
    if (!d.erro) guardar(ultimas, k, d);
    return d;
  }, (e) => {
    skins.delete(k); console.log('Roblox falhou:', nick, e.message);
    // Melhor mostrar a última versão conhecida do que nada.
    if (ultimas.has(k)) return ultimas.get(k);
    throw e;
  });
  guardar(skins, k, { ate: Date.now() + 5 * 60e3, dados });
  return dados;
}
async function acharNick(nick) {
  const k = nick.toLowerCase();
  if (nicks.has(k)) return nicks.get(k);
  const u = (await pedir('https://users.roblox.com/v1/usernames/users', { method: 'POST', body: JSON.stringify({ usernames: [nick], excludeBannedUsers: true }) })).data?.[0];
  if (u) guardar(nicks, k, { id: u.id, name: u.name });
  return u;
}
// Com a chave do Roblox a consulta sai em nome do dono; se ela for recusada, usa a consulta pública.
let chaveRuimAte = 0;
async function verAvatar(id) {
  const url = `https://avatar.roblox.com/v1/users/${id}/avatar`;
  if (CHAVE3D && Date.now() > chaveRuimAte) try { return await pedir(url, { headers: { 'x-api-key': CHAVE3D } }, 1); }
  catch (e) { if (/ 40[13]$/.test(e.message)) chaveRuimAte = Date.now() + 6e5; else throw e; }
  return pedir(url);
}
async function montarSkin(nick) {
  const u = await acharNick(nick);
  if (!u) return { erro: 'nick' };
  const T = 'https://thumbnails.roblox.com/v1/';
  const [av, corpo, rosto] = await Promise.all([
    verAvatar(u.id).catch((e) => { console.log('Sem preços:', e.message); return null; }),
    foto(`${T}users/avatar?userIds=${u.id}&size=720x720&format=Png&isCircular=false`),
    foto(`${T}users/avatar-headshot?userIds=${u.id}&size=150x150&format=Png&isCircular=false`).catch(() => ''),
  ]);
  if (!corpo) throw new Error('sem imagem');
  if (!av) return { id: u.id, nick: u.name, corpo, rosto, itens: [], tem3d: !!CHAVE3D, total: 0, semPreco: true };
  const roupas = (av.assets || []).filter((a) => ROUPAS.has(Number(a.assetType?.id)));
  let ids = [...new Set(roupas.map((a) => a.id))];
  const fotos = new Map();
  const [{ achados, cobertos }] = await Promise.all([buscarPacotes(av.assets || []), buscarPrecos(ids), ids.length ? pedir(`${T}assets?assetIds=${ids.join(',')}&size=150x150&format=Png`)
    .then((r) => { for (const d of r.data || []) if (d.imageUrl) fotos.set(d.targetId, d.imageUrl); }).catch(() => {}) : 0]);
  // Peça que só existe dentro do pacote já está contada no preço dele.
  ids = ids.filter((id) => !(cobertos.has(id) && precos.get(id)?.situacao !== 'VENDA'));
  const fp = new Map(achados.length ? await pedir(`${T}bundles/thumbnails?bundleIds=${achados.map((b) => b.id).join(',')}&size=150x150&format=Png&isCircular=false`)
    .then((r) => (r.data || []).map((d) => [d.targetId, d.imageUrl]), () => []) : []);
  const pacotes = achados.map((b) => ({ id: b.id, nome: b.name, ...precoPacote(b), img: fp.get(b.id) || '' }));
  const itens = ids.map((id) => {
    const p = precos.get(id) || { preco: 0, situacao: '?' };
    return { id, nome: p.nome || roupas.find((a) => a.id === id).name, preco: p.preco, situacao: p.situacao, img: fotos.get(id) || '' };
  });
  itens.unshift(...pacotes);
  return { id: u.id, nick: u.name, corpo, rosto, itens, tem3d: !!CHAVE3D, total: itens.reduce((s, i) => s + i.preco, 0) };
}

// ---------- TikTok ----------
const MAX_SALAS = 5, salas = new Map();

const CHAVE = (process.env.EULER_API_KEY || '').trim();
// Junta o motivo verdadeiro, que às vezes vem escondido dentro do erro. Nunca mostra a chave.
function motivo(e) {
  const partes = [], visto = new Set();
  (function ver(x, n) {
    if (!x || n > 4 || visto.has(x)) return;
    if (typeof x === 'object') visto.add(x);
    if (x.name || x.message) partes.push(`${x.name || ''} ${x.message || ''}`.trim());
    for (const f of [x.cause, x.exception, ...(x.errors || []), ...(x.config?.requestErrs || []), ...(x.requestErrs || [])]) ver(f, n + 1);
  })(e, 0);
  const t = [...new Set(partes)].join(' | ') || String(e);
  return (CHAVE ? t.split(CHAVE).join('***') : t).slice(0, 600);
}

class Sala {
  constructor(tiktok) { this.tiktok = tiktok; this.fila = new Fila(CONFIG); this.visto = Date.now(); this.ok = false; this.msg = 'Conectando na live...'; this.vez = 0; this.conectar(); }
  chat(d) { this.fila.comentario(d?.user?.uniqueId || d?.user?.displayId, d?.user?.nickname, d?.comment ?? d?.content); }
  gift(d) {
    const g = d?.giftDetails || d?.gift || {};
    const p = { usuario: d?.user?.uniqueId || d?.user?.displayId || 'anonimo', nome: d?.user?.nickname, id: d?.giftId ?? g.id, presente: g.giftName ?? g.name,
      tipoPresente: g.giftType ?? g.type ?? 1, fim: !!d?.repeatEnd, quantidade: d?.repeatCount };
    this.fila.presente(p);
    if (!this.fila.acharPresente(p.id, p.presente)) console.log('Presente sem ação:', p.id, p.presente);
  }
  denovo(m, seg = 30) { if (this.fechada || this.timer) return; this.ok = false; this.msg = m; this.timer = setTimeout(() => { this.timer = null; this.conectar(); }, seg * 1000); }
  entrou(como) { if (!this.ok) console.log(`Conectado em @${this.tiktok} (${como})`); this.ok = true; this.msg = 'Conectado'; }
  conectar() {
    if (this.fechada) return;
    this.parar(); this.vez++;
    // Com chave, usa a ponte da Euler Stream; de vez em quando tenta também o caminho direto.
    return CHAVE && this.vez % 3 ? this.ponte() : this.direto();
  }
  async ponte() {
    try {
      const WS = globalThis.WebSocket || (await import('ws')).default;
      const ws = new WS(`wss://ws.eulerstream.com?uniqueId=${encodeURIComponent(this.tiktok)}&apiKey=${encodeURIComponent(CHAVE)}`);
      const atual = () => this.ws === ws && !this.fechada;
      this.ws = ws; ws.binaryType = 'arraybuffer';
      ws.addEventListener('error', () => {});
      ws.addEventListener('message', (ev) => {
        if (!atual()) return;
        let d; try { d = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString()); } catch { return; }
        for (const m of d.messages || [d]) {
          if (!m?.type) continue;
          this.entrou('ponte');
          if (m.type === 'WebcastChatMessage') this.chat(m.data); else if (m.type === 'WebcastGiftMessage') this.gift(m.data);
        }
      });
      ws.addEventListener('close', (ev) => {
        if (!atual()) return;
        console.log('Ponte fechou:', ev.code, String(ev.reason || '').split(CHAVE).join('***'));
        this.ws = null;
        if (ev.code === 4404 || ev.code === 4005) this.denovo('Esperando sua live começar...');
        else if (ev.code === 4401) this.denovo('Confira o @ e a chave EULER_API_KEY no Render.', 60);
        else if (ev.code === 4429) this.denovo('Muitas conexões. Tentando de novo em 1 minuto...', 60);
        else this.denovo('A conexão caiu. Tentando de novo...', 10);
      });
    } catch (e) { console.log('Falha na ponte:', motivo(e)); this.denovo('A conexão falhou. Tentando de novo...'); }
  }
  async direto() {
    try {
      const { TikTokLiveConnection, WebcastEvent, ControlEvent } = await import('tiktok-live-connector');
      const c = this.c = new TikTokLiveConnection(this.tiktok, { processInitialData: false, ...(CHAVE ? { signApiKey: CHAVE, apiKey: CHAVE } : {}) });
      const atual = () => this.c === c && !this.fechada;
      c.on(WebcastEvent.CHAT, (d) => atual() && this.chat(d));
      c.on(WebcastEvent.GIFT, (d) => atual() && this.gift(d));
      c.on(ControlEvent.DISCONNECTED, () => atual() && this.denovo('A live caiu. Reconectando...'));
      c.on('error', () => {});
      await c.connect();
      if (!atual()) return c.disconnect();
      this.entrou('direto');
    } catch (e) {
      const m = motivo(e); console.log('Falha em @' + this.tiktok + ':', m);
      if (/UserOffline|isn.?t online|not (currently )?live/i.test(m)) this.denovo('Esperando sua live começar...');
      else this.denovo(CHAVE ? 'O TikTok não respondeu. Tentando de novo...' : 'O TikTok bloqueou o servidor. Falta a chave EULER_API_KEY no Render.');
    }
  }
  parar() { const { ws, c } = this; this.ws = this.c = null; try { ws?.close(); } catch {} Promise.resolve().then(() => c?.disconnect?.()).catch(() => {}); }
  fechar() { this.fechada = true; clearTimeout(this.timer); this.parar(); }
}
setInterval(() => { for (const [k, s] of salas) if (Date.now() - s.visto > 600000) { s.fechar(); salas.delete(k); } }, 30000).unref();

// ---------- página e pedidos ----------
let usos = 0; setInterval(() => { usos = 0; }, 60000).unref();
http.createServer(async (req, res) => {
  const json = (o, c = 200) => { res.writeHead(c, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  const url = new URL(req.url, 'http://x'), q = (n) => url.searchParams.get(n) || '';
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(pagina); }
  if (url.pathname === '/api/skin') {
    if (!/^\w{3,20}$/.test(q('nick'))) return json({ erro: 'nick' });
    if (++usos > 90) return json({ erro: 'cheio' }, 429);
    try { return json(await buscarSkin(q('nick'))); } catch (e) { return json({ erro: 'roblox', motivo: String(e.message).slice(0, 200) }); }
  }
  // Repassa imagens do Roblox para o desenho 3D poder ler os pixels.
  if (url.pathname === '/api/img') {
    try {
      const h = q('h'); let x;
      if (/^[\w-]{20,200}$/.test(h)) x = await cdn(h);
      else {
        const u = new URL(q('u'));
        if (u.protocol !== 'https:' || u.port || !u.hostname.endsWith('.rbxcdn.com')) return json({ erro: 'dados' }, 400);
        x = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(9000) });
      }
      const t = x.headers.get('content-type') || '', b = Buffer.from(await x.arrayBuffer());
      if (!x.ok || b.length > 8e6 || /html|svg|script/i.test(t)) return json({ erro: 'imagem' }, 502);
      res.writeHead(200, { 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=3600' }); return res.end(b);
    } catch { return json({ erro: 'imagem' }, 502); }
  }
  if (url.pathname === '/api/modelo') {
    const id = q('id'); if (!CHAVE3D || !/^\d{1,15}$/.test(id)) return json({ erro: 'dados' }, 400);
    if (++usos > 90) return json({ erro: 'cheio' }, 429);
    let g = modelos.get(id);
    if (!(g?.ate > Date.now())) { if (modelos.size > 30) modelos.clear(); g = { ate: Date.now() + 3e5, p: buscarModelo(id) }; modelos.set(id, g); g.p.catch(() => modelos.delete(id)); }
    try { return json(await g.p); } catch (e) { const motivo3d = String(e.message).split(CHAVE3D).join('***').slice(0, 400); console.log('3D falhou:', motivo3d); return json({ erro: '3d', motivo: motivo3d }, 502); }
  }
  if (url.pathname !== '/api/jogo') return json({ erro: 'nao encontrado' }, 404);
  const tiktok = q('tiktok').toLowerCase(), sala = q('sala');
  if (!/^[a-z0-9._]{2,30}$/.test(tiktok) || !/^[\w-]{1,60}$/.test(sala)) return json({ erro: 'dados' }, 400);
  const k = sala + '|' + tiktok;
  let s = salas.get(k);
  if (!s) {
    for (const [v, o] of salas) if (v.startsWith(sala + '|')) { o.fechar(); salas.delete(v); }
    if (salas.size >= MAX_SALAS) return json({ erro: 'cheio' }, 503);
    salas.set(k, s = new Sala(tiktok));
  }
  s.visto = Date.now();
  const efeitos = s.fila.tirarEfeitos();
  json({ efeitos, proximo: q('livre') === '1' && !efeitos.length ? s.fila.proximo() : null, fila: s.fila.itens.length, conectado: s.ok, mensagem: s.msg });
}).listen(porta, () => console.log('No ar na porta ' + porta));
