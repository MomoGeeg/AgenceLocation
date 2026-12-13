'use strict';

const main = document.querySelector('#main');
const modal = document.querySelector('#modal');
const toast = document.querySelector('#toast');
const printArea = document.querySelector('#print-area');
const hostedDemo = location.protocol !== 'file:' && new URLSearchParams(location.search).get('demo') === '1';
const localMode = location.protocol === 'file:' || hostedDemo;
const localKey = hostedDemo ? 'regie-demo-vercel-v2' : 'regie-mvp-v1';
const pages = {
  accueil: ['Vue d’ensemble', '◫'], biens: ['Biens', '⌂'], bailleurs: ['Bailleurs', '♙'],
  locataires: ['Locataires', '♙'], baux: ['Baux', '▤'], loyers: ['Loyers', '◉'],
  quittances: ['Quittances', '▧'], reglages: ['Réglages', '⚙']
};
const currencies = ['EUR', 'XOF', 'XAF', 'MAD', 'DZD', 'CHF', 'CAD', 'USD', 'GBP'];
const collections = ['owners', 'properties', 'tenants', 'leases', 'payments', 'adjustments', 'receipts'];
const byId = (list, id) => state[list].find(item => item.id === id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('');
const clone = value => JSON.parse(JSON.stringify(value));
const today = () => {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};
const currentMonth = () => today().slice(0, 7);
const dateLabel = date => date ? new Intl.DateTimeFormat('fr-FR', {dateStyle:'medium', timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z')) : '—';
const monthLabel = month => new Intl.DateTimeFormat('fr-FR', {month:'long', year:'numeric', timeZone:'UTC'}).format(new Date(month + '-01T00:00:00Z'));
const cfaCurrencies = ['XOF','XAF'];
const money = (sum, currency = state.settings.currency) => cfaCurrencies.includes(currency) ?
  new Intl.NumberFormat('fr-FR', {maximumFractionDigits:0}).format(sum / 100) + ' FCFA' :
  new Intl.NumberFormat('fr-FR', {style:'currency', currency}).format(sum / 100);
const currencyLabel = currency => cfaCurrencies.includes(currency) ? 'Franc CFA (' + currency + ')' : currency;
const currencyUnit = () => cfaCurrencies.includes(state.settings.currency) ? 'FCFA' : state.settings.currency;
const amountStep = () => ['XOF', 'XAF'].includes(state.settings.currency) ? '1' : '0.01';
const cents = val => Math.round(Number(val) * 100);
const norm = val => String(val ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const buttons = (...parts) => '<div class="row-actions">' + parts.join('') + '</div>';
const button = (label, action, id = '', style = 'ghost') => '<button type="button" class="' + style + '" data-action="' + action + '" data-id="' + esc(id) + '">' + esc(label) + '</button>';
const small = val => val ? '<small>' + esc(val) + '</small>' : '';
const tag = (label, kind = '') => '<span class="tag ' + kind + '">' + esc(label) + '</span>';
const empty = (title, hint = '') => '<div class="empty"><strong>' + esc(title) + '</strong>' + esc(hint) + '</div>';
const initial = () => ({
  settings:{agency:'Holding Group', contact:'', address:'', currency:'XOF', demo:false},
  ...Object.fromEntries(collections.map(key => [key, []]))
});

let state = initial();
let revision = 0;
let connected = false;
let saving = false;
let page = 'accueil';
let rentDetailId = '';
let selectedMonth = currentMonth();
let query = '';
let selectedStatus = '';
let listFilter = '';
let timer;

class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers:{'Content-Type':'application/json', 'X-Regie':'client', ...options.headers}
  });
  if (response.status === 413) throw new ApiError('Les données envoyées dépassent la taille autorisée.',413);
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.error || 'Une erreur est survenue.', response.status, data);
  return data;
}

function apply(data) {
  state = data.state;
  revision = data.revision;
}

async function refresh() {
  if (localMode) {
    const raw = localStorage.getItem(localKey);
    if (raw) {
      const data = JSON.parse(raw);
      validateState(data.state);
      apply(data);
    } else if (hostedDemo) {
      const data = {state:demoData(),revision:1};
      localStorage.setItem(localKey,JSON.stringify(data));
      apply(data);
    }
    return;
  }
  const result = await api('/api/state');
  if (result.revision >= revision || !connected) apply(result);
}

async function write(change, message, upload) {
  if (saving) throw new Error('Un enregistrement est en cours.');
  saving = true;
  try {
    const next = clone(state);
    change(next);
    validateState(next);
    if (localMode) {
      const stored = JSON.parse(localStorage.getItem(localKey) || '{"revision":0}');
      if (stored.revision !== revision) {
        apply(stored);
        throw new Error('Les données ont changé dans un autre onglet. Rouvrez le formulaire.');
      }
      const documents = documentsForState(next,stored.documents,upload);
      const data = {state:next, revision:revision + 1,documents};
      try {
        localStorage.setItem(localKey, JSON.stringify(data));
      } catch (error) {
        if (error.name === 'QuotaExceededError') throw new Error('Le stockage de ce navigateur est plein.');
        throw error;
      }
      apply(data);
    } else {
      apply(await api('/api/state', {method:'PUT', body:JSON.stringify({state:next, revision, upload})}));
    }
    if (modal.open) modal.close();
    render();
    notify(message);
  } catch (error) {
    if (error.status === 409) {
      await refresh();
      render();
    }
    if (error.status === 401) await start();
    throw error;
  } finally {
    saving = false;
  }
}

function notify(message) {
  toast.textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => { toast.textContent = ''; }, 4500);
}

function header(title, subtitle, actions = '') {
  return '<header class="topline"><div><h1>' + esc(title) + '</h1><p class="sub">' + esc(subtitle) + '</p></div><div class="actions">' + actions + '</div></header>';
}

function table(headers, rows, emptyMessage, hint) {
  if (!rows.length) return empty(emptyMessage, hint);
  return '<div class="table-wrap"><table class="responsive-table"><thead><tr>' +
    headers.map(label => '<th scope="col">' + esc(label) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map((cell,index) => '<td data-label="' + esc(headers[index]) + '">' + cell + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';
}

function monthControl() {
  return '<label for="period" class="muted">Mois</label><input type="month" id="period" aria-label="Mois des loyers" min="1900-01" max="9999-12" value="' + selectedMonth + '">';
}

function inLease(lease, date) {
  return lease.start <= date && (!lease.end || lease.end >= date);
}

function rentFor(lease, month) {
  const periodEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const adjustment = state.adjustments.find(item => item.lease === lease.id && item.month === month);
  const payments = state.payments.filter(item => item.lease === lease.id && item.month === month);
  const rent = adjustment?.rent ?? lease.rent;
  const charges = adjustment?.charges ?? lease.charges;
  const chargeType = lease.chargeType ?? '';
  const expected = rent + charges;
  const paid = payments.reduce((sum, item) => sum + item.amount, 0);
  const due = month + '-' + String(Math.min(lease.dueDay, periodEnd)).padStart(2, '0');
  const status = paid >= expected ? 'paid' : paid > 0 ? 'partial' : due < today() ? 'late' : 'open';
  return {lease, month, rent, charges, chargeType, expected, paid, due, status, payments};
}

function rentRows(month) {
  return state.leases.filter(lease => lease.start.slice(0, 7) <= month && (!lease.end || lease.end.slice(0, 7) >= month))
    .map(lease => rentFor(lease, month)).sort((a,b) => a.due.localeCompare(b.due));
}

const statusLabel = {paid:'Réglé', partial:'Partiel', late:'En retard', open:'À encaisser'};
function rentTable(rows, limited = false) {
  return table(['Locataire et bien', 'Échéance', 'Attendu', 'Encaissé', 'Statut', 'Actions'], rows.map(item => {
    const {lease, month, expected, paid, due, status} = item;
    const receipt = state.receipts.find(record => record.lease === lease.id && record.month === month);
    const id = lease.id + '/' + month;
    return [
      '<strong>' + esc(byId('tenants', lease.tenant)?.name) + '</strong>' + small(byId('properties', lease.property)?.name),
      dateLabel(due), '<span class="num">' + money(expected) + '</span>', '<span class="num">' + money(paid) + '</span>',
      tag(statusLabel[status], status),
      buttons(paid < expected ? button('Encaisser', 'payment', id) : '',
        '<a class="ghost row-link" href="#loyers/' + esc(id) + '">Détail</a>',
        status === 'paid' && expected > 0 && (!limited || receipt) ? button('Quittance', 'receipt', id) : '')
    ];
  }), 'Aucun loyer à afficher', 'Les échéances apparaissent dès qu’un bail couvre le mois sélectionné.');
}

function dashboard() {
  const rows = rentRows(selectedMonth);
  const expected = rows.reduce((sum, row) => sum + row.expected, 0);
  const paid = rows.reduce((sum, row) => sum + row.paid, 0);
  const occupied = new Set(state.leases.filter(l => inLease(l, today())).map(l => l.property)).size;
  const stats = [
    ['Loyers attendus', money(expected), monthLabel(selectedMonth), 'expected'],
    ['Loyers encaissés', money(paid), expected ? Math.round(100 * paid / expected) + ' % du montant attendu' : monthLabel(selectedMonth), 'received'],
    ['Reste à encaisser', money(expected - paid), rows.filter(r => r.paid < r.expected).length + ' échéance(s) ouverte(s)', 'balance'],
    ['Biens occupés', occupied + ' / ' + state.properties.length, 'Aujourd’hui', 'occupancy']
  ];
  return header('Vue d’ensemble', 'Pilotage de votre agence de location', button('+ Nouveau bail','edit','leases','primary')) +
    (!state.leases.length ? '<section class="hero"><h2>Votre portefeuille locatif</h2><p>Ajoutez un bailleur, un bien et un locataire pour créer votre premier bail.</p><div class="actions">' +
      button('+ Ajouter un bailleur','edit','owners','primary') + button('Voir les étapes','steps','','secondary') +
      (!collections.some(key => state[key].length) ? button('Explorer la démo','demo','','secondary') : '') + '</div></section>' : '') +
    '<div class="bar">' + monthControl() + (state.settings.demo ? tag('Données de démonstration') : '') + '</div>' +
    '<section class="stats dashboard-stats" aria-label="Indicateurs">' + stats.map(([label,value,hint,kind]) =>
      '<article class="stat stat-' + kind + '"><span>' + esc(label) + '</span><strong>' + esc(value) +
      '</strong><small>' + esc(hint) + '</small></article>').join('') + '</section>' +
    '<section class="panel"><div class="panel-head"><div><h2>Échéances du mois</h2><p>' + esc(monthLabel(selectedMonth)) +
    '</p></div><a class="view-more" href="#loyers" aria-label="Voir tous les loyers" title="Voir tous les loyers"><span aria-hidden="true">→</span></a></div>' +
    rentTable(rows.slice(0,6), true) + '</section>';
}

const config = {
  owners:{heading:'Bailleurs', sub:'Vos contacts propriétaires', singular:'bailleur', create:'Nouveau bailleur',
    headers:['Nom','Contact','Biens','Actions'], filters:[['','Tous les bailleurs'],['assigned','Avec bien confié'],['empty','Sans bien']]},
  properties:{heading:'Biens', sub:'Les logements confiés à votre agence', singular:'bien', create:'Nouveau bien',
    headers:['Bien','Bailleur','Occupation','Actions'], filters:[['','Toute occupation'],['occupied','Occupés'],['available','Libres']]},
  tenants:{heading:'Locataires', sub:'Les coordonnées et dossiers de vos locataires', singular:'locataire', create:'Nouveau locataire',
    headers:['Nom','Contact','Baux','Actions'], filters:[['','Tous les locataires'],['current','Bail en cours'],['upcoming','Bail à venir'],['past','Ancien bail'],['empty','Sans bail']]},
  leases:{heading:'Baux', sub:'Les périodes de location et les conditions de paiement', singular:'bail', create:'Nouveau bail',
    headers:['Bien et locataire','Période','Loyer et charges','Statut','Actions'], filters:[['','Tous les statuts'],['current','En cours'],['upcoming','À venir'],['past','Terminés']]}
};
const pageCollection = {bailleurs:'owners', biens:'properties', locataires:'tenants', baux:'leases'};
const leaseStatus = (lease,date) => inLease(lease,date) ? 'current' : lease.start > date ? 'upcoming' : 'past';

function listRows(key) {
  const search = norm(query.trim());
  const date = today();
  const leaseLabels = {current:'En cours',upcoming:'À venir',past:'Terminé'};
  return state[key].map(item => {
    const download = key === 'leases' && item.document ? button('Télécharger le contrat','download-contract',item.id) : '';
    const action = buttons(button('Modifier','edit',key + '/' + item.id),download,button('Supprimer','delete',key + '/' + item.id));
    if (key === 'properties') {
      const owner = byId('owners', item.owner)?.name;
      const occupied = state.leases.some(l => l.property === item.id && inLease(l,date));
      return [[item.name, item.address, owner], [occupied ? 'occupied' : 'available'], ['<strong>' + esc(item.name) + '</strong>' + small(item.address),
        esc(owner), occupied ? tag('Occupé','paid') : tag('Libre'), action]];
    }
    if (key === 'leases') {
      const property = byId('properties', item.property)?.name;
      const tenant = byId('tenants', item.tenant)?.name;
      const status = leaseStatus(item,date);
      return [[property, tenant, item.start, item.end, item.document?.name], [status], ['<strong>' + esc(property) + '</strong>' + small(tenant),
        dateLabel(item.start) + (item.end ? small('au ' + dateLabel(item.end)) : small('Durée ouverte')),
        '<span class="num">' + money(item.rent + item.charges) + '</span>' + small(item.chargeType), tag(leaseLabels[status],status === 'current' ? 'paid' : ''), action]];
    }
    const linked = key === 'owners' ? state.properties.filter(p => p.owner === item.id) : state.leases.filter(l => l.tenant === item.id);
    const count = linked.length;
    const statuses = key === 'owners' ? [count ? 'assigned' : 'empty'] :
      count ? linked.map(lease => leaseStatus(lease,date)) : ['empty'];
    return [[item.name, item.email, item.phone], statuses, ['<strong>' + esc(item.name) + '</strong>',
      esc(item.email || item.phone || '—') + (item.email && item.phone ? small(item.phone) : ''), String(count), action]];
  }).filter(([values,statuses]) => (!listFilter || statuses.includes(listFilter)) &&
    norm(values.join(' ')).includes(search)).map(([,,row]) => row);
}

function searchBox() {
  return '<input type="search" id="filter" placeholder="Rechercher…" aria-label="Rechercher" value="' + esc(query) + '">';
}

function filterSelect(label, options) {
  return '<select id="list-filter" aria-label="' + esc(label) + '">' + options.map(([value,text]) =>
    '<option value="' + esc(value) + '"' + (value === listFilter ? ' selected' : '') + '>' + esc(text) + '</option>').join('') + '</select>';
}

function listTable(key) {
  const c = config[key];
  const filtered = query || listFilter;
  return table(c.headers,listRows(key),filtered ? 'Aucun résultat' : 'Aucun ' + c.singular,
    filtered ? '' : 'Ajoutez une première fiche pour commencer.');
}

function listPage(key) {
  const c = config[key];
  return header(c.heading, c.sub, button('+ ' + c.create, 'edit', key, 'primary')) +
    '<div class="bar">' + searchBox() + filterSelect('Filtrer les ' + c.heading.toLowerCase(),c.filters) +
    '</div><section class="panel" id="filtered">' + listTable(key) + '</section>';
}

function filteredRents() {
  return rentRows(selectedMonth).filter(row => {
    const name = byId('tenants', row.lease.tenant)?.name;
    const property = byId('properties', row.lease.property)?.name;
    const statusMatches = !selectedStatus || (selectedStatus === 'late' ? row.paid < row.expected && row.due < today() : row.status === selectedStatus);
    return statusMatches && norm([name,property].join(' ')).includes(norm(query.trim()));
  });
}

function rents() {
  if (rentDetailId) return rentDetails(rentDetailId);
  return header('Loyers', 'Suivez les échéances et enregistrez les encaissements') +
    '<div class="bar">' + monthControl() + searchBox() + '<select id="status" aria-label="Filtrer par statut">' +
    [['','Tous les statuts'],['open','À encaisser'],['late','En retard'],['partial','Partiel'],['paid','Réglé']]
      .map(([value,label]) => '<option value="' + value + '"' + (value === selectedStatus ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select></div><section class="panel" id="filtered">' + rentTable(filteredRents()) + '</section>';
}

function receiptRows() {
  const rows = [...state.receipts].reverse().filter(r => (!listFilter || r.month === listFilter) &&
    norm([r.tenantName,r.propertyName,r.reference,r.month].join(' ')).includes(norm(query.trim())));
  const filtered = query || listFilter;
  return table(['Référence et locataire','Période','Émise le','Montant','Actions'], rows.map(r => [
    '<strong>' + esc(r.reference) + '</strong>' + small(r.tenantName), esc(monthLabel(r.month)), dateLabel(r.issued),
    '<span class="num">' + money(r.rent + r.charges, r.currency) + '</span>', button('Ouvrir','open-receipt',r.id)
  ]), filtered ? 'Aucun résultat' : 'Aucune quittance émise', filtered ? '' : 'Depuis les loyers, choisissez une échéance réglée pour créer sa quittance.');
}

function receipts() {
  const months = [...new Set(state.receipts.map(r => r.month))].sort().reverse();
  return header('Quittances', 'Retrouvez les quittances émises et imprimez-les') +
    '<div class="bar">' + searchBox() + filterSelect('Filtrer les quittances par période',[['','Toutes les périodes'],...months.map(m => [m,monthLabel(m)])]) +
    '<a href="#loyers">Aller aux loyers →</a></div><section class="panel" id="filtered">' + receiptRows() + '</section>';
}

function input(name, label, value = '', options = {}) {
  const {type = 'text', required = true, full = false, attrs = '', hint = ''} = options;
  return '<label' + (full ? ' class="full"' : '') + '>' + esc(label) + '<input name="' + name + '" type="' + type +
    '" value="' + esc(value) + '"' + (required ? ' required' : '') + ' ' + attrs + '>' + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</label>';
}

function select(name, label, options, selected, attrs = '') {
  return '<label>' + esc(label) + '<select name="' + name + '" required ' + attrs + '>' +
    options.map(([value, text]) => '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(text) + '</option>').join('') + '</select></label>';
}

function preferences() {
  const s = state.settings;
  const locked = Boolean(state.leases.length || state.receipts.length);
  return header('Réglages', 'Identité de l’agence et sauvegarde des données') +
    '<section class="panel preferences"><h2>Votre agence</h2><p>Les coordonnées de l’agence figurent sur les nouvelles quittances.</p><form id="settings-form"><div class="fields">' +
    input('agency','Nom de l’agence',s.agency,{full:true, attrs:'maxlength="100"'}) +
    input('address','Adresse de l’agence',s.address,{required:false,full:true,attrs:'maxlength="200"'}) +
    input('contact','Téléphone ou e-mail',s.contact,{required:false,attrs:'maxlength="120"'}) +
    select('currency','Devise',currencies.map(c => [c,currencyLabel(c)]),s.currency,locked ? 'disabled title="Fixée lors du premier bail"' : '') +
    '</div><p class="error" role="alert"></p><button class="primary">Enregistrer les réglages</button></form></section>' +
    '<section class="panel preferences"><h2>Données</h2><p>' + (localMode ?
      'Cette version conserve les données dans ce navigateur. Exportez une copie pour les sauvegarder ou les transférer.' :
      'Les appareils connectés à ce serveur utilisent les mêmes données. Exportez une copie pour les sauvegarder.') +
    '</p>' + (state.leases.some(lease => lease.document) ?
      '<p>Les contrats se téléchargent depuis les baux. Une sauvegarde JSON référence les fichiers de cet espace.</p>' : '') +
    '<div class="actions">' + button('Exporter une sauvegarde','export','','secondary') + button('Restaurer une sauvegarde','import','','secondary') +
    (state.settings.demo ? button('Effacer les données de démo','reset-demo','','danger') : '') +
    (!localMode ? button('Se déconnecter','logout','','secondary') : '') + '</div></section>';
}

function render() {
  if (!connected) return;
  document.body.classList.remove('auth-mode');
  document.querySelector('#nav').innerHTML = Object.entries(pages).map(([key,[label,icon]]) =>
    '<a href="#' + key + '"' + (page === key ? ' aria-current="page"' : '') + '><span class="nav-icon" aria-hidden="true">' + icon + '</span>' + label + '</a>').join('');
  document.querySelector('#sidebar-agency').textContent = state.settings.agency;
  const logout = document.querySelector('#sidebar-logout');
  if (logout) logout.hidden = localMode;
  const view = {accueil:dashboard, loyers:rents, quittances:receipts, reglages:preferences};
  const banner = hostedDemo ? '<p class="notice">Version de test · Les modifications sont enregistrées dans ce navigateur. <a href="./">Accès à l’espace de l’agence</a></p>' : '';
  main.innerHTML = banner + (pageCollection[page] ? listPage(pageCollection[page]) : view[page]());
  document.title = (rentDetailId ? 'Détail de l’échéance' : pages[page][0]) + ' — Régie';
}

function showFiltered() {
  const target = document.querySelector('#filtered');
  const key = pageCollection[page];
  if (key) target.innerHTML = listTable(key);
  if (page === 'loyers') target.innerHTML = rentTable(filteredRents());
  if (page === 'quittances') target.innerHTML = receiptRows();
}

function navigate() {
  if (modal.open) modal.close();
  const requested = location.hash.slice(1);
  const detail = /^loyers\/([a-z0-9]{1,60}\/((?:19\d{2}|[2-9]\d{3})-(?:0[1-9]|1[0-2])))$/i.exec(requested);
  const nextPage = detail ? 'loyers' : Object.hasOwn(pages, requested) ? requested : 'accueil';
  if (nextPage !== page) {
    query = '';
    selectedStatus = '';
    listFilter = '';
  }
  page = nextPage;
  rentDetailId = detail?.[1] || '';
  if (detail) selectedMonth = detail[2];
  render();
  document.querySelector('#nav [aria-current="page"]')?.scrollIntoView({block:'nearest', inline:'nearest'});
  main.focus({preventScroll:true});
  window.scrollTo(0,0);
}

function dialog(title, body, onSubmit, submitLabel = 'Enregistrer') {
  if (modal.open) modal.close();
  modal.innerHTML = '<div class="dialog-head"><h2 id="dialog-title">' + esc(title) + '</h2><button type="button" class="close" data-action="close" aria-label="Fermer">×</button></div>' +
    '<div class="dialog-body">' + (onSubmit ? '<form>' + body + '<p class="error" role="alert"></p><div class="actions dialog-actions">' +
    button('Annuler','close','','secondary') + '<button class="primary" type="submit">' + esc(submitLabel) + '</button></div></form>' : body) + '</div>';
  if (onSubmit) {
    const form = modal.querySelector('form');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const control = event.submitter;
      if (control) control.disabled = true;
      try {
        const values = Object.fromEntries([...new FormData(form)].map(([k,v]) => [k,typeof v === 'string' ? v.trim() : v]));
        await onSubmit(values);
      } catch (error) {
        form.querySelector('.error').textContent = error.message;
      } finally {
        if (control) control.disabled = false;
      }
    });
  }
  modal.showModal();
}

const listOptions = (key, label) => [['',label], ...state[key].map(item => [item.id,item.name])];
const numberInput = (name,label,value,{min = 0,max = 999999999,step = amountStep(),required = true} = {}) =>
  input(name,label,value,{type:'number',required,attrs:'min="' + min + '" max="' + max + '" step="' + step + '"'});

function contactFields(item) {
  return input('name','Nom complet ou raison sociale',item.name,{full:true,attrs:'maxlength="100"'}) +
    input('email','E-mail',item.email,{type:'email',required:false,attrs:'maxlength="120"'}) +
    input('phone','Téléphone',item.phone,{type:'tel',required:false,attrs:'maxlength="50"'});
}

function canEdit(key) {
  return key === 'properties' ? [['owners','bailleur','Bailleurs']] : key === 'leases' ?
    [['properties','bien','Biens'],['tenants','locataire','Locataires']] : [];
}

function readContract(file) {
  if (file.size > maxContractBytes) throw new Error('Le contrat doit faire 2 Mo maximum.');
  const extension = file.name.split('.').at(-1).toLowerCase();
  const type = {pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png'}[extension];
  if (!type) throw new Error('Sélectionnez un contrat au format PDF, JPEG ou PNG.');
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.addEventListener('error',() => reject(new Error('Le contrat n’a pas pu être lu.')),{once:true});
    reader.addEventListener('load',() => {
      const name = file.name.length <= 120 ? file.name : file.name.slice(0,119 - extension.length) + '.' + extension;
      const document = {id:uid(),name,type,size:file.size};
      resolve({document,upload:{id:document.id,content:reader.result.split(',')[1]}});
    },{once:true});
    reader.readAsDataURL(file);
  });
}

function editItem(key, id) {
  const missing = canEdit(key).filter(([list]) => !state[list].length);
  if (missing.length) {
    dialog(config[key].create, '<p>Ajoutez d’abord ' + missing.map(([,label]) => 'un ' + label).join(' et ') + '.</p><div class="actions">' +
      missing.map(([list,,label]) => button(label,'edit',list,'primary')).join('') + '</div>');
    return;
  }
  const item = byId(key,id) || {};
  let fields = '';
  if (key === 'owners' || key === 'tenants') fields = contactFields(item);
  if (key === 'properties') {
    fields = input('name','Nom ou référence du bien',item.name,{full:true,attrs:'maxlength="100"'}) +
      input('address','Adresse du logement',item.address,{full:true,attrs:'maxlength="200"'}) +
      select('owner','Bailleur',listOptions('owners','Sélectionner un bailleur'),item.owner);
  }
  if (key === 'leases') {
    const locked = state.payments.some(p => p.lease === id) || state.receipts.some(r => r.lease === id);
    fields = select('property','Bien',listOptions('properties','Sélectionner un bien'),item.property,locked ? 'disabled' : '') +
      select('tenant','Locataire',listOptions('tenants','Sélectionner un locataire'),item.tenant,locked ? 'disabled' : '') +
      input('start','Date de début',item.start || today(),{type:'date',attrs:locked ? 'disabled' : 'min="1900-01-01" max="9999-12-31"'}) +
      input('end','Date de fin',item.end,{type:'date',required:false,attrs:'min="1900-01-01" max="9999-12-31"'}) +
      numberInput('rent','Loyer mensuel (' + currencyUnit() + ')',item.rent == null ? '' : item.rent / 100) +
      numberInput('charges','Charges mensuelles (' + currencyUnit() + ')',item.charges ? item.charges / 100 : '',{required:false}) +
      input('chargeType','Nature des charges',item.chargeType,{required:false,attrs:'maxlength="80" placeholder="Ex. eau, électricité"'}) +
      numberInput('dueDay','Jour d’échéance',item.dueDay ?? 5,{min:1,max:31,step:1}) +
      '<label class="full">Contrat signé <input name="signedContract" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">' +
      '<small>' + (item.document ? 'Fichier actuel : ' + esc(item.document.name) + ' · ' : '') +
      'PDF, JPEG ou PNG · 2 Mo maximum</small></label>';
  }
  dialog(id ? 'Modifier le ' + config[key].singular : config[key].create, '<div class="fields">' + fields + '</div>', async values => {
    const {signedContract,...details} = values;
    const record = {...item, ...details, id:id || uid()};
    let upload;
    if (key === 'leases') {
      record.rent = cents(record.rent);
      record.charges = cents(record.charges);
      record.dueDay = Number(record.dueDay);
      if (state.payments.some(p => p.lease === id) && (record.rent !== item.rent || record.charges !== item.charges)) {
        throw new Error('Des paiements sont liés à ce bail. Modifiez le montant d’un mois depuis le détail de son échéance.');
      }
      if (record.end && record.end < record.start) throw new Error('La date de fin doit suivre la date de début.');
      const overlap = state.leases.some(l => l.id !== id && l.property === record.property &&
        l.start <= (record.end || '9999-12-31') && record.start <= (l.end || '9999-12-31'));
      if (overlap) throw new Error('Ce bien a déjà un bail sur une partie de cette période.');
      if (state.receipts.some(r => r.lease === id && receiptBounds(record,r.month).join('/') !== receiptBounds(item,r.month).join('/'))) {
        throw new Error('Cette modification changerait la période couverte par une quittance déjà émise.');
      }
      if (signedContract?.name) {
        const contract = await readContract(signedContract);
        record.document = contract.document;
        upload = contract.upload;
      }
    }
    if (key !== 'leases' && !record.name) throw new Error('Renseignez le nom.');
    if (key === 'properties' && !record.address) throw new Error('Renseignez l’adresse du bien.');
    await write(next => {
      if (id) next[key] = next[key].map(existing => existing.id === id ? record : existing);
      else next[key].push(record);
    }, 'Fiche enregistrée.',upload);
  });
}

function deleteItem(key, id) {
  const linked = key === 'owners' ? state.properties.some(i => i.owner === id) :
    key === 'properties' ? state.leases.some(i => i.property === id) :
    key === 'tenants' ? state.leases.some(i => i.tenant === id) :
    ['payments','adjustments','receipts'].some(list => state[list].some(i => i.lease === id));
  if (linked) {
    dialog('Fiche liée à un dossier', '<p>Ce ' + config[key].singular + ' est utilisé ailleurs dans l’agence. Supprimez d’abord les éléments liés si le dossier le permet.</p>');
    return;
  }
  dialog('Supprimer la fiche', '<p>Confirmez la suppression définitive de cette fiche.</p>', () =>
    write(next => { next[key] = next[key].filter(i => i.id !== id); }, 'Fiche supprimée.'), 'Supprimer');
}

function periodItem(id) {
  const [lease,month] = id.split('/');
  return rentRows(month).find(row => row.lease.id === lease);
}

function paymentForm(id) {
  const item = periodItem(id);
  if (!item || item.paid >= item.expected) return;
  const left = item.expected - item.paid;
  const fields = numberInput('amount','Montant reçu (' + currencyUnit() + ')',left / 100,{min:amountStep(),max:left / 100}) +
    input('date','Date d’encaissement',today(),{type:'date',attrs:'min="1900-01-01" max="' + today() + '"'}) +
    select('method','Mode de paiement',[['Virement','Virement'],['Espèces','Espèces'],['Chèque','Chèque'],['Carte','Carte'],['Autre','Autre']],'Virement') +
    input('note','Référence ou note', '', {required:false,attrs:'maxlength="130"'});
  dialog('Enregistrer un paiement', '<p class="notice">' + esc(monthLabel(item.month)) + ' · Reste à encaisser <strong>' + money(left) +
    '</strong></p><div class="fields">' + fields + '</div>', async values => {
    const amount = cents(values.amount);
    if (amount <= 0 || amount > left) throw new Error('Le montant doit être positif et au plus égal au solde.');
    await write(next => next.payments.push({...values,amount,id:uid(),lease:item.lease.id,month:item.month}), 'Paiement enregistré.');
  });
}

function rentDetails(id) {
  const item = periodItem(id);
  const back = '<p class="detail-back"><a href="#loyers">← Retour aux loyers</a></p>';
  if (!item) return back + header('Échéance introuvable', 'Ce bail ne couvre pas ce mois ou a été supprimé.');
  const issued = state.receipts.some(r => r.lease === item.lease.id && r.month === item.month);
  const tenant = byId('tenants',item.lease.tenant).name;
  const property = byId('properties',item.lease.property).name;
  const balance = item.expected - item.paid;
  const actions = (balance > 0 ? button('Encaisser','payment',id,'primary') : '') +
    (!issued ? button('Ajuster les montants','adjust',id,'secondary') : '') +
    (item.status === 'paid' && item.expected > 0 ?
      button(issued ? 'Voir la quittance' : 'Émettre la quittance','receipt',id,issued ? 'secondary' : 'primary') : '');
  const figures = [['Montant attendu',item.expected],['Total encaissé',item.paid],['Reste à encaisser',balance]];
  const historyColumns = ['Montant','Date','Mode','Référence ou note',...(issued ? [] : ['Actions'])];
  const historyRows = [...item.payments].sort((a,b) => b.date.localeCompare(a.date)).map(p => [
    '<strong class="num">' + money(p.amount) + '</strong>', dateLabel(p.date), esc(p.method), esc(p.note || '—'),
    ...(issued ? [] : [button('Annuler le paiement','cancel-payment',p.id)])
  ]);
  return back + header('Détail de l’échéance', tenant + ' · ' + property, actions) +
    '<div class="bar">' + tag(statusLabel[item.status],item.status) + '<span class="muted">' +
    esc(monthLabel(item.month)) + ' · Échéance le ' + dateLabel(item.due) + '</span></div>' +
    '<section class="stats detail-stats" aria-label="Montants de l’échéance">' + figures.map(([label,amount]) =>
      '<article class="stat"><span>' + label + '</span><strong>' + money(amount) + '</strong></article>').join('') + '</section>' +
    '<p class="detail-breakdown"><span>Loyer <strong>' + money(item.rent) + '</strong></span><span>Charges' +
    (item.chargeType ? ' (' + esc(item.chargeType) + ')' : '') + ' <strong>' +
    money(item.charges) + '</strong></span></p>' +
    '<section class="panel"><div class="panel-head"><h2>Historique des paiements</h2></div>' +
    table(historyColumns,historyRows,'Aucun paiement enregistré') + '</section>';
}

function cancelPayment(id) {
  const record = byId('payments',id);
  if (!record || state.receipts.some(r => r.lease === record.lease && r.month === record.month)) return;
  dialog('Annuler ce paiement', '<p>Retirer l’encaissement de <strong>' + money(record.amount) + '</strong> du ' + dateLabel(record.date) +
    ' et recalculer le solde du mois.</p>', () => write(next => {
    next.payments = next.payments.filter(p => p.id !== id);
  }, 'Paiement annulé.'), 'Annuler le paiement');
}

function adjustmentForm(id) {
  const item = periodItem(id);
  if (!item || state.receipts.some(r => r.lease === item.lease.id && r.month === item.month)) return;
  dialog('Ajuster les montants du mois', '<p class="notice">' + esc(monthLabel(item.month)) +
    ' · Vous pouvez notamment ajuster le loyer d’un mois partiel.</p><div class="fields">' +
    numberInput('rent','Loyer (' + currencyUnit() + ')',item.rent / 100) +
    numberInput('charges','Charges (' + currencyUnit() + ')',item.charges ? item.charges / 100 : '',{required:false}) +
    '</div>', async values => {
    const rent = cents(values.rent);
    const charges = cents(values.charges);
    if (rent + charges < item.paid) throw new Error('Le nouveau total ne peut pas être inférieur aux paiements déjà reçus.');
    await write(next => {
      next.adjustments = next.adjustments.filter(a => a.lease !== item.lease.id || a.month !== item.month);
      if (rent !== item.lease.rent || charges !== item.lease.charges) {
        next.adjustments.push({id:uid(),lease:item.lease.id,month:item.month,rent,charges});
      }
    }, 'Échéance ajustée.');
  });
}

function receiptBounds(lease, month) {
  const first = month + '-01';
  const last = month + '-' + new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
  return [lease.start > first ? lease.start : first, lease.end && lease.end < last ? lease.end : last];
}

function receiptHtml(r) {
  const logo = r.agency === 'Holding Group' ? '<img class="receipt-logo" src="logo-holding-group.png" alt="Holding Group">' : '';
  const demoLabel = hostedDemo || state.settings.demo ? '<p class="receipt-demo">DOCUMENT DE DÉMONSTRATION</p>' : '';
  const agency = esc(r.agency);
  const tenant = esc(r.tenantName);
  const total = money(r.rent + r.charges,r.currency);
  const agencyContact = (r.agencyAddress ? '<span>' + esc(r.agencyAddress) + '</span>' : '') +
    (r.contact ? '<span>' + esc(r.contact) + '</span>' : '');
  const period = 'Du ' + dateLabel(r.from) + ' au ' + dateLabel(r.to);
  return '<article class="receipt"><header class="receipt-header"><div>' + (logo || '<strong>' + agency + '</strong>') +
    '</div><div class="receipt-reference"><strong>Réf. ' + esc(r.reference) + '</strong><span>Établie le ' +
    dateLabel(r.issued) + '</span></div></header>' + demoLabel +
    '<div class="receipt-title"><div><h1>Quittance de loyer</h1><p>' + period + '</p></div><span class="tag paid">Payé</span></div>' +
    '<div class="receipt-parties"><section><h2>Agence</h2><strong>' + agency + '</strong>' + agencyContact +
    '</section><section><h2>Locataire</h2><strong>' + tenant + '</strong></section></div>' +
    '<div class="receipt-property"><h2>Logement loué</h2><strong>' + esc(r.propertyName) + '</strong><span>' +
    esc(r.propertyAddress) + '</span></div>' +
    '<dl class="receipt-amounts"><dt>Loyer hors charges</dt><dd>' + money(r.rent,r.currency) +
    '</dd><dt>Charges</dt><dd>' + money(r.charges,r.currency) + '</dd>' +
    '<dt class="receipt-total">Total reçu</dt><dd class="receipt-total">' + total + '</dd></dl>' +
    '<p class="receipt-declaration"><strong>' + agency + '</strong> atteste avoir reçu de <strong>' + tenant +
    '</strong> la somme de <strong>' + total + '</strong> au titre de la location pour la période du ' +
    dateLabel(r.from) + ' au ' + dateLabel(r.to) + '.' +
    (r.paidOn ? ' Le solde a été réglé le ' + dateLabel(r.paidOn) + '.' : '') + '</p>' +
    '<footer class="receipt-signature"><div><strong>' + agency +
    '</strong><div class="receipt-signature-space"></div><span>Signature de l’agence</span></div></footer></article>';
}

function openReceipt(id) {
  const record = byId('receipts',id);
  if (!record) return;
  dialog('Quittance ' + record.reference, receiptHtml(record) + '<div class="actions dialog-actions">' +
    button('Imprimer / enregistrer en PDF','print',id,'primary') + '</div>');
}

function receiptAction(id) {
  const item = periodItem(id);
  if (!item || item.paid !== item.expected || item.expected <= 0) return;
  const existing = state.receipts.find(r => r.lease === item.lease.id && r.month === item.month);
  if (existing) return openReceipt(existing.id);
  const s = state.settings;
  const property = byId('properties',item.lease.property);
  const [from,to] = receiptBounds(item.lease,item.month);
  const record = {id:uid(), lease:item.lease.id, month:item.month, issued:today(),
    reference:'Q-' + today().slice(0,4) + '-' + String(state.receipts.length + 1).padStart(4,'0'),
    agency:s.agency, agencyAddress:s.address, contact:s.contact, currency:s.currency,
    propertyName:property.name, propertyAddress:property.address, ownerName:byId('owners',property.owner).name,
    tenantName:byId('tenants',item.lease.tenant).name, from,to,rent:item.rent,charges:item.charges,
    paidOn:item.payments.map(payment => payment.date).sort().at(-1)};
  dialog('Émettre la quittance', receiptHtml(record), async () => {
    await write(next => next.receipts.push(record), 'Quittance émise.');
    openReceipt(record.id);
  }, 'Émettre la quittance');
}

function demoData() {
  const data = initial();
  data.settings = {...data.settings, agency:hostedDemo ? 'Holding Group' : 'Agence Les Jardins', address:'12 rue des Jardins', demo:true};
  const owners = [['o1','Claire Martin'],['o2','Karim Ndiaye']];
  data.owners = owners.map(([id,name]) => ({id,name,email:'',phone:''}));
  data.properties = [
    ['p1','Les Tilleuls · A12','18 rue des Tilleuls','o1'], ['p2','Villa Saphir · B03','6 avenue du Parc','o1'],
    ['p3','Le Patio · 204','29 rue des Écoles','o2'], ['p4','Le Belvédère · 301','12 rue des Lilas','o2']
  ].map(([id,name,address,owner]) => ({id,name,address,owner}));
  data.tenants = [['t1','Aïcha Diallo','aicha@example.org'],['t2','Hugo Laurent','hugo@example.org'],['t3','Nora Benali','nora@example.org']]
    .map(([id,name,email]) => ({id,name,email,phone:''}));
  const month = currentMonth();
  const year = Number(month.slice(0,4));
  data.leases = [['l1','p1','t1',150000,5000,'Eau'],['l2','p2','t2',225000,0,''],['l3','p3','t3',110000,0,'']]
    .map(([id,property,tenant,rent,charges,chargeType]) => ({
      id,property,tenant,rent:rent * 100,charges:charges * 100,chargeType,start:(year-1) + '-08-01',end:'',dueDay:5
    }));
  data.payments = [['a1','l1',155000],['a2','l2',100000]].map(([id,lease,amount]) => ({
    id,lease,amount:amount * 100,month,date:month + '-01',method:'Virement',note:''
  }));
  return data;
}

function downloadFile(blob,name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

async function downloadContract(id) {
  let record;
  if (localMode) {
    const stored = JSON.parse(localStorage.getItem(localKey) || '{}');
    const document = stored.state?.leases.find(lease => lease.id === id)?.document;
    record = document && {document,content:stored.documents?.[document.id]};
  } else {
    record = await api('/api/state?document=' + encodeURIComponent(id));
  }
  if (!record?.content) throw new Error('Contrat introuvable.');
  const bytes = Uint8Array.from(atob(record.content),character => character.charCodeAt(0));
  downloadFile(new Blob([bytes],{type:'application/octet-stream'}),record.document.name);
}

function downloadBackup() {
  const blob = new Blob([JSON.stringify({format:'regie-v1', state},null,2)], {type:'application/json'});
  downloadFile(blob,'regie-sauvegarde-' + today() + '.json');
}

function restoreBackup() {
  dialog('Restaurer une sauvegarde', '<p class="notice">La restauration remplace toutes les données actuelles. Exportez une copie si vous souhaitez les conserver.</p>' +
    '<div class="fields"><label class="full">Fichier de sauvegarde<input type="file" name="backup" accept=".json,application/json" required></label>' +
    '<label class="full"><span><input type="checkbox" required> Je confirme le remplacement des données actuelles.</span></label></div>', async ({backup}) => {
    if (!backup?.size || backup.size > 8 * 1024 * 1024) throw new Error('Sélectionnez un fichier de sauvegarde de 8 Mo maximum.');
    let data;
    try { data = JSON.parse(await backup.text()); } catch { throw new Error('Ce fichier ne contient pas une sauvegarde lisible.'); }
    if (!data || data.format !== 'regie-v1') throw new Error('Ce format de sauvegarde est inconnu.');
    validateState(data.state);
    await write(next => Object.assign(next, data.state), 'Sauvegarde restaurée.');
  }, 'Restaurer');
}

function authScreen(title,description,content) {
  connected = false;
  if (modal.open) modal.close();
  document.body.classList.add('auth-mode');
  document.title = title + ' — Régie';
  main.innerHTML = '<section class="auth-card" aria-labelledby="auth-title"><header class="auth-brand">' +
    '<img src="logo-holding-group.png" alt="Holding Group"><span>Régie · Gestion locative</span></header>' +
    '<div class="auth-content"><h1 id="auth-title">' + esc(title) + '</h1><p class="auth-description">' +
    esc(description) + '</p>' + content + '</div></section>';
}

function authView(setup, setupAllowed = true, setupKeyRequired = false) {
  const title = setup ? 'Configurer votre accès' : 'Connexion';
  const description = setup ? 'Créez le premier compte de l’agence.' : 'Accédez à l’espace de gestion de votre agence.';
  if (setup && !setupAllowed) {
    authScreen(title,setupKeyRequired ? 'Configurez le code d’activation dans les réglages Vercel.' :
      'Ouvrez d’abord l’application sur l’ordinateur qui héberge Régie pour créer le compte.','');
    return;
  }
  const passwordHelp = setup ? '<small id="password-help">Au moins 12 caractères.</small>' : '';
  const passwordAttributes = setup ? 'minlength="12" autocomplete="new-password" aria-describedby="password-help"' :
    'autocomplete="current-password"';
  authScreen(title,description,'<form id="auth-form" data-setup="' + String(setup) + '"><div class="fields">' +
    input('username','Identifiant','',{full:true,attrs:'maxlength="60" autocomplete="username" autocapitalize="none" spellcheck="false"'}) +
    '<div class="auth-field"><label for="auth-password">Mot de passe</label><div class="auth-password-control">' +
    '<input id="auth-password" name="password" type="password" maxlength="128" required ' + passwordAttributes + '>' +
    '<button type="button" class="auth-password-toggle" data-action="toggle-password" aria-controls="auth-password" aria-label="Afficher le mot de passe">Afficher</button></div>' +
    passwordHelp + '</div>' +
    (setupKeyRequired ? input('setupKey','Code d’activation','',{type:'password',full:true,attrs:'maxlength="200" autocomplete="off"'}) : '') +
    '</div><p class="error" role="alert"></p><button class="primary auth-submit">' +
    (setup ? 'Créer le compte' : 'Se connecter') + '</button></form>');
}

function togglePassword() {
  const field = document.querySelector('#auth-password');
  const toggle = document.querySelector('.auth-password-toggle');
  const visible = field.type === 'password';
  field.type = visible ? 'text' : 'password';
  const verb = visible ? 'Masquer' : 'Afficher';
  toggle.textContent = verb;
  toggle.setAttribute('aria-label',verb + ' le mot de passe');
}

async function start() {
  try {
    await refresh();
    connected = true;
    navigate();
  } catch (error) {
    if (error.status === 401) authView(error.payload.setup, error.payload.setupAllowed,error.payload.setupKeyRequired);
    else authScreen(error.status === 503 ? 'Configuration nécessaire' : 'Accès indisponible',
      error.status === 503 ? error.message : 'Vérifiez le stockage du navigateur ou relancez le serveur Régie.',
      button('Réessayer','retry','','primary'));
  }
}

const actions = {
  edit:id => editItem(...id.split('/')),
  delete:id => deleteItem(...id.split('/')),
  payment:paymentForm,
  adjust:adjustmentForm,
  'cancel-payment':cancelPayment,
  receipt:receiptAction,
  'open-receipt':openReceipt,
  'download-contract':downloadContract,
  print:id => { printArea.innerHTML = receiptHtml(byId('receipts',id)); window.print(); },
  steps:() => dialog('Créer votre premier bail','<ol><li>Enregistrez un bailleur.</li><li>Ajoutez le logement confié à l’agence.</li><li>Créez la fiche du locataire.</li><li>Renseignez le bail, puis ouvrez les loyers du mois.</li></ol>'),
  demo:() => dialog('Explorer la démonstration', '<p>Chargez des fiches fictives et testez l’encaissement et les quittances. Vous pourrez effacer la démonstration depuis les réglages.</p>',
    () => write(next => Object.assign(next,demoData()),'Démonstration chargée.'),'Charger la démonstration'),
  'reset-demo':() => dialog('Effacer les données de démonstration','<p>Cette action efface toutes les fiches et tous les encaissements ajoutés depuis le chargement de la démonstration.</p>',
    () => write(next => Object.assign(next,initial()),'Démonstration effacée.'),'Effacer'),
  export:downloadBackup,
  import:restoreBackup,
  logout:async () => { await api('/api/logout',{method:'POST'}); state = initial(); await start(); },
  'toggle-password':togglePassword,
  close:() => modal.close(),
  retry:start
};

document.addEventListener('click', async event => {
  const target = event.target.closest('button[data-action]');
  if (!target) return;
  try { await actions[target.dataset.action](target.dataset.id); }
  catch (error) { notify(error.message); }
});

document.addEventListener('input', event => {
  if (event.target.id === 'filter') {
    query = event.target.value;
    showFiltered();
  }
});

document.addEventListener('change', event => {
  if (event.target.id === 'period' && /^\d{4}-\d{2}$/.test(event.target.value) && event.target.validity.valid) {
    selectedMonth = event.target.value;
    render();
    document.querySelector('#period').focus();
  }
  if (event.target.id === 'status') {
    selectedStatus = event.target.value;
    showFiltered();
  }
  if (event.target.id === 'list-filter') {
    listFilter = event.target.value;
    showFiltered();
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!['auth-form','settings-form'].includes(form.id)) return;
  event.preventDefault();
  const values = Object.fromEntries([...new FormData(form)].map(([k,v]) => [k,v.trim()]));
  const control = event.submitter;
  const originalLabel = control?.textContent;
  if (control) {
    control.disabled = true;
    if (form.id === 'auth-form') control.textContent = 'Connexion…';
  }
  try {
    if (form.id === 'auth-form') {
      values.password = new FormData(form).get('password');
      await api(form.dataset.setup === 'true' ? '/api/setup' : '/api/login',{method:'POST',body:JSON.stringify(values)});
      await start();
    } else {
      if (!values.agency) throw new Error('Renseignez le nom de l’agence.');
      await write(next => Object.assign(next.settings,values),'Réglages enregistrés.');
    }
  } catch (error) {
    form.querySelector('.error').textContent = error.message;
  } finally {
    if (control) {
      control.disabled = false;
      control.textContent = originalLabel;
    }
  }
});

window.addEventListener('hashchange',navigate);
window.addEventListener('afterprint',() => { printArea.textContent = ''; });
window.addEventListener('storage',async event => {
  if (localMode && event.key === localKey && !modal.open && !saving) {
    await refresh();
    render();
  }
});
start();
