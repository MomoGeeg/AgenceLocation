'use strict';

const maxContractBytes = 2 * 1024 * 1024;
const contractSignatures = {
  'application/pdf':'%PDF-',
  'image/jpeg':'\xff\xd8\xff',
  'image/png':'\x89PNG\r\n\x1a\n'
};

function validContract(document) {
  return document && typeof document.id === 'string' && /^[a-f0-9]{24}$/.test(document.id) &&
    typeof document.name === 'string' && document.name.trim() && document.name.length <= 120 &&
    !/[\u0000-\u001f\u007f/\\]/.test(document.name) && Object.hasOwn(contractSignatures,document.type) &&
    Number.isInteger(document.size) && document.size > 0 && document.size <= maxContractBytes;
}

function validateContractUpload(state, upload) {
  if (!upload) return;
  const contract = state.leases.find(lease => lease.document?.id === upload.id)?.document;
  const length = contract ? 4 * Math.ceil(contract.size / 3) : 0;
  if (!contract || typeof upload.content !== 'string' || upload.content.length !== length) {
    throw new Error('Le contrat joint est incomplet.');
  }
  let binary;
  try { binary = atob(upload.content); } catch { binary = ''; }
  if (binary.length !== contract.size || !binary.startsWith(contractSignatures[contract.type])) {
    throw new Error('Le contrat doit être un fichier PDF, JPEG ou PNG valide.');
  }
}

function documentsForState(state, previous, upload) {
  validateContractUpload(state,upload);
  const documents = {...previous};
  if (upload) {
    if (Object.hasOwn(documents,upload.id)) throw new Error('Un contrat utilise déjà cette référence.');
    documents[upload.id] = upload.content;
  }
  if (state.leases.some(lease => lease.document && !Object.hasOwn(documents,lease.document.id))) {
    throw new Error('Un contrat de cette sauvegarde est absent de cet espace.');
  }
  return documents;
}

function validateState(state) {
  const fail = message => { throw new Error('Données invalides. ' + message); };
  const object = v => v && typeof v === 'object' && !Array.isArray(v);
  const str = (v, max, min = 0) => typeof v === 'string' && v.length <= max && v.trim().length >= min;
  const id = v => typeof v === 'string' && /^[a-z0-9]{1,60}$/i.test(v);
  const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
  const amount = v => integer(v,0,99999999900);
  const month = v => typeof v === 'string' && /^(19\d\d|[2-9]\d{3})-(0[1-9]|1[0-2])$/.test(v);
  const date = v => {
    if (typeof v !== 'string' || v.length !== 10 || !month(v.slice(0,7)) || !/^-\d{2}$/.test(v.slice(7))) return false;
    const parsed = new Date(v + 'T00:00:00Z');
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0,10) === v;
  };
  const currency = v => ['EUR','XOF','XAF','MAD','DZD','CHF','CAD','USD','GBP'].includes(v);
  const covered = (l,m) => l.start.slice(0,7) <= m && (!l.end || l.end.slice(0,7) >= m);
  const map = (name, condition) => {
    const items = state[name];
    if (!Array.isArray(items)) fail('Collection manquante.');
    const indexed = new Map();
    for (const item of items) {
      if (!object(item) || !id(item.id) || indexed.has(item.id) || !condition(item)) fail(name + ' contient une fiche incohérente.');
      indexed.set(item.id,item);
    }
    return indexed;
  };

  if (!object(state) || !object(state.settings)) fail('Paramètres manquants.');
  const s = state.settings;
  if (!str(s.agency,100,1) || !str(s.address,200) || !str(s.contact,120) || !currency(s.currency) || typeof s.demo !== 'boolean') {
    fail('Vérifiez les paramètres de l’agence.');
  }
  const contact = o => str(o.name,100,1) && str(o.email,120) && str(o.phone,50);
  const owners = map('owners',contact);
  const tenants = map('tenants',contact);
  const properties = map('properties',p => str(p.name,100,1) && str(p.address,200,1) && owners.has(p.owner));
  const leases = map('leases',l => properties.has(l.property) && tenants.has(l.tenant) && date(l.start) &&
    (l.end === '' || (date(l.end) && l.end >= l.start)) && amount(l.rent) && amount(l.charges) &&
    (l.chargeType === undefined || str(l.chargeType,80)) && (l.document === undefined || validContract(l.document)) &&
    integer(l.dueDay,1,31));
  const previous = new Map();
  const sorted = [...leases.values()].sort((a,b) => a.start.localeCompare(b.start));
  for (const l of sorted) {
    if (previous.has(l.property) && l.start <= previous.get(l.property)) fail('Un bien ne peut avoir qu’un bail à la fois.');
    previous.set(l.property,l.end || '9999-12-31');
  }
  const period = item => leases.has(item.lease) && month(item.month) && covered(leases.get(item.lease),item.month);
  const periodKey = item => item.lease + '/' + item.month;
  const adjustments = new Map();
  for (const a of map('adjustments',a => period(a) && amount(a.rent) && amount(a.charges)).values()) {
    if (adjustments.has(periodKey(a))) fail('Deux ajustements concernent le même mois.');
    adjustments.set(periodKey(a),a);
  }
  const expected = item => adjustments.get(periodKey(item)) || leases.get(item.lease);
  const paid = new Map();
  for (const p of map('payments',p => period(p) && date(p.date) && amount(p.amount) && p.amount > 0 &&
    ['Virement','Espèces','Chèque','Carte','Autre'].includes(p.method) && str(p.note,130)).values()) {
    const key = periodKey(p);
    const sum = (paid.get(key) || 0) + p.amount;
    const due = expected(p);
    if (sum > due.rent + due.charges) fail('Les paiements dépassent le montant de l’échéance.');
    paid.set(key,sum);
  }
  const receiptPeriods = new Set();
  const references = new Set();
  for (const r of map('receipts',r => period(r) && date(r.issued) && (r.paidOn === undefined || date(r.paidOn)) && date(r.from) && date(r.to) && r.from <= r.to &&
    r.from.slice(0,7) === r.month && r.to.slice(0,7) === r.month && currency(r.currency) &&
    amount(r.rent) && amount(r.charges) && str(r.reference,60,1) && str(r.agency,100,1) &&
    str(r.agencyAddress,200) && str(r.contact,120) && str(r.propertyName,100,1) &&
    str(r.propertyAddress,200,1) && str(r.ownerName,100,1) && str(r.tenantName,100,1)).values()) {
    const key = periodKey(r);
    const due = expected(r);
    if (r.rent !== due.rent || r.charges !== due.charges || paid.get(key) !== r.rent + r.charges ||
        r.currency !== s.currency || receiptPeriods.has(key) || references.has(r.reference)) fail('Une quittance est incompatible avec son échéance.');
    receiptPeriods.add(key);
    references.add(r.reference);
  }
  if (['XOF','XAF'].includes(s.currency) && [...state.leases,...state.payments,...state.adjustments].some(item => [item.rent,item.charges,item.amount].some(v => v % 100))) {
    fail('Cette devise utilise des montants entiers.');
  }
}

if (typeof module !== 'undefined') {
  module.exports = validateState;
  module.exports.validateContractUpload = validateContractUpload;
  module.exports.documentsForState = documentsForState;
}
