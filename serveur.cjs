'use strict';

const {createServer} = require('node:http');
const {scryptSync, randomBytes, timingSafeEqual} = require('node:crypto');
const {readFileSync, mkdirSync, writeFileSync, renameSync, existsSync} = require('node:fs');
const {join} = require('node:path');
const {networkInterfaces} = require('node:os');
const validateState = require('./public/validation.js');
const {documentsForState} = validateState;

const directory = process.env.REGIE_DATA_DIR || join(__dirname, 'donnees');
const dataPath = join(directory, 'agence.json');
const port = Number(process.env.REGIE_PORT || 8787);
const lan = process.argv.includes('--lan');
const maxBody = 8 * 1024 * 1024;
const sessionDuration = 12 * 60 * 60 * 1000;
const sessions = new Map();
const attempts = new Map();

function readData() {
  if (!existsSync(dataPath)) return {
    account:null, revision:0,
    state:{settings:{agency:'Holding Group',contact:'',address:'',currency:'XOF',demo:false},
      owners:[],properties:[],tenants:[],leases:[],payments:[],adjustments:[],receipts:[]}
  };
  const data = JSON.parse(readFileSync(dataPath, 'utf8'));
  validateState(data.state);
  return data;
}

function save(next) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  const tmp = dataPath + '.tmp';
  writeFileSync(tmp, JSON.stringify(next), {mode:0o600,flush:true});
  renameSync(tmp,dataPath);
  data = next;
}

let data = readData();
const assets = {
  '/': ['index.html','text/html; charset=utf-8'],
  '/styles.css': ['styles.css','text/css; charset=utf-8'],
  '/validation.js': ['validation.js','text/javascript; charset=utf-8'],
  '/app.js': ['app.js','text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest','application/manifest+json; charset=utf-8'],
  '/logo-holding-group.png': ['logo-holding-group.png','image/png'],
  '/icone-192.png': ['icone-192.png','image/png'],
  '/icone-512.png': ['icone-512.png','image/png']
};
for (const asset of Object.values(assets)) asset.push(readFileSync(join(__dirname,'public',asset[0])));

function send(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  const buffers = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBody) buffers.push(chunk);
  }
  if (size > maxBody) throw Object.assign(new Error('Cette requête dépasse la taille autorisée.'), {status:413});
  try {
    const value = JSON.parse(Buffer.concat(buffers).toString());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw Object.assign(new Error('Requête invalide.'), {status:400});
  }
}

function tokenOf(req) {
  return /(?:^|; )regie=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}

function createSession(req,res) {
  const now = Date.now();
  for (const [key, expiration] of sessions) if (expiration <= now) sessions.delete(key);
  const token = randomBytes(32).toString('hex');
  sessions.delete(tokenOf(req));
  sessions.set(token,now + sessionDuration);
  res.setHeader('Set-Cookie','regie=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + sessionDuration / 1000);
  send(res,200,{ok:true});
}

function loopback(req) {
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
}

const server = createServer({requestTimeout:30000, headersTimeout:10000}, async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  try {
    const requestUrl = new URL(req.url,'http://regie.local');
    const path = requestUrl.pathname;
    const asset = Object.hasOwn(assets,path) && assets[path];
    if (req.method === 'GET' && asset) {
      res.writeHead(200,{'Content-Type':asset[1]});
      return res.end(asset[2]);
    }
    if (!path.startsWith('/api/')) return send(res,404,{error:'Page introuvable.'});
    if (req.headers['x-regie'] !== 'client' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return send(res,403,{error:'Requête refusée.'});
    }
    if (req.method === 'POST' && path === '/api/setup') {
      if (!loopback(req)) return send(res,403,{error:'Créez le compte depuis l’ordinateur qui héberge Régie.'});
      const {username,password} = await readBody(req);
      if (data.account) return send(res,409,{error:'Le compte existe déjà. Actualisez la page.'});
      if (typeof username !== 'string' || !username.trim() || username.length > 60 ||
          typeof password !== 'string' || password.length < 12 || password.length > 128) {
        return send(res,400,{error:'Vérifiez l’identifiant et le mot de passe.'});
      }
      const salt = randomBytes(16).toString('hex');
      save({...data,account:{username:username.trim(),salt,hash:scryptSync(password,salt,64).toString('hex')}});
      return createSession(req,res);
    }
    if (req.method === 'POST' && path === '/api/login') {
      if (!data.account) return send(res,400,{error:'Le compte doit d’abord être créé.'});
      const {username,password} = await readBody(req);
      const address = req.socket.remoteAddress;
      const now = Date.now();
      for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
      const attempt = attempts.get(address) || {count:0,until:now + 5 * 60 * 1000};
      if (attempt.count >= 8) return send(res,429,{error:'Trop de tentatives. Réessayez dans quelques minutes.'});
      const account = data.account;
      const valid = typeof password === 'string' && password.length <= 128 &&
        timingSafeEqual(scryptSync(password,account.salt,64),Buffer.from(account.hash,'hex'));
      if (!valid || username !== account.username) {
        attempts.set(address,{...attempt,count:attempt.count + 1});
        return send(res,401,{error:'Identifiant ou mot de passe incorrect.'});
      }
      attempts.delete(address);
      return createSession(req,res);
    }
    const token = tokenOf(req);
    if (!((sessions.get(token) || 0) > Date.now())) return send(res,401,{
      error:'Connexion requise.',setup:!data.account,setupAllowed:loopback(req)
    });
    if (req.method === 'POST' && path === '/api/logout') {
      sessions.delete(token);
      res.setHeader('Set-Cookie','regie=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
      return send(res,200,{ok:true});
    }
    if (req.method === 'GET' && path === '/api/state') {
      const leaseId = requestUrl.searchParams.get('document');
      if (leaseId !== null) {
        const document = data.state.leases.find(lease => lease.id === leaseId)?.document;
        const content = document && data.documents?.[document.id];
        return content ? send(res,200,{document,content}) : send(res,404,{error:'Contrat introuvable.'});
      }
      return send(res,200,{state:data.state,revision:data.revision});
    }
    if (req.method === 'PUT' && path === '/api/state') {
      const next = await readBody(req);
      if (next.revision !== data.revision) return send(res,409,{error:'Les données ont changé sur un autre appareil. Rouvrez le formulaire.'});
      let documents;
      try {
        validateState(next.state);
        documents = documentsForState(next.state,data.documents,next.upload);
      } catch (error) { return send(res,400,{error:error.message}); }
      save({...data,state:next.state,documents,revision:data.revision + 1});
      return send(res,200,{state:data.state,revision:data.revision});
    }
    return send(res,404,{error:'Page introuvable.'});
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) send(res,error.status || 500,{error:error.status ? error.message : 'Le serveur n’a pas pu terminer cette opération.'});
  }
});

server.on('error',error => {
  console.error('Impossible de démarrer Régie. ' + error.message);
  process.exitCode = 1;
});

server.listen(port,lan ? '0.0.0.0' : '127.0.0.1',() => {
  console.log('Régie sur cet ordinateur : http://127.0.0.1:' + port);
  if (lan) {
    for (const entries of Object.values(networkInterfaces())) {
      for (const item of entries || []) if (item.family === 'IPv4' && !item.internal) {
        console.log('Régie depuis le téléphone : http://' + item.address + ':' + port);
      }
    }
  }
  console.log('Gardez cette fenêtre ouverte pendant l’utilisation.');
});
