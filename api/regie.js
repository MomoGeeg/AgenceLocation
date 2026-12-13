'use strict';

const {createHash, randomBytes, scrypt, timingSafeEqual} = require('node:crypto');
const {promisify} = require('node:util');
const {createClient} = require('@redis/client');
const validateState = require('../public/validation.js');
const {validateContractUpload} = validateState;

const derive = promisify(scrypt);
const maxStateBytes = 3 * 1024 * 1024;
const maxBody = 4 * 1024 * 1024;
const duration = 12 * 60 * 60;
const restUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const restToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const hasRest = Boolean(restUrl?.startsWith('https://') && restToken);
const redisUrl = process.env.REDIS_URL;
const hasRedisUrl = /^rediss?:\/\//.test(redisUrl || '');
const setupKey = process.env.REGIE_SETUP_KEY;
const prefix = 'regie:v1:';
const accountKey = prefix + 'account';
const stateKey = prefix + 'state';
const digest = value => createHash('sha256').update(value).digest('hex');
const sessionKey = token => prefix + 'session:' + digest(token);
let redisClient;
let connecting;
const initial = () => ({
  settings:{agency:'Holding Group',contact:'',address:'',currency:'XOF',demo:false},
  owners:[],properties:[],tenants:[],leases:[],payments:[],adjustments:[],receipts:[]
});

const updateState = [
  "local current = redis.call('HGET', KEYS[1], 'revision') or '0'",
  'if current ~= ARGV[1] then return 0 end',
  "local uploaded = ARGV[4]",
  "for i = 6, #ARGV do",
  "  if ARGV[i] ~= uploaded and redis.call('HEXISTS', KEYS[1], 'document:' .. ARGV[i]) == 0 then return -1 end",
  "end",
  "if uploaded ~= '' then",
  "  local field = 'document:' .. uploaded",
  "  if redis.call('HEXISTS', KEYS[1], field) == 1 then return 0 end",
  "  redis.call('HSET', KEYS[1], 'revision', ARGV[2], 'data', ARGV[3], field, ARGV[5])",
  "else",
  "  redis.call('HSET', KEYS[1], 'revision', ARGV[2], 'data', ARGV[3])",
  "end",
  'return 1'
].join('\n');

const registerAttempt = [
  "local count = redis.call('INCR', KEYS[1])",
  "if count == 1 then redis.call('EXPIRE', KEYS[1], 300) end",
  'return count'
].join('\n');

async function redis(...command) {
  if (!hasRest) {
    if (!redisClient) {
      redisClient = createClient({
        url:redisUrl,
        socket:{connectTimeout:5000,reconnectStrategy:false},
        disableOfflineQueue:true
      });
      redisClient.on('error', error => console.error('Régie Redis', error.name, error.code || ''));
    }
    if (connecting) await connecting;
    else if (!redisClient.isReady) {
      connecting = redisClient.connect().finally(() => { connecting = undefined; });
      await connecting;
    }
    return redisClient.withCommandOptions({abortSignal:AbortSignal.timeout(7000)}).sendCommand(command.map(String));
  }
  const response = await fetch(restUrl,{
    method:'POST',
    headers:{Authorization:'Bearer ' + restToken,'Content-Type':'application/json'},
    body:JSON.stringify(command),
    signal:AbortSignal.timeout(7000)
  });
  if (!response.ok) throw new Error('Redis HTTP ' + response.status);
  const reply = await response.json();
  if (reply.error) throw new Error('Redis command failed');
  return reply.result;
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  const text = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
  if (Buffer.byteLength(text) > maxBody) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function tokens(req) {
  return /(?:^|;\s*)__Host-regie=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}

function cookie(res,value,age) {
  res.setHeader('Set-Cookie','__Host-regie=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + age);
}

async function createSession(req,res) {
  const previous = tokens(req);
  if (previous) await redis('DEL',sessionKey(previous));
  const token = randomBytes(32).toString('hex');
  await redis('SET',sessionKey(token),'1','EX',duration);
  cookie(res,token,duration);
  return send(res,200,{ok:true});
}

async function authenticate(req,res,action) {
  const body = parseBody(req);
  if (!body) return send(res,400,{error:'Requête invalide.'});
  const {username,password,setupKey:providedKey} = body;
  if (typeof username !== 'string' || !username.trim() || username.length > 60 ||
      typeof password !== 'string' || password.length > 128 || password.length < 12) {
    return send(res,400,{error:'Vérifiez l’identifiant et le mot de passe.'});
  }
  const address = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown');
  const attemptKey = prefix + action + ':' + digest(address);
  if (await redis('EVAL',registerAttempt,1,attemptKey) > 10) {
    return send(res,429,{error:'Trop de tentatives. Réessayez dans quelques minutes.'});
  }
  if (action === 'setup') {
    if (typeof providedKey !== 'string' || !timingSafeEqual(Buffer.from(digest(providedKey)),Buffer.from(digest(setupKey)))) {
      return send(res,403,{error:'Code d’activation incorrect.'});
    }
    const salt = randomBytes(16).toString('hex');
    const account = {username:username.trim(),salt,hash:(await derive(password,salt,64)).toString('hex')};
    if (await redis('SET',accountKey,JSON.stringify(account),'NX') !== 'OK') {
      return send(res,409,{error:'Le compte existe déjà. Actualisez la page.'});
    }
  } else {
    const stored = await redis('GET',accountKey);
    if (!stored) return send(res,400,{error:'Le compte doit d’abord être créé.'});
    const account = JSON.parse(stored);
    const valid = timingSafeEqual(await derive(password,account.salt,64),Buffer.from(account.hash,'hex'));
    if (!valid || username !== account.username) {
      return send(res,401,{error:'Identifiant ou mot de passe incorrect.'});
    }
  }
  await redis('DEL',attemptKey);
  return createSession(req,res);
}

module.exports = async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.headers['x-regie'] !== 'client' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    return send(res,403,{error:'Requête refusée.'});
  }
  if (!hasRest && !hasRedisUrl) {
    return send(res,503,{error:'Connectez une base Redis au projet Vercel.'});
  }
  const method = req.method;
  const action = req.query?.action;
  try {
    if (method === 'POST' && action === 'setup') {
      if (!setupKey || setupKey.length < 24) return send(res,503,{error:'Configurez un code d’activation pour ce déploiement.'});
      return await authenticate(req,res,action);
    }
    if (method === 'POST' && action === 'login') return await authenticate(req,res,action);

    const token = tokens(req);
    if (!token || !await redis('GET',sessionKey(token))) {
      const setup = !await redis('EXISTS',accountKey);
      return send(res,401,{error:'Connexion requise.',setup,setupKeyRequired:setup,setupAllowed:!setup || Boolean(setupKey?.length >= 24)});
    }
    if (method === 'POST' && action === 'logout') {
      await redis('DEL',sessionKey(token));
      cookie(res,'',0);
      return send(res,200,{ok:true});
    }
    if (method === 'GET' && action === 'state') {
      const [data,revision] = await redis('HMGET',stateKey,'data','revision');
      const state = data ? JSON.parse(data) : initial();
      const leaseId = req.query?.document;
      if (leaseId !== undefined) {
        const document = state.leases.find(lease => lease.id === leaseId)?.document;
        const content = document && await redis('HGET',stateKey,'document:' + document.id);
        return content ? send(res,200,{document,content}) : send(res,404,{error:'Contrat introuvable.'});
      }
      return send(res,200,{state,revision:Number(revision ?? 0)});
    }
    if (method === 'PUT' && action === 'state') {
      const body = parseBody(req);
      if (!body || !Number.isSafeInteger(body.revision) || body.revision < 0) {
        return send(res,400,{error:'Données trop volumineuses ou révision invalide.'});
      }
      try {
        validateState(body.state);
        if (body.upload) validateContractUpload(body.state,body.upload);
      } catch (error) { return send(res,400,{error:error.message}); }
      const serialized = JSON.stringify(body.state);
      if (Buffer.byteLength(serialized) > maxStateBytes) return send(res,413,{error:'Les données dépassent la taille autorisée.'});
      const revision = body.revision + 1;
      const documents = body.state.leases.flatMap(lease => lease.document ? [lease.document.id] : []);
      const saved = await redis('EVAL',updateState,1,stateKey,String(body.revision),String(revision),serialized,
        body.upload?.id || '',body.upload?.content || '',...documents);
      if (saved === -1) return send(res,400,{error:'Un contrat de cette sauvegarde est absent de cet espace.'});
      if (saved !== 1) {
        return send(res,409,{error:'Les données ont changé sur un autre appareil. Rouvrez le formulaire.'});
      }
      return send(res,200,{state:body.state,revision});
    }
    return send(res,404,{error:'Page introuvable.'});
  } catch (error) {
    console.error('Régie API',action,error.name);
    return send(res,500,{error:'Le serveur n’a pas pu terminer cette opération.'});
  }
};
