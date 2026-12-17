/* Outreach: gradebook + roster -> who needs a check-in, and how to reach them.
   Everything runs in the browser. No libraries, no server, nothing uploaded. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'outreach-settings-v1';

  // ---------- State ----------
  const state = {
    gb: null,        // { fileName, headers, rows, pointsRow, lastModified }
    roster: null,    // { fileName, headers, rows }
    map: null,       // gradebook column mapping
    rmap: null,      // roster column mapping
    passMark: 70,
    className: '',
    asOf: '',
    students: [],
    assignments: [], // [{ col, name, outOf }]
    notices: [],
    view: 'outreach', assignmentFilter: null, search: '',
    rangeMin: null, rangeMax: null, asgOrder: 'most',
    listMode: 'student', asgSel: 'all', asgKind: 'failing', asgSortKey: 'assignment', asgSortDir: 1,
    sortKey: 'priority', sortDir: 1,
  };

  // Remember the teacher's own settings in this browser (never student data)
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    for (const k of ['passMark']) if (saved[k] != null && saved[k] !== '') state[k] = saved[k];
  } catch (e) { /* storage unavailable: fine */ }
  function saveSettings() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ passMark: state.passMark })); } catch (e) {}
  }

  // ---------- CSV ----------
  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    const firstLine = text.slice(0, text.search(/\r?\n|$/));
    let delim = ',', best = 0;
    for (const d of [',', ';', '\t']) {
      const n = firstLine.split(d).length;
      if (n > best) { best = n; delim = d; }
    }
    const out = [];
    let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === delim) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); out.push(row); row = []; field = '';
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); out.push(row); }
    return out.filter(r => r.some(c => c.trim() !== ''));
  }

  // Accepts CSV/TSV text, or rows already read from an Excel file
  function tableFrom(input) {
    const t = Array.isArray(input)
      ? input.map(r => r.map(c => String(c ?? ''))).filter(r => r.some(c => c.trim() !== ''))
      : parseCSV(input);
    if (t.length < 2) throw new Error('That file needs a header row and at least one student row.');
    const width = Math.max(...t.map(r => r.length));
    const seen = {};
    const headers = Array.from({ length: width }, (_, i) => {
      let h = (t[0][i] || '').trim() || `Column ${i + 1}`;
      if (seen[h]) h = `${h} (${++seen[h]})`; else seen[h] = 1;
      return h;
    });
    const rows = t.slice(1).map(r => headers.map((_, i) => (r[i] ?? '').trim()));
    return { headers, rows };
  }

  function toNumber(s) {
    let t = String(s ?? '').trim();
    if (!t) return NaN;
    const m = t.replace(/,/g, '').match(/^([-+]?(?:\d+\.?\d*|\.\d+))\s*%?\s*(?:\(?[A-F][+-]?\)?)?$/i);
    return m ? parseFloat(m[1]) : NaN;
  }

  // ---------- Column detection ----------
  const findCol = (headers, patterns, exclude) => {
    for (const p of patterns) {
      const i = headers.findIndex(h => p.test(h.trim()) && !(exclude && exclude.test(h)));
      if (i >= 0) return i;
    }
    return -1;
  };
  const FIRST = [/^(student )?first( name)?$/i, /^given name$/i, /^preferred first name$/i, /^first$/i];
  const LAST = [/^(student )?last( name)?$/i, /^(surname|family name)$/i, /^last$/i];
  const FULL = [/^student$/i, /^student name$/i, /^(full )?name$/i, /^student full name$/i, /^name \(last, first\)$/i, /name/i];
  const NAME_EXCLUDE = /parent|guardian|teacher|user ?name|login|contact|emergency|course|class|school|section|assignment/i;
  const LOGIN_PATTERNS = [/^user ?name$/i, /^user ?id$/i, /^login( id)?$/i, /^external id$/i, /^reference( id)?$/i];
  const EXTERNAL_ID = /^(student )?external ?(id|identifier|user id)$/i;   // Buzz: the student's ID from the school system (matches Genius ID)
  const ID_PATTERNS = [/^genius (student )?id$/i, /^sis user id$/i, /^student (id|number|#|no\.?)$/i, /^(student)?id$/i, /^sis id$/i, /^(local|state) id$/i, /^id$/i, /^student ?number$/i, /^perm(anent)? id$/i];
  const OVERALL = [/^current score$/i, /^final score$/i, /^unposted current score$/i, /overall/i,
    /^(final|course|total|current|term|semester|quarter) (grade|score|percent|percentage|%)$/i, /^grade ?%$/i, /^(total|average|percent|percentage|grade|score|total score|overall score)$/i];
  const NOT_ASSIGNMENT = /(current|final|unposted|override) (score|grade|points)|^(total|overall|average|grade|percent|score$|total score)|overall|^section|^id$|\bid\b|\bsis\b|login|user ?name|user ?id|reference|subtotal|^student number$|integration|e-?mail|phone|^name|first name|last name|^student$|^student name$|^teacher|^course|^term|letter/i;
  const SPECIAL = /^(ex|exc|excused|exempt|m|mi|msg|missing|inc|incomplete|i|-|—|n\/a|na|z)$/i;

  const digitsOf = (v) => String(v || '').replace(/\D/g, '');
  const looksLikePhone = (v) => {
    const t = String(v || '').trim(), d = digitsOf(t);
    if (/@/.test(t)) return false;
    return (d.length >= 10 && d.length <= 15) || (d.length === 7 && /[-.\s]/.test(t)) || (/[()]/.test(t) && d.length >= 7);
  };
  const looksLikeEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());
  function colShare(rows, i, test) {
    const vals = rows.map(r => r[i]).filter(v => v !== '' && v != null);
    return vals.length ? vals.filter(test).length / vals.length : 0;
  }
  function formatPhone(v) {
    const d = digitsOf(v);
    if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
    if (d.length === 11 && d[0] === '1') return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
    return String(v).trim();
  }

  function nameOfRow(row, m) {
    if (m.first >= 0 || m.last >= 0) return [row[m.first] || '', row[m.last] || ''].join(' ').trim();
    return (row[m.name] || '').trim();
  }
  function displayName(row, m) {
    if (m.first >= 0 || m.last >= 0) {
      const f = row[m.first] || '', l = row[m.last] || '';
      return { full: `${f} ${l}`.trim(), first: f.split(/\s+/)[0] || l };
    }
    const n = (row[m.name] || '').trim();
    if (n.includes(',')) { // "Last, First Middle"
      const [l, f] = n.split(',').map(s => s.trim());
      return { full: `${f} ${l}`.trim(), first: (f || l).split(/\s+/)[0] };
    }
    return { full: n, first: n.split(/\s+/)[0] };
  }

  const NAME_BAD = /parent|guardian|mother|father|contact|emergency|teacher|login|access|activity|submi|updat|modif|date|seen|time|course|class|school|section|assignment|user ?name|email/i;
  const compactHeader = (h) => h.toLowerCase().replace(/[^a-z]/g, '');
  function pickNameCol(headers, exact, loose) {
    const ok = headers.map((h, i) => ({ h, i, c: compactHeader(h) })).filter(x => !NAME_BAD.test(x.h));
    for (const re of exact) { const f = ok.find(x => re.test(x.c)); if (f) return f.i; }
    const f = ok.find(x => loose.test(x.h));
    return f ? f.i : -1;
  }
  function detectNameCols(headers) {
    const first = pickNameCol(headers,
      [/^(student|stu)?first(name)?$/, /^(student)?legalfirst(name)?$/, /^(student)?givenname$/, /^fname$/, /^(student)?preferredfirst(name)?$/, /^forename$/],
      /\bfirst\b|\bgiven\b/i);
    const last = pickNameCol(headers,
      [/^(student|stu)?last(name)?$/, /^(student)?legallast(name)?$/, /^(student)?(sur|family)name$/, /^lname$/, /^surname$/],
      /\blast ?name\b|\bsurname\b|\bfamily name\b/i);
    let preferred = headers.findIndex(h => !/language|pronoun|contact|phone|e-?mail|parent|guardian|time|method/i.test(h) &&
      (/^(student)?(preferred|nick|chosen|goesby|knownas)(first)?(name)?$/.test(compactHeader(h)) || /\bpreferred (first )?name\b|\bnick ?name\b|\bgoes by\b|\bknown as\b|\bchosen (first )?name\b/i.test(h)));
    let f = first;
    if (f === preferred) { // the only "first name" column is the preferred one: look for a legal first name too
      const legal = headers.findIndex((h, i) => i !== preferred && !NAME_BAD.test(h) && /^(student|stu|legal)?first(name)?$/.test(compactHeader(h)));
      if (legal >= 0) f = legal; else preferred = -1;
    }
    if (f < 0 && preferred >= 0 && last >= 0) { f = preferred; preferred = -1; }
    if (f >= 0 && last >= 0 && f !== last) return { name: -1, first: f, last, preferred };
    let name = findCol(headers, FULL, NAME_EXCLUDE);
    if (name < 0) name = 0;
    if (preferred === name) preferred = -1;
    return { name, first: -1, last: -1, preferred };
  }

  // Every way a row's name can be written: legal name, plus preferred first name with the last name
  function nameKeysOfRow(row, m) {
    const keys = [nameKey(nameOfRow(row, m))];
    const pref = m.preferred >= 0 ? (row[m.preferred] || '').trim() : '';
    if (pref) {
      let last = '';
      if (m.last >= 0) last = row[m.last] || '';
      else { const n = (row[m.name] || '').trim(); last = n.includes(',') ? n.split(',')[0] : n.split(/\s+/).slice(-1)[0] || ''; }
      const lastToks = nameTokens(last), prefToks = nameTokens(pref);
      const full = lastToks.length && !lastToks.every(t => prefToks.includes(t)) ? `${pref} ${last}` : pref;
      const k = nameKey(full);
      if (k && !keys.includes(k)) keys.push(k);
    }
    return keys.filter(Boolean);
  }

  function loadGradebook(text, fileName, lastModified) {
    const { headers, rows } = tableFrom(text);
    const nm = detectNameCols(headers);
    let pointsRow = null;
    const students = [];
    for (const r of rows) {
      const lead = r.slice(0, 5).join(' ').toLowerCase();
      if (/points possible|possible points|max(imum)? points|^\s*points\b|\bout of\b/.test(lead) && !pointsRow) { pointsRow = r; continue; }
      if (/test student|student, test|^\s*(due date|due|date|category|weight|muted|manual posting|read only)\b/.test(lead)) continue;
      if (!nameOfRow(r, nm)) continue;
      students.push(r);
    }
    if (!students.length) throw new Error('No student rows were found in the gradebook.');
    state.gb = { fileName, headers, rows: students, pointsRow, lastModified };

    // Detect columns
    const isMostlyNumeric = (i) => {
      const vals = students.map(r => r[i]).filter(v => v !== '');
      if (!vals.length) return false;
      return vals.filter(v => !isNaN(toNumber(v)) || SPECIAL.test(v)).length / vals.length >= 0.8;
    };
    const ext = headers.findIndex(h => EXTERNAL_ID.test(h.trim()));
    let id = ext >= 0 ? ext : findCol(headers, ID_PATTERNS);
    if (id < 0) id = findCol(headers, LOGIN_PATTERNS);
    let email = findCol(headers, [/^(student )?e-?mail( address)?$/i, /e-?mail/i], /parent|guardian/i);
    if (email < 0) email = headers.findIndex((h, i) => i !== id && colShare(students, i, looksLikeEmail) >= 0.8);
    let login = findCol(headers, ext >= 0 ? [/^user ?name$/i, /^login( id)?$/i] : LOGIN_PATTERNS);
    if (login === id || login === email) login = -1;
    let overall = -1;
    for (const p of OVERALL) {
      const i = headers.findIndex(h => p.test(h.trim()) && isMostlyNumeric(headers.indexOf(h)));
      if (i >= 0) { overall = i; break; }
    }
    const used = new Set([nm.name, nm.first, nm.last, nm.preferred, id, email, login, overall].filter(i => i >= 0));
    const assignments = [];
    headers.forEach((h, i) => {
      if (used.has(i) || NOT_ASSIGNMENT.test(h)) return;
      const allBlank = students.every(r => r[i] === '');
      if (!isMostlyNumeric(i) && !allBlank) return;
      assignments.push({ col: i, name: cleanAssignmentName(h), include: true, outOf: pointsFor(h, i, pointsRow) });
    });
    state.map = { ...nm, id, email, login, overall, assignments };

    // Class name & date from the file name when possible
    const base = fileName.replace(/\.\w+$/, '');
    const dm = base.match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
    const asOf = dm ? `${dm[1]}-${dm[2]}-${dm[3]}` : lastModified ? isoLocal(new Date(lastModified)) : isoLocal(new Date());
    const cm = base.match(/grades?[-_ ]+(.+)$/i);
    const cls = cm ? cm[1] : base.replace(/(20\d{2})[-_]?\d{2}[-_]?\d{2}(T\d{4})?/, '').replace(/\b(grade ?book|scores?|grades?|export|download)\b/ig, '');
    return { asOf, className: cls.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').replace(/^[-\s]+|[-\s]+$/g, '') };
  }

  function cleanAssignmentName(h) {
    return h.replace(/\s*\(\d{3,}\)\s*$/, '')   // Canvas assignment IDs: "Essay 1 (12345)"
      .replace(/\s*[\[(]\s*(out of\s*)?\d+(\.\d+)?\s*(pts?|points)?\s*[\])]\s*$/i, '')
      .replace(/\s*\/\s*\d+(\.\d+)?\s*$/, '')
      .trim() || h;
  }
  function pointsFor(h, i, pointsRow) {
    if (pointsRow) { const n = toNumber(pointsRow[i]); if (n > 0) return n; }
    const m = h.match(/[\[(]\s*(\d+(?:\.\d+)?)\s*(?:pts?|points)\s*[\])]/i) || h.match(/out of\s*(\d+(?:\.\d+)?)/i) ||
      h.match(/[\[(]\s*\/\s*(\d+(?:\.\d+)?)\s*[\])]/) || h.match(/\/\s*(\d+(?:\.\d+)?)\s*$/);
    return m ? parseFloat(m[1]) : null;
  }

  function loadRoster(text, fileName) {
    const { headers, rows } = tableFrom(text);
    const nm = detectNameCols(headers);
    const studentRows = rows.filter(r => nameOfRow(r, nm));
    const contacts = [];
    const phoneCols = new Set();
    headers.forEach((h, i) => {
      if (i === nm.name || i === nm.first || i === nm.last || i === nm.preferred) return;
      const phoneShare = colShare(studentRows, i, looksLikePhone);
      const emailShare = colShare(studentRows, i, looksLikeEmail);
      if (/e-?mail/i.test(h) || emailShare >= 0.8) contacts.push({ col: i, kind: 'email', label: contactLabel(h, 'email') });
      else if (/phone|mobile|cell|\btel\b|telephone/i.test(h) ||
        (/number|\bno\.?$|#|contact/i.test(h) && phoneShare >= 0.6)) { contacts.push({ col: i, kind: 'phone', label: contactLabel(h, 'phone') }); phoneCols.add(i); }
    });
    let id = headers.findIndex((h, i) => !phoneCols.has(i) && ID_PATTERNS.some(p => p.test(h.trim())));
    if (id >= 0) { // keep the strongest ID header
      for (const p of ID_PATTERNS) { const j = headers.findIndex((h, i) => !phoneCols.has(i) && p.test(h.trim())); if (j >= 0) { id = j; break; } }
    } else id = headers.findIndex((h, i) => !phoneCols.has(i) && LOGIN_PATTERNS.some(p => p.test(h.trim())));
    state.roster = { fileName, headers, rows: studentRows };
    const nameCols = [nm.name, nm.first, nm.last, nm.preferred];
    const guardianNames = {};   // "Guardian 1" -> { first: col, last: col }
    headers.forEach((h, i) => {
      if (!/parent|guardian|mother|father|emergency/i.test(h) || /phone|e-?mail|cell|mobile|address|relationship|language|work|employer/i.test(h)) return;
      if (!/name/i.test(h)) return;
      const key = contactLabel(h, 'name');
      const g = guardianNames[key] || (guardianNames[key] = {});
      if (/last|sur/i.test(h)) g.last = i; else if (/first|given/i.test(h) || g.first == null) g.first = i;
    });
    const idCols = headers.map((h, i) => i).filter(i => i !== id && !phoneCols.has(i) && !nameCols.includes(i) &&
      !/parent|guardian|mother|father|emergency|e-?mail/i.test(headers[i]) &&
      (ID_PATTERNS.some(p => p.test(headers[i].trim())) || EXTERNAL_ID.test(headers[i].trim()) || /\b(id|identifier)\b/i.test(headers[i])));
    state.rmap = { ...nm, id, idCols, contacts, guardianNames };
  }
  function contactLabel(h, kind) {
    const t = h.toLowerCase();
    if (/parent|guardian|mother|father|family|contact ?1|contact ?2|emergency/.test(t)) {
      const who = /mother/.test(t) ? 'Mother' : /father/.test(t) ? 'Father' : /emergency/.test(t) ? 'Emergency' : /guardian/.test(t) ? 'Guardian' : 'Parent';
      const n = (t.match(/\d/) || [''])[0];
      return `${who}${n ? ' ' + n : ''}`;
    }
    if (/student/.test(t) || /^(e-?mail|phone|cell|mobile)( ?(address|number|phone))?$/.test(t.trim())) return 'Student';
    if (/home/.test(t)) return 'Home';
    if (/cell|mobile/.test(t)) return 'Cell';
    return h;
  }

  function guardianName(row, label) {
    const g = state.rmap && state.rmap.guardianNames && state.rmap.guardianNames[label];
    if (!g) return '';
    return [g.first != null ? row[g.first] : '', g.last != null ? row[g.last] : ''].map(x => (x || '').trim()).filter(Boolean).join(' ');
  }

  // ---------- Name matching ----------
  const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
  function nameTokens(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z\s'-]/g, ' ').replace(/['-]/g, '').split(/\s+/).filter(t => t.length > 1 && !SUFFIXES.has(t));
  }
  const nameKey = (s) => nameTokens(s).sort().join(' ');
  const normId = (s) => String(s || '').trim().toLowerCase().replace(/^0+/, '');

  // ---------- Compute ----------
  function classify(raw, outOf) {
    const t = String(raw || '').trim();
    if (!t || /^(-|—|n\/a|na)$/i.test(t)) return { kind: 'blank' };
    if (/^(ex|exc|excused|exempt)$/i.test(t)) return { kind: 'excused' };
    if (/^(m|mi|msg|missing|inc|incomplete|i|z)$/i.test(t)) return { kind: 'overdue', pct: 0, raw: t };
    const n = toNumber(t);
    if (isNaN(n)) return { kind: 'blank' };
    const pct = outOf ? (n / outOf) * 100 : n;
    if (n === 0) return { kind: 'overdue', pct: 0, raw: t, n };
    if (pct < state.passMark) return { kind: 'failing', pct, raw: t, n };
    return { kind: 'ok', pct, n };
  }

  function compute() {
    const m = state.map, gb = state.gb;
    state.assignments = m.assignments.filter(a => a.include);
    const notices = [];

    // Roster index
    // Every identifier a roster row has (ID, emails, the part of each email before @) can match the gradebook,
    // because Buzz exports may identify students by user ID, username or email.
    let byKey = new Map(), byName = new Map(), rosterList = [];
    const rosterUsed = new Set();
    const addKey = (k, entry) => { if (!k) return; byKey.set(k, byKey.has(k) && byKey.get(k) !== entry ? null : entry); };
    const idKeys = (v) => {
      const t = String(v || '').trim().toLowerCase();
      if (!t) return [];
      const out = [normId(t)];
      if (t.includes('@')) out.push(normId(t.split('@')[0]));
      return out;
    };
    if (state.roster) {
      const rm = state.rmap;
      state.roster.rows.forEach((r, ri) => {
        const keys = nameKeysOfRow(r, rm);
        const entry = { ri, row: r, key: keys[0], tokens: keys[0].split(' '), variants: keys.map(k => k.split(' ')) };
        rosterList.push(entry);
        [rm.id, ...(rm.idCols || [])].filter(c => c >= 0).forEach(c => idKeys(r[c]).forEach(k => addKey(k, entry)));
        rm.contacts.filter(c => c.kind === 'email' && /student/i.test(c.label)).forEach(c => idKeys(r[c.col]).forEach(k => addKey(k, entry)));
        for (const key of keys) {
          if (!byName.has(key)) byName.set(key, entry);
          else if (byName.get(key) !== entry) byName.set(key, null); // null = two students share this name
        }
      });
    }
    let matchedBy = null;
    const findRoster = (row) => {
      matchedBy = null;
      if (!state.roster) return null;
      for (const col of [m.id, m.email, m.login]) {
        if (col < 0 || !row[col]) continue;
        for (const k of idKeys(row[col])) {
          const e = byKey.get(k);
          if (e) { matchedBy = col === m.email || /@/.test(row[col]) ? 'email' : col === m.login ? 'username' : 'ID'; return e; }
        }
      }
      matchedBy = 'name';
      const keys = nameKeysOfRow(row, m);
      for (const key of keys) { const e = byName.get(key); if (e) return e; }
      // Fallback: one name contains the other (middle names, extra surnames), using legal and preferred names
      const fits = (a, b) => a.length && b.length && Math.min(a.length, b.length) >= 2 && (a.every(t => b.includes(t)) || b.every(t => a.includes(t)));
      const cands = rosterList.filter(r => keys.some(k => r.variants.some(v => fits(k.split(' '), v))));
      return cands.length === 1 ? cands[0] : null;
    };

    let computedOverall = 0;
    const matchCounts = {};
    const unmatched = [];
    state.students = gb.rows.map((row, i) => {
      const dn = displayName(row, m);
      const overdue = [], failing = [], scores = {};
      let earned = 0, possible = 0, pctSum = 0, pctN = 0, allPoints = true;
      for (const a of state.assignments) {
        const c = classify(row[a.col], a.outOf);
        scores[a.col] = c;
        if (c.kind === 'overdue') overdue.push({ name: a.name, col: a.col });
        else if (c.kind === 'failing') failing.push({ name: a.name, col: a.col, pct: c.pct });
        if (c.kind === 'overdue' || c.kind === 'failing' || c.kind === 'ok') {
          pctSum += c.pct; pctN++;
          if (a.outOf) { earned += c.n || 0; possible += a.outOf; } else allPoints = false;
        }
      }
      let overall = null, overallComputed = false;
      if (m.overall >= 0) overall = toNumber(row[m.overall]);
      if (overall == null || isNaN(overall)) {
        overall = null;
        if (pctN) { overall = allPoints && possible ? (earned / possible) * 100 : pctSum / pctN; overallComputed = true; computedOverall++; }
      }
      const nextA = state.assignments.find(a => scores[a.col] && (scores[a.col].kind === 'overdue' || scores[a.col].kind === 'blank'));
      const next = nextA ? { name: nextA.name, col: nextA.col, zero: scores[nextA.col].kind === 'overdue' } : null;
      const status = overall == null ? 'none' : overall >= state.passMark ? 'passing' : 'failing';
      const priority = status === 'failing' ? 1 : overdue.length ? 2 : failing.length ? 3 : 9;

      // Contacts
      const contacts = [];
      let inRoster = null, rn = null;
      if (state.roster) {
        const e = findRoster(row);
        if (e) matchCounts[matchedBy] = (matchCounts[matchedBy] || 0) + 1;
        inRoster = !!e;
        if (e) {
          rosterUsed.add(e.ri);
          const rm = state.rmap;
          rn = displayName(e.row, rm);
          rn.sort = rm.first >= 0 || rm.last >= 0 ? `${e.row[rm.last] || ''}, ${e.row[rm.first] || ''}` : nameOfRow(e.row, rm);
          for (const c of state.rmap.contacts) {
            const v = (e.row[c.col] || '').trim();
            if (v) v.split(c.kind === 'email' ? /[;\n]|,(?=\s*\S+@)/ : /[;\n]|\s\/\s/).map(s => s.trim()).filter(Boolean)
              .forEach(val => contacts.push({ ...c, value: c.kind === 'phone' ? formatPhone(val) : val, who: guardianName(e.row, c.label) }));
          }
        } else unmatched.push(dn.full);
      }
      if (m.email >= 0 && row[m.email] && !contacts.some(c => c.value.toLowerCase() === row[m.email].toLowerCase()))
        contacts.unshift({ kind: 'email', label: 'Student', value: row[m.email], header: gb.headers[m.email] });

      return {
        ...(() => {
          const words = (n) => n.trim().split(/\s+/).filter(Boolean).length;
          const useRoster = rn && words(rn.full) > words(dn.full);
          return useRoster ? { name: rn.full, first: rn.first, sortName: rn.sort } : { name: dn.full, first: dn.first, sortName: nameOfRow(row, m) };
        })(),
        i, id: m.id >= 0 ? row[m.id] : '',
        overall, overallComputed, status, priority, overdue, failing, scores, next, graded: pctN, contacts, inRoster,
      };
    });

    // Notices
    const anyPoints = state.assignments.some(a => a.outOf);
    if (!state.assignments.length) notices.push({ warn: true, html: '<b>No assignment columns were found.</b> Use “Check columns” to choose them.' });
    else if (!anyPoints && state.assignments.some(a => gb.rows.some(r => toNumber(r[a.col]) > 100))) notices.push({ html: `Some assignment scores are above 100, so they may be <b>points</b> rather than percentages. If so, use “Check columns” to enter what each is out of.` });
    if (m.overall < 0 && computedOverall) notices.push({ warn: true, html: `No overall score column was found, so each student’s overall score is <b>calculated from the assignments</b> (unweighted). Choose the gradebook’s own total in “Check columns” if it has one.` });
    if (state.roster) {
      const parts = ['ID', 'email', 'username', 'name'].filter(k => matchCounts[k]).map(k => `${matchCounts[k]} by ${k === 'ID' && m.id >= 0 ? esc(gb.headers[m.id]) : k}`);
      const rosterHasId = state.rmap.id >= 0 || (state.rmap.idCols || []).length > 0;
      const gbHasId = m.id >= 0 && (EXTERNAL_ID.test(gb.headers[m.id].trim()) || ID_PATTERNS.some(p => p.test(gb.headers[m.id].trim())));
      let tip = '';
      if (matchCounts.name || unmatched.length) {
        if (!gbHasId && !rosterHasId) tip = ' Tip: include the student ID in both files (External ID in Buzz, ID in Genius) for exact matching.';
        else if (!gbHasId) tip = ' Tip: include the External ID in the Buzz export for exact matching.';
        else if (!rosterHasId) tip = ' Tip: include the ID column in the Genius export for exact matching.';
      }
      if (parts.length || tip) notices.push({ html: (parts.length ? `Matched to the roster: ${parts.join(', ')}.` : '') + tip });
    }
    if (state.roster && unmatched.length) notices.push({ warn: true, html: `<b>${unmatched.length} ${unmatched.length === 1 ? 'student was' : 'students were'} not found in the roster:</b> ${unmatched.map(esc).join(', ')}. They are still listed, without contact details.` });
    if (!state.roster) notices.push({ html: `No roster added yet. <button class="link-btn" data-action="add-roster">Add the roster</button> to get each student’s email and phone numbers.` });
    else if (!state.rmap.contacts.length) notices.push({ warn: true, html: 'No email or phone columns were found in the roster file.' });
    state.notices = notices;
  }

  // ---------- Formatting helpers ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const el = (tag, attrs = {}, text) => {
    const e = document.createElement(tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  };
  const SVG = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs = {}, text) => {
    const e = document.createElementNS(SVG, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  };
  const pct = (v, d = 1) => v == null ? '—' : `${(+v).toFixed(d).replace(/\.0+$/, '')}%`;
  const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const niceDate = (iso) => {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    return new Date(y, mo - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  };
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // ---------- Tooltip / toast ----------
  const tip = $('tooltip');
  function showTip(evt, title, rows, sub) {
    tip.innerHTML = '';
    tip.append(el('div', { class: 'tt-title' }, title));
    for (const r of rows) {
      const d = el('div', { class: 'tt-row' });
      const i = el('i'); i.style.background = r.color;
      d.append(i, document.createTextNode(r.text));
      tip.append(d);
    }
    if (sub) tip.append(el('div', { class: 'tt-sub' }, sub));
    tip.hidden = false;
    const b = tip.getBoundingClientRect();
    let x = evt.clientX + 14, y = evt.clientY + 14;
    if (x + b.width > innerWidth - 8) x = evt.clientX - b.width - 14;
    if (y + b.height > innerHeight - 8) y = evt.clientY - b.height - 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  let toastTimer;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // ---------- Charts ----------
  // Horizontal bars; each item has segments [{value, color, label}]. Stacked segments get a 2px surface gap.
  function hBars(container, items, opts) {
    container.innerHTML = '';
    if (!items.length) { container.append(el('div', { class: 'empty' }, opts.empty)); return; }
    const W = Math.max(container.clientWidth, 300);
    const rowH = 30, barH = 18, gap = 2;
    const labelW = Math.min(opts.labelW || 190, Math.max(90, W * 0.36));
    const valueW = 40;
    const iw = W - labelW - valueW - 8;
    const maxV = Math.max(1, ...items.map(it => it.segments.reduce((s, g) => s + g.value, 0)));
    const H = items.length * rowH + 4;
    const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': opts.aria });
    const maxChars = Math.floor((labelW - 10) / 6.8);

    items.forEach((it, idx) => {
      const g = sv('g', { class: 'row' + (opts.onClick ? ' clickable' : '') + (opts.selected != null && opts.selected !== it.key ? ' dim' : '') });
      const top = idx * rowH + 2, cy = top + rowH / 2, by = cy - barH / 2;
      g.append(sv('rect', { x: 0, y: top, width: W, height: rowH, fill: 'transparent' }));
      const label = it.label.length > maxChars ? it.label.slice(0, maxChars - 1) + '…' : it.label;
      g.append(sv('text', { x: labelW - 10, y: cy + 4, 'text-anchor': 'end', class: 'label-strong' }, label));
      let x = labelW;
      const segs = it.segments.filter(s => s.value > 0);
      segs.forEach((s, si) => {
        const w = (s.value / maxV) * iw;
        const isLast = si === segs.length - 1;
        const drawW = Math.max(1, w - (isLast ? 0 : gap));
        if (isLast) {
          const r = Math.min(4, drawW);
          g.append(sv('path', { class: 'seg', fill: s.color, d: `M${x},${by}H${x + drawW - r}Q${x + drawW},${by} ${x + drawW},${by + r}V${by + barH - r}Q${x + drawW},${by + barH} ${x + drawW - r},${by + barH}H${x}Z` }));
        } else g.append(sv('rect', { class: 'seg', fill: s.color, x, y: by, width: drawW, height: barH }));
        x += w;
      });
      const total = it.segments.reduce((s, g2) => s + g2.value, 0);
      g.append(sv('text', { x: x + 6, y: cy + 4 }, it.valueLabel ?? String(total)));
      g.addEventListener('mousemove', (evt) => showTip(evt, it.label, it.segments.map(s => ({ color: s.color, text: `${s.label}: ${s.value}` })), it.sub));
      g.addEventListener('mouseleave', hideTip);
      if (opts.onClick) g.addEventListener('click', () => { hideTip(); opts.onClick(it); });
      svg.append(g);
    });
    svg.append(sv('line', { class: 'axis', x1: labelW, x2: labelW, y1: 0, y2: H }));
    container.append(svg);
  }

  function legend(target, entries) {
    target.innerHTML = '';
    for (const [label, color] of entries) {
      const s = el('span'); const i = el('i'); i.style.background = color;
      s.append(i, document.createTextNode(label)); target.append(s);
    }
  }

  function renderCharts() {
    const passC = cssVar('--passing'), failC = cssVar('--failing'), overC = cssVar('--overdue');
    const scored = state.students.filter(s => s.overall != null);
    const pm = state.passMark;

    // Overall score bands, split exactly at the passing score
    const edges = [...new Set([0, 50, 60, 70, 80, 90, pm].filter(e => e <= 100))].sort((a, b) => a - b);
    const bands = edges.map((lo, i) => ({ lo, hi: edges[i + 1] ?? Infinity }));
    const items = bands.slice().reverse().map(b => {
      const n = scored.filter(s => s.overall >= b.lo && s.overall < b.hi).length;
      const passing = b.lo >= pm;
      const label = b.hi === Infinity ? `${b.lo}% and up` : b.lo === 0 ? `Below ${b.hi}%` : `${b.lo}–${b.hi - 1}%`;
      return { key: label, lo: b.lo, hi: b.hi, label, segments: [{ value: n, color: passing ? passC : failC, label: passing ? 'Passing' : 'Failing' }],
        sub: (scored.length ? `${pct(100 * n / scored.length)} of students · ` : '') + 'click to list them' };
    });
    legend($('distLegend'), [['Passing', passC], ['Failing', failC]]);
    const bandMax = (it) => it.hi === Infinity ? null : +(it.hi - 0.1).toFixed(1);
    const selBand = rangeOn() ? items.find(it => (state.rangeMin ?? 0) === it.lo && state.rangeMax === bandMax(it) || (it.hi === Infinity && state.rangeMax == null && state.rangeMin === it.lo)) : null;
    hBars($('distChart'), scored.length ? items : [], {
      aria: 'Students by overall score', empty: 'No overall scores found.', labelW: 120,
      selected: rangeOn() ? (selBand ? selBand.key : '__none__') : null,
      onClick: (it) => {
        if (selBand && selBand.key === it.key) return setRange(null, null);
        setRange(it.lo, bandMax(it), true);
      },
    });

    // Assignments with the most overdue + failing
    // Every assignment is shown; counts follow the overall score range when one is set
    const pool = state.students.filter(inRange);
    const counts = state.assignments.map((a, idx) => {
      let o = 0, f = 0, graded = 0;
      for (const s of pool) {
        const c = s.scores[a.col];
        if (!c) continue;
        if (c.kind === 'overdue') o++; else if (c.kind === 'failing') f++;
        if (c.kind === 'overdue' || c.kind === 'failing' || c.kind === 'ok') graded++;
      }
      return { a, o, f, graded, idx };
    });
    if (state.asgOrder === 'most') counts.sort((x, y) => (y.o + y.f) - (x.o + x.f) || y.o - x.o || x.idx - y.idx);
    const flagged = counts.filter(c => c.o + c.f > 0).length;
    $('asgChartCount').textContent = `· ${flagged} of ${counts.length} need follow-up${rangeOn() ? ` · ${rangeText()}` : ''}`;
    const wide = counts.length > 12;
    $('asgCard').classList.toggle('wide', wide);
    legend($('asgLegend'), [['Zero: not attempted / overdue', overC], [`Above 0, below ${pm}%`, failC]]);
    hBars($('asgChart'), counts.map(c => ({
      key: c.a.col, label: c.a.name,
      segments: [{ value: c.o, color: overC, label: 'Zero (not attempted / overdue)' }, { value: c.f, color: failC, label: `Above 0, below ${pm}%` }],
      valueLabel: c.graded === 0 ? 'not graded yet' : String(c.o + c.f),
      sub: c.graded === 0 ? 'No scores yet' : `${c.graded} ${c.graded === 1 ? 'student' : 'students'} scored · ` + (c.o + c.f ? 'click to list these students' : 'nobody needs follow-up'),
    })), {
      aria: 'Assignments by number of students with a zero or a low score', empty: 'No assignments found.',
      labelW: wide ? 300 : 190,
      selected: state.listMode === 'assignment' && state.asgSel !== 'all' ? state.asgSel : null,
      onClick: (it) => {
        if (!it.segments.some(g => g.value > 0)) return;
        const same = state.listMode === 'assignment' && state.asgSel === it.key;
        setMode('assignment');
        state.asgSel = same ? 'all' : it.key;
        state.asgKind = same ? state.asgKind : 'both';
        renderCharts(); renderList();
        if (!same) $('listCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
    });
  }

  // ---------- KPIs ----------
  function renderKpis() {
    const k = $('kpis'); k.innerHTML = '';
    const S = state.students;
    const scored = S.filter(s => s.overall != null);
    const passing = scored.filter(s => s.status === 'passing').length;
    const failing = scored.length - passing;
    const tile = (label, value, sub, color) => {
      const t = el('div', { class: 'kpi' });
      const l = el('div', { class: 'label' });
      if (color) { const i = el('i'); i.style.background = color; l.append(i); }
      l.append(document.createTextNode(label));
      t.append(l, el('div', { class: 'value' }, value));
      if (sub) t.append(el('div', { class: 'sub' }, sub));
      k.append(t);
    };
    tile('Students', S.length, scored.length < S.length ? `${scored.length} with an overall score` : `${state.assignments.length} assignments`);
    tile('Passing', scored.length ? pct(100 * passing / scored.length) : '—', `${passing} ${passing === 1 ? 'student' : 'students'} at ${state.passMark}% or above`, cssVar('--passing'));
    tile('Failing', scored.length ? pct(100 * failing / scored.length) : '—', `${failing} ${failing === 1 ? 'student' : 'students'} below ${state.passMark}%`, cssVar('--failing'));
    const onPace = S.filter(s => s.overdue.length === 0 && s.graded > 0).length;
    tile('On pace', S.length ? pct(100 * onPace / S.length) : '—', `${onPace} ${onPace === 1 ? 'student' : 'students'} with no zeros`);
  }

  // ---------- Outreach list ----------
  const VIEWS = [
    ['outreach', 'Needs outreach', s => s.priority < 9],
    ['failing', 'Failing overall', s => s.status === 'failing'],
    ['passing', 'Passing overall', s => s.status === 'passing'],
    ['onpace', 'On pace: no zeros', s => s.overdue.length === 0 && s.graded > 0],
    ['overdue', 'Has zeros', s => s.overdue.length > 0],
    ['low', 'Has failing assignments', s => s.failing.length > 0],
    ['all-issues', 'All students', () => true],
  ];

  // Overall score range (both ends inclusive). Students without an overall score are left out while a range is set.
  const rangeOn = () => state.rangeMin != null || state.rangeMax != null;
  function inRange(s) {
    if (!rangeOn()) return true;
    if (s.overall == null) return false;
    const v = Math.round(s.overall * 10) / 10; // compare at the precision shown on screen
    return (state.rangeMin == null || v >= state.rangeMin) && (state.rangeMax == null || v <= state.rangeMax);
  }
  const fmtBound = (v) => String(+(+v).toFixed(1));
  function rangeText() {
    if (!rangeOn()) return '';
    const lo = state.rangeMin ?? 0, hi = state.rangeMax ?? 100;
    return `overall ${fmtBound(lo)}–${fmtBound(hi)}%`;
  }
  function setRange(min, max, fromChart, typing) {
    if (!typing && min != null && max != null && min > max) [min, max] = [max, min];
    state.rangeMin = min; state.rangeMax = max;
    if (!typing) {
      $('rangeMin').value = min == null ? '' : fmtBound(min);
      $('rangeMax').value = max == null ? '' : fmtBound(max);
    }
    $('rangeClear').hidden = !rangeOn();
    $('rangeTip').hidden = rangeOn();
    $('rangeMin').parentElement.classList.toggle('active', rangeOn());
    // A range usually means "show me everyone in it", not just students already flagged for outreach
    if (rangeOn() && state.listMode === 'student' && state.view === 'outreach') state.view = 'all-issues';
    renderCharts(); renderList();
    if (fromChart) $('listCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function visibleStudents() {
    const view = VIEWS.find(v => v[0] === state.view) || VIEWS[0];
    let list = state.students.filter(s => view[2](s) && inRange(s));
    if (state.assignmentFilter != null) {
      const c = state.assignmentFilter;
      list = list.filter(s => s.overdue.some(x => x.col === c) || s.failing.some(x => x.col === c));
    }
    const q = state.search.trim().toLowerCase();
    if (q) list = list.filter(s => s.name.toLowerCase().includes(q) || String(s.id).toLowerCase().includes(q) || s.contacts.some(c => c.value.toLowerCase().includes(q)));
    const dir = state.sortDir;
    const keyFns = {
      priority: (a, b) => a.priority - b.priority || (a.overall ?? 999) - (b.overall ?? 999),
      name: (a, b) => a.sortName.localeCompare(b.sortName),
      overall: (a, b) => (a.overall ?? -1) - (b.overall ?? -1),
      overdue: (a, b) => a.overdue.length - b.overdue.length,
      failing: (a, b) => a.failing.length - b.failing.length,
    };
    return list.sort((a, b) => (keyFns[state.sortKey] || keyFns.priority)(a, b) * dir || a.sortName.localeCompare(b.sortName));
  }

  function renderChips() {
    const c = $('chips'); c.innerHTML = '';
    for (const [key, label, fn] of VIEWS) {
      const n = state.students.filter(s => fn(s) && inRange(s)).length;
      const b = el('button', { class: 'chip' + (state.view === key ? ' on' : ''), type: 'button', 'aria-pressed': state.view === key }, `${label} (${n})`);
      b.addEventListener('click', () => {
        state.view = key;
        if (key === 'onpace' || key === 'passing') { state.sortKey = 'overall'; state.sortDir = -1; }
        else { state.sortKey = 'priority'; state.sortDir = 1; }
        renderList();
      });
      c.append(b);
    }
    if (state.assignmentFilter != null) {
      const a = state.assignments.find(x => x.col === state.assignmentFilter);
      const b = el('button', { class: 'chip on', type: 'button', title: 'Clear assignment filter' }, `Assignment: ${a ? a.name : ''}`);
      b.append(el('span', { class: 'x' }, '✕'));
      b.addEventListener('click', () => { state.assignmentFilter = null; renderCharts(); renderChips(); renderList(); });
      c.append(b);
    }
  }

  function badge(s) {
    const map = { 1: ['high', 'High'], 2: ['medium', 'Medium'], 3: ['low', 'Low'] };
    if (!map[s.priority]) return el('span', { class: 'badge none' }, 'None');
    const b = el('span', { class: `badge ${map[s.priority][0]}` });
    b.append(el('i'), document.createTextNode(map[s.priority][1]));
    return b;
  }

  function renderList() {
    $('studentControls').hidden = state.listMode !== 'student';
    $('assignmentControls').hidden = state.listMode !== 'assignment';
    if (state.listMode === 'assignment') return renderByAssignment();
    renderChips();
    const list = visibleStudents();
    $('listCount').textContent = `· ${list.length} ${list.length === 1 ? 'student' : 'students'}${rangeOn() ? ` · ${rangeText()}` : ''}`;
    const t = $('listTable'); t.innerHTML = '';
    const cols = [
      ['priority', 'Priority'], ['name', 'Student'], ['overall', 'Overall', 'num'], ['overdue', 'Zeros', 'num'],
      [null, 'Assignments to follow up'], [null, 'Next to submit'], [null, 'Email'], [null, 'Phone'],
    ];
    const head = el('tr');
    for (const [key, label, cls] of cols) {
      const th = el('th', { class: (cls || '') + (key ? '' : ' nosort') }, label);
      if (key) {
        if (state.sortKey === key) th.append(el('span', { class: 'arrow' }, state.sortDir > 0 ? '▲' : '▼'));
        th.addEventListener('click', () => {
          if (state.sortKey === key) state.sortDir *= -1; else { state.sortKey = key; state.sortDir = key === 'overdue' || key === 'failing' ? -1 : 1; }
          renderList();
        });
      }
      head.append(th);
    }
    const thead = el('thead'); thead.append(head); t.append(thead);
    const tb = el('tbody');
    if (!list.length) {
      const tr = el('tr'); const td = el('td', { colspan: cols.length, class: 'empty' }, state.view === 'outreach' ? 'No students need outreach right now.' : 'No students match.');
      tr.append(td); tb.append(tr);
    }
    for (const s of list) {
      const tr = el('tr');
      const p = el('td'); p.append(badge(s)); tr.append(p);
      const n = el('td', { class: 'student' }, s.name);
      if (s.id) n.append(el('small', {}, s.id));
      tr.append(n);
      const o = el('td', { class: 'num' + (s.status === 'failing' ? ' score-fail' : '') }, s.overall == null ? '—' : pct(s.overall));
      if (s.overallComputed) o.title = 'Calculated from assignments';
      tr.append(o);
      tr.append(el('td', { class: 'num' }, s.overdue.length || '—'));
      const w = el('td', { class: 'work' });
      for (const a of s.overdue) { const it = el('span', { class: 'work-item overdue' }); it.append(document.createTextNode(a.name + ' · '), el('b', {}, '0')); w.append(it); }
      for (const a of s.failing) { const it = el('span', { class: 'work-item failing' }); it.append(document.createTextNode(a.name + ' · '), el('b', {}, pct(a.pct, 0))); w.append(it); }
      if (!s.overdue.length && !s.failing.length) w.append(el('span', { class: 'muted' }, s.status === 'failing' ? 'No single assignment flagged' : '—'));
      tr.append(w);
      tr.append(nextCell(s));
      const em = el('td', { class: 'contact' }), ph = el('td', { class: 'contact' });
      for (const c of s.contacts) {
        const a = c.kind === 'email' ? el('span', { class: 'email-text' }) : el('a', { href: `tel:${c.value.replace(/[^\d+]/g, '')}` });
        if (c.label) a.append(el('small', {}, c.who ? `${c.label} · ${c.who}` : c.label));
        a.append(document.createTextNode(c.value));
        (c.kind === 'email' ? em : ph).append(a);
      }
      if (s.inRoster === false) { em.append(el('span', { class: 'not-found' }, 'Not in roster')); }
      else if (s.inRoster) {
        const phones = s.contacts.filter(c => c.kind === 'phone');
        const studentPhoneCol = state.rmap.contacts.some(c => c.kind === 'phone' && c.label === 'Student');
        if (!phones.length) ph.append(el('span', { class: 'not-found' }, 'No phone on file'));
        else if (studentPhoneCol && !phones.some(c => c.label === 'Student')) ph.append(el('span', { class: 'not-found' }, 'No student number'));
        if (!s.contacts.some(c => c.kind === 'email')) em.append(el('span', { class: 'not-found' }, 'No email on file'));
      }
      tr.append(em, ph);
      tb.append(tr);
    }
    t.append(tb);
  }

  // ---------- By assignment ----------
  const ASG_KINDS = [
    ['failing', s => `Above 0, below ${s}%`],
    ['zero', () => 'Zero (not attempted / overdue)'],
    ['both', () => 'Both'],
  ];
  function asgCounts(a) {
    let f = 0, z = 0;
    for (const s of state.students) { const c = s.scores[a.col]; if (!c) continue; if (c.kind === 'failing') f++; else if (c.kind === 'overdue') z++; }
    return { f, z };
  }
  function fillAsgSelect() {
    const sel = $('asgSelect');
    sel.innerHTML = '';
    sel.append(el('option', { value: 'all' }, 'All assignments'));
    for (const a of state.assignments) {
      const { f, z } = asgCounts(a);
      sel.append(el('option', { value: a.col }, `${a.name} (${f} below ${state.passMark}%, ${z} zero)`));
    }
    if (state.asgSel !== 'all' && !state.assignments.some(a => a.col === state.asgSel)) state.asgSel = 'all';
    sel.value = String(state.asgSel);
  }
  function assignmentRows() {
    const kinds = state.asgKind === 'both' ? ['failing', 'overdue'] : state.asgKind === 'zero' ? ['overdue'] : ['failing'];
    const asgs = state.asgSel === 'all' ? state.assignments : state.assignments.filter(a => a.col === state.asgSel);
    const q = state.search.trim().toLowerCase();
    const order = new Map(state.assignments.map((a, i) => [a.col, i]));
    const rows = [];
    for (const a of asgs) for (const s of state.students) {
      const c = s.scores[a.col];
      if (!c || !kinds.includes(c.kind) || !inRange(s)) continue;
      if (q && !s.name.toLowerCase().includes(q) && !String(s.id).toLowerCase().includes(q)) continue;
      rows.push({ a, s, c });
    }
    const dir = state.asgSortDir;
    const byScore = (x, y) => x.c.pct - y.c.pct;
    const fns = {
      assignment: (x, y) => order.get(x.a.col) - order.get(y.a.col) || byScore(x, y),
      name: (x, y) => x.s.sortName.localeCompare(y.s.sortName),
      score: byScore,
      overall: (x, y) => (x.s.overall ?? -1) - (y.s.overall ?? -1),
    };
    return rows.sort((x, y) => (fns[state.asgSortKey] || fns.assignment)(x, y) * dir || byScore(x, y) || x.s.sortName.localeCompare(y.s.sortName));
  }
  function renderByAssignment() {
    fillAsgSelect();
    const chips = $('asgKindChips'); chips.innerHTML = '';
    for (const [k, label] of ASG_KINDS) {
      const b = el('button', { class: 'chip' + (state.asgKind === k ? ' on' : ''), type: 'button', 'aria-pressed': state.asgKind === k }, label(state.passMark));
      b.addEventListener('click', () => { state.asgKind = k; renderList(); });
      chips.append(b);
    }
    const all = state.asgSel === 'all';
    if (!all && state.asgSortKey === 'assignment') state.asgSortKey = 'score';
    const rows = assignmentRows();
    const studentsN = new Set(rows.map(r => r.s.i)).size;
    $('listCount').textContent = (all ? `· ${rows.length} ${rows.length === 1 ? 'score' : 'scores'}, ${studentsN} ${studentsN === 1 ? 'student' : 'students'}` : `· ${studentsN} ${studentsN === 1 ? 'student' : 'students'}`) + (rangeOn() ? ` · ${rangeText()}` : '');

    const t = $('listTable'); t.innerHTML = '';
    const grouped = all && state.asgSortKey === 'assignment';
    const cols = [...(all && !grouped ? [['assignment', 'Assignment']] : []), ['name', 'Student'], ['score', 'Score', 'num'], ['overall', 'Overall', 'num'], [null, 'Priority'], [null, 'Email'], [null, 'Phone']];
    const head = el('tr');
    for (const [key, label, cls] of cols) {
      const th = el('th', { class: (cls || '') + (key ? '' : ' nosort') }, label);
      if (key) {
        if (state.asgSortKey === key && !(grouped && key === 'assignment')) th.append(el('span', { class: 'arrow' }, state.asgSortDir > 0 ? '▲' : '▼'));
        th.addEventListener('click', () => {
          if (state.asgSortKey === key) state.asgSortDir *= -1; else { state.asgSortKey = key; state.asgSortDir = 1; }
          renderList();
        });
      }
      head.append(th);
    }
    const thead = el('thead'); thead.append(head); t.append(thead);
    const tb = el('tbody');
    if (!rows.length) {
      const tr = el('tr');
      tr.append(el('td', { colspan: cols.length, class: 'empty' }, state.asgKind === 'zero' ? 'No zeros for this selection.' : `No scores above 0 and below ${state.passMark}% for this selection.`));
      tb.append(tr);
    }
    let lastAsg = null;
    for (const { a, s, c } of rows) {
      if (grouped && a.col !== lastAsg) {
        const { f, z } = asgCounts(a);
        const g = el('tr', { class: 'group-row' });
        g.append(el('td', { colspan: cols.length }, `${a.name} · ${f} below ${state.passMark}% · ${z} zero`));
        tb.append(g); lastAsg = a.col;
      }
      const tr = el('tr');
      if (all && !grouped) tr.append(el('td', {}, a.name));
      const n = el('td', { class: 'student' }, s.name);
      if (s.id) n.append(el('small', {}, s.id));
      tr.append(n);
      const sc = el('td', { class: 'num' });
      const pill = el('span', { class: 'score-pill ' + (c.kind === 'overdue' ? 'zero' : 'failing') });
      pill.append(el('i'), document.createTextNode(c.kind === 'overdue' ? '0' : pct(c.pct, 0)));
      if (c.kind === 'overdue') pill.append(el('small', {}, /^[a-z]/i.test(c.raw || '') ? `(${c.raw})` : 'not attempted'));
      sc.append(pill); tr.append(sc);
      tr.append(el('td', { class: 'num' + (s.status === 'failing' ? ' score-fail' : '') }, s.overall == null ? '—' : pct(s.overall)));
      const p = el('td'); p.append(badge(s)); tr.append(p);
      const em = el('td', { class: 'contact' }), ph = el('td', { class: 'contact' });
      for (const ct of s.contacts) {
        const link = ct.kind === 'email' ? el('span', { class: 'email-text' }) : el('a', { href: `tel:${ct.value.replace(/[^\d+]/g, '')}` });
        if (ct.label) link.append(el('small', {}, ct.who ? `${ct.label} · ${ct.who}` : ct.label));
        link.append(document.createTextNode(ct.value));
        (ct.kind === 'email' ? em : ph).append(link);
      }
      if (s.inRoster === false) em.append(el('span', { class: 'not-found' }, 'Not in roster'));
      tr.append(em, ph);
      tb.append(tr);
    }
    t.append(tb);
  }

  function nextCell(s) {
    const td = el('td', { class: 'next' });
    if (!s.next) { td.append(el('span', { class: 'muted' }, 'All caught up')); return td; }
    td.append(el('span', { class: 'next-name' }, s.next.name));
    td.append(el('small', {}, s.next.zero ? 'zero: not attempted / overdue' : 'not submitted yet'));
    return td;
  }

  function setMode(mode) {
    state.listMode = mode;
    $('modeStudent').classList.toggle('on', mode === 'student'); $('modeStudent').setAttribute('aria-selected', String(mode === 'student'));
    $('modeAssignment').classList.toggle('on', mode === 'assignment'); $('modeAssignment').setAttribute('aria-selected', String(mode === 'assignment'));
  }

  function renderNotices() {
    const n = $('notices'); n.innerHTML = '';
    for (const x of state.notices) {
      const d = el('div', { class: 'notice' + (x.warn ? ' warn' : '') });
      d.innerHTML = x.html; // built only from escaped values
      n.append(d);
    }
    n.querySelectorAll('[data-action="add-roster"]').forEach(b => b.addEventListener('click', () => $('rosterInput2').click()));
  }

  // ---------- Column check panel ----------
  function renderMapping() {
    const p = $('mapping'); p.innerHTML = '';
    const m = state.map, gb = state.gb;
    p.append(el('h2', {}, 'Check the columns Outreach found'));
    p.append(el('p', { class: 'muted small-text' }, 'Gradebook exports differ between school systems. Fix anything that was guessed wrong; the dashboard updates as you go.'));
    const opts = (headers, selected, allowNone) => {
      const s = el('select');
      if (allowNone) s.append(el('option', { value: '-1' }, '— none —'));
      headers.forEach((h, i) => { const o = el('option', { value: i }, h); if (i === selected) o.selected = true; s.append(o); });
      if (selected < 0) s.value = '-1';
      return s;
    };
    const field = (label, control) => { const f = el('div', { class: 'field' }); f.append(el('label', {}, label), control); return f; };
    // Names: either one full-name column, or separate first and last name columns
    const nameFields = (box, headers, mm) => {
      const full = opts(headers, mm.first >= 0 || mm.last >= 0 ? -1 : mm.name, true);
      const f = opts(headers, mm.first, true), l = opts(headers, mm.last, true);
      full.onchange = () => { mm.name = +full.value; if (mm.name >= 0) { mm.first = mm.last = -1; f.value = l.value = '-1'; } refresh(); };
      f.onchange = () => { mm.first = +f.value; if (mm.first >= 0) full.value = '-1'; refresh(); };
      l.onchange = () => { mm.last = +l.value; if (mm.last >= 0) full.value = '-1'; refresh(); };
      const pf = opts(headers, mm.preferred ?? -1, true);
      pf.onchange = () => { mm.preferred = +pf.value; refresh(); };
      box.append(field('Full name (one column)', full), field('First name', f), field('Last name', l), field('Preferred first name (optional)', pf));
    };

    p.append(el('h3', {}, `Gradebook · ${gb.fileName}`));
    const g = el('div', { class: 'map-cols' });
    nameFields(g, gb.headers, m);
    const idS = opts(gb.headers, m.id, true); idS.onchange = () => { m.id = +idS.value; refresh(); };
    const ovS = opts(gb.headers, m.overall, true); ovS.onchange = () => { m.overall = +ovS.value; refresh(); };
    const emS = opts(gb.headers, m.email, true); emS.onchange = () => { m.email = +emS.value; refresh(); };
    g.append(field('Student identifier: External ID, ID, username or email (matches the roster)', idS), field('Overall score (none = calculate from assignments)', ovS), field('Student email in gradebook', emS));
    p.append(g);

    p.append(el('h3', {}, `Assignments (${m.assignments.filter(a => a.include).length} of ${m.assignments.length} included)`));
    p.append(el('p', { class: 'muted small-text' }, 'Leave “out of” blank if the scores are already percentages.'));
    const list = el('div', { class: 'asg-list' });
    for (const a of m.assignments) {
      const row = el('div', { class: 'asg' });
      const lab = el('label');
      const cb = el('input', { type: 'checkbox' }); cb.checked = a.include;
      cb.onchange = () => { a.include = cb.checked; refresh(); };
      lab.append(cb, el('span', { title: gb.headers[a.col] }, a.name));
      const out = el('input', { type: 'number', min: '0', class: 'outof', placeholder: '%', 'aria-label': `${a.name} is out of` });
      if (a.outOf) out.value = a.outOf;
      out.onchange = () => { a.outOf = +out.value > 0 ? +out.value : null; refresh(); };
      row.append(lab, el('small', {}, 'out of'), out);
      list.append(row);
    }
    p.append(list);
    const ra = el('div', { class: 'row-actions' });
    const all = el('button', { class: 'btn ghost small', type: 'button' }, 'Include all');
    const none = el('button', { class: 'btn ghost small', type: 'button' }, 'Include none');
    all.onclick = () => { m.assignments.forEach(a => a.include = true); refresh(); renderMapping(); };
    none.onclick = () => { m.assignments.forEach(a => a.include = false); refresh(); renderMapping(); };
    ra.append(all, none); p.append(ra);

    if (state.roster) {
      const r = state.roster, rm = state.rmap;
      p.append(el('h3', {}, `Roster · ${r.fileName}`));
      const rg = el('div', { class: 'map-cols' });
      nameFields(rg, r.headers, rm);
      const rid = opts(r.headers, rm.id, true); rid.onchange = () => { rm.id = +rid.value; refresh(); };
      rg.append(field('Student ID', rid));
      p.append(rg);
      p.append(el('p', { class: 'muted small-text' }, 'Contact columns: choose which roster columns hold emails and phone numbers.'));
      const cl = el('div', { class: 'asg-list' });
      r.headers.forEach((h, i) => {
        if ([rm.name, rm.first, rm.last, rm.id, rm.preferred].includes(i)) return;
        const row = el('div', { class: 'asg' });
        const sample = (r.rows.find(x => x[i]) || [])[i] || '';
        const lab = el('label'); lab.append(el('span', { title: sample ? `e.g. ${sample}` : '' }, h));
        const sel = el('select', { class: 'outof', style: 'width:96px', 'aria-label': `${h} is` });
        [['', 'Not used'], ['email', 'Email'], ['phone', 'Phone']].forEach(([v, t]) => sel.append(el('option', { value: v }, t)));
        const cur = rm.contacts.find(c => c.col === i);
        sel.value = cur ? cur.kind : '';
        sel.onchange = () => {
          rm.contacts = rm.contacts.filter(c => c.col !== i);
          if (sel.value) rm.contacts.push({ col: i, kind: sel.value, label: contactLabel(h, sel.value) });
          rm.contacts.sort((a, b) => a.col - b.col);
          refresh();
        };
        row.append(lab, sel); cl.append(row);
      });
      p.append(cl);
    }
  }

  // ---------- Export ----------
  function exportCSV() {
    if (state.listMode === 'assignment') return exportAssignmentCSV();
    const list = visibleStudents();
    const contactCols = [];
    for (const s of list) for (const c of s.contacts) {
      const key = `${c.kind}|${c.label}`;
      if (!contactCols.some(x => x.key === key)) contactCols.push({ key, kind: c.kind, label: c.label, header: `${c.label} ${c.kind}`.trim() });
    }
    const q = (v) => { v = String(v ?? ''); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    const pr = { 1: 'High', 2: 'Medium', 3: 'Low', 9: '' };
    // Same columns as the table on screen
    // Student first, then each guardian/parent in order; phone before email
    const rank = (l) => l === 'Student' ? '0' : '1' + l;
    contactCols.sort((x, y) => rank(x.label).localeCompare(rank(y.label), undefined, { numeric: true }) || (x.kind === 'phone' ? -1 : 1) - (y.kind === 'phone' ? -1 : 1));
    const whoLabels = [...new Set(list.flatMap(s => s.contacts.filter(c => c.who).map(c => c.label)))];
    const cols = [];
    for (const cc of contactCols) {
      if (whoLabels.includes(cc.label) && !cols.some(x => x.who === cc.label)) cols.push({ who: cc.label, header: `${cc.label} name` });
      cols.push(cc);
    }
    const head = ['Priority', 'Student', 'Student ID', 'Overall %', 'Status', 'Zeros (not attempted / overdue)', 'Assignments to follow up', 'Next to submit', ...cols.map(c => c.header), 'In roster'];
    const lines = [head.map(q).join(',')];
    for (const s of list) {
      const cvals = cols.map(cc => cc.who ? ((s.contacts.find(c => c.label === cc.who && c.who) || {}).who || '')
        : s.contacts.filter(c => `${c.kind}|${c.label}` === cc.key).map(c => c.value).join('; '));
      lines.push([pr[s.priority], s.name, s.id, s.overall == null ? '' : s.overall.toFixed(1), s.status === 'none' ? 'No score' : s.status === 'passing' ? 'Passing' : 'Failing',
        s.overdue.length, followUpText(s), s.next ? `${s.next.name}${s.next.zero ? ' (zero)' : ''}` : 'All caught up',
        ...cvals, s.inRoster == null ? '' : s.inRoster ? 'Yes' : 'No'].map(q).join(','));
    }
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' });
    const rangePart = rangeOn() ? `-overall-${fmtBound(state.rangeMin ?? 0)}-${fmtBound(state.rangeMax ?? 100)}` : '';
    const name = `outreach-list${rangePart}-${(state.className || 'class').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '')}-${state.asOf || isoLocal(new Date())}.csv`;
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Zeros first, then low scores, exactly as the tags in the table: "Essay 1: 0; Quiz 2: 62%"
  function followUpText(s) {
    return [...s.overdue.map(a => `${a.name}: 0`), ...s.failing.map(a => `${a.name}: ${pct(a.pct, 0)}`)].join('; ');
  }

  function exportAssignmentCSV() {
    const rows = assignmentRows();
    const q = (v) => { v = String(v ?? ''); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    const pr = { 1: 'High', 2: 'Medium', 3: 'Low', 9: '' };
    const head = ['Assignment', 'Student', 'Student ID', 'Score %', 'Result', 'Overall %', 'Priority', 'Emails', 'Phones'];
    const lines = [head.map(q).join(',')];
    for (const { a, s, c } of rows) {
      lines.push([a.name, s.name, s.id, c.kind === 'overdue' ? 0 : c.pct.toFixed(1), c.kind === 'overdue' ? 'Zero (not attempted / overdue)' : `Below ${state.passMark}%`,
        s.overall == null ? '' : s.overall.toFixed(1), pr[s.priority],
        s.contacts.filter(x => x.kind === 'email').map(x => `${x.label}${x.who ? ' (' + x.who + ')' : ''}: ${x.value}`).join('; '),
        s.contacts.filter(x => x.kind === 'phone').map(x => `${x.label}${x.who ? ' (' + x.who + ')' : ''}: ${x.value}`).join('; ')].map(q).join(','));
    }
    const asg = state.asgSel === 'all' ? 'all-assignments' : (state.assignments.find(a => a.col === state.asgSel) || {}).name || 'assignment';
    downloadText(lines.join('\r\n'), `${asg.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '')}-${state.asgKind}-${state.asOf || isoLocal(new Date())}.csv`);
  }
  function downloadText(text, name) {
    const blob = new Blob(['\uFEFF' + text], { type: 'text/csv' });
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function copyEmails() {
    const source = state.listMode === 'assignment' ? [...new Map(assignmentRows().map(r => [r.s.i, r.s])).values()] : visibleStudents();
    const emails = [...new Set(source.flatMap(s => s.contacts.filter(c => c.kind === 'email').map(c => c.value)))];
    if (!emails.length) return toast('No email addresses in this list.');
    const text = emails.join('; ');
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = el('textarea'); ta.value = text; document.body.append(ta); ta.select();
      try { document.execCommand('copy'); } catch (e2) {}
      ta.remove();
    }
    toast(`Copied ${emails.length} email ${emails.length === 1 ? 'address' : 'addresses'}. Paste them into BCC.`);
  }

  // ---------- Page flow ----------
  function refresh() {
    compute();
    $('dashTitle').textContent = state.className || 'Class overview';
    const bits = [`Gradebook as of ${niceDate(state.asOf)}`, `${state.students.length} students`, `${state.assignments.length} ${state.assignments.length === 1 ? 'assignment' : 'assignments'}`, `passing score ${state.passMark}%`];
    $('dashSub').textContent = bits.join(' · ');
    $('addRosterBtn').hidden = !!state.roster;
    renderNotices(); renderKpis(); renderCharts(); renderList();
  }

  function showDashboard() {
    $('setup').hidden = true; $('dashboard').hidden = false; $('topbarActions').hidden = false;
    $('passInline').value = state.passMark;
    state.view = 'outreach'; state.assignmentFilter = null; state.search = ''; $('search').value = '';
    state.rangeMin = state.rangeMax = null; $('rangeMin').value = $('rangeMax').value = ''; $('rangeClear').hidden = true; $('rangeTip').hidden = false;
    $('rangeMin').parentElement.classList.remove('active');
    setMode('student'); state.asgSel = 'all'; state.asgKind = 'failing'; state.asgSortKey = 'assignment'; state.asgSortDir = 1;
    $('mapping').hidden = true; $('mappingBtn').setAttribute('aria-expanded', 'false');
    refresh();
    window.scrollTo(0, 0);
  }

  function showError(msg) { const e = $('error'); e.textContent = msg; e.hidden = !msg; }

  // ---------- Excel (.xlsx) reading, built in: no outside libraries, nothing leaves the browser ----------
  // Small DEFLATE decoder (the compression used inside .xlsx files), so Excel reading works the same in every browser
  function inflateRaw(src, sizeHint) {
    let pos = 0, bitBuf = 0, bitCnt = 0;
    let out = new Uint8Array(Math.max(1024, sizeHint || src.length * 4)), outLen = 0;
    const ensure = (n) => { if (outLen + n > out.length) { const g = new Uint8Array(Math.max(out.length * 2, outLen + n)); g.set(out.subarray(0, outLen)); out = g; } };
    const bit = () => {
      if (!bitCnt) { if (pos >= src.length) throw new Error('Unexpected end of data'); bitBuf = src[pos++]; bitCnt = 8; }
      const b = bitBuf & 1; bitBuf >>= 1; bitCnt--; return b;
    };
    const bits = (n) => { let v = 0; for (let i = 0; i < n; i++) v |= bit() << i; return v; };
    const huff = (lengths) => {
      const counts = new Uint16Array(16), offs = new Uint16Array(16), syms = new Uint16Array(lengths.length);
      for (const l of lengths) counts[l]++;
      counts[0] = 0;
      for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
      for (let i = 0; i < lengths.length; i++) if (lengths[i]) syms[offs[lengths[i]]++] = i;
      return { counts, syms };
    };
    const decode = (h) => {
      let code = 0, first = 0, index = 0;
      for (let len = 1; len < 16; len++) {
        code |= bit();
        const count = h.counts[len];
        if (code - count < first) return h.syms[index + (code - first)];
        index += count; first += count; first <<= 1; code <<= 1;
      }
      throw new Error('Bad compressed data');
    };
    const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
    let fixedL = null, fixedD = null;
    let final = 0;
    do {
      final = bit();
      const type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        const len = src[pos] | (src[pos + 1] << 8); pos += 4;
        ensure(len); out.set(src.subarray(pos, pos + len), outLen); outLen += len; pos += len;
        continue;
      }
      let lh, dh;
      if (type === 1) {
        if (!fixedL) {
          const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
          fixedL = huff(l); fixedD = huff(new Uint8Array(30).fill(5));
        }
        lh = fixedL; dh = fixedD;
      } else if (type === 2) {
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) cl[ORDER[i]] = bits(3);
        const clh = huff(cl);
        const lengths = new Uint8Array(hlit + hdist);
        for (let i = 0; i < hlit + hdist;) {
          const sym = decode(clh);
          if (sym < 16) { lengths[i++] = sym; continue; }
          let prev = 0, rep;
          if (sym === 16) { if (!i) throw new Error('Bad compressed data'); prev = lengths[i - 1]; rep = 3 + bits(2); }
          else if (sym === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          while (rep--) lengths[i++] = prev;
        }
        lh = huff(lengths.subarray(0, hlit)); dh = huff(lengths.subarray(hlit));
      } else throw new Error('Bad compressed data');
      for (;;) {
        const sym = decode(lh);
        if (sym < 256) { ensure(1); out[outLen++] = sym; continue; }
        if (sym === 256) break;
        const li = sym - 257;
        const len = LBASE[li] + bits(LEXT[li]);
        const ds = decode(dh);
        const dist = DBASE[ds] + bits(DEXT[ds]);
        if (dist > outLen) throw new Error('Bad compressed data');
        ensure(len);
        for (let k = 0; k < len; k++, outLen++) out[outLen] = out[outLen - dist];
      }
    } while (!final);
    return out.subarray(0, outLen);
  }

  async function unzip(buf) {
    const b = new Uint8Array(buf), dv = new DataView(buf);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('That Excel file looks damaged. Try saving it again, or save it as CSV.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = {};
    const dec = new TextDecoder();
    for (let n = 0; n < count && dv.getUint32(p, true) === 0x02014b50; n++) {
      const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
      entries[name] = { method, size, usize, local };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return async (name) => {
      const e = entries[name];
      if (!e) return null;
      const start = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
      const data = b.subarray(start, start + e.size);
      if (e.method === 0) return dec.decode(data);
      if (e.method !== 8) throw new Error('That Excel file uses a format this site can’t read. Save it as CSV and try again.');
      try { return dec.decode(inflateRaw(data, e.usize)); }
      catch (err) { throw new Error('That Excel file couldn’t be opened. Try opening it in Excel or Google Sheets and saving it again as .xlsx or CSV.'); }
    };
  }

  async function readXlsx(buf) {
    const get = await unzip(buf);
    const xml = (t) => t ? new DOMParser().parseFromString(t, 'application/xml') : null;
    const byTag = (node, tag) => node ? [...node.getElementsByTagName(tag)] : [];
    const textOf = (node) => byTag(node, 't').map(t => t.textContent).join('');

    // First worksheet in the workbook's own order
    const wb = xml(await get('xl/workbook.xml'));
    if (!wb) throw new Error('That doesn’t look like an Excel workbook. Save it as .xlsx or CSV and try again.');
    const rels = xml(await get('xl/_rels/workbook.xml.rels'));
    const sheetEl = byTag(wb, 'sheet').find(s => s.getAttribute('state') !== 'hidden') || byTag(wb, 'sheet')[0];
    let path = 'xl/worksheets/sheet1.xml';
    if (sheetEl && rels) {
      const rid = sheetEl.getAttribute('r:id') || sheetEl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const rel = byTag(rels, 'Relationship').find(r => r.getAttribute('Id') === rid);
      if (rel) { const tgt = rel.getAttribute('Target'); path = tgt.startsWith('/') ? tgt.slice(1) : 'xl/' + tgt.replace(/^\.\//, ''); }
    }
    const sheet = xml(await get(path));
    if (!sheet) throw new Error('Could not find a worksheet in that Excel file.');
    const shared = byTag(xml(await get('xl/sharedStrings.xml')), 'si').map(textOf);

    // Number formats: turn 0.915 shown as "91.5%" into 91.5, and date serials into 2026-12-04
    const styles = xml(await get('xl/styles.xml'));
    const custom = {};
    byTag(styles, 'numFmt').forEach(f => { custom[f.getAttribute('numFmtId')] = f.getAttribute('formatCode') || ''; });
    const cellXfs = styles ? byTag(styles.getElementsByTagName('cellXfs')[0], 'xf').map(x => +x.getAttribute('numFmtId') || 0) : [];
    const kindOf = (styleIdx) => {
      const id = cellXfs[styleIdx] ?? 0;
      if (id === 9 || id === 10) return 'pct';
      if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return 'date';
      const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      if (code.includes('%')) return 'pct';
      if (/[dmy]/i.test(code) && !/0|#/.test(code)) return 'date';
      return 'num';
    };
    const clean = (n) => String(+n.toPrecision(12));
    const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

    const rows = [];
    for (const row of byTag(sheet, 'row')) {
      const out = [];
      let next = 0;
      for (const c of byTag(row, 'c')) {
        const ref = c.getAttribute('r');
        const ci = ref ? colIndex(ref) : next;
        next = ci + 1;
        const t = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
        let val = '';
        if (t === 's') val = shared[+v] ?? '';
        else if (t === 'inlineStr') val = textOf(c.getElementsByTagName('is')[0]);
        else if (t === 'str' || t === 'e') val = v;
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else if (v !== '') {
          const n = +v, k = kindOf(+c.getAttribute('s') || 0);
          if (k === 'pct') val = clean(n * 100) + '%';
          else if (k === 'date' && n > 0 && n < 2958466) {
            const d = new Date(Math.round((n - 25569) * 864e5));
            val = d.toISOString().slice(0, 10);
          } else val = clean(n);
        }
        out[ci] = val;
      }
      const r = row.getAttribute('r');
      rows[r ? +r - 1 : rows.length] = Array.from(out, x => x ?? '');
    }
    return Array.from(rows, r => r || []);
  }

  // Old ".xls" downloads are often really a web-page table or tab-separated text
  function readHtmlTable(text) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const table = doc.querySelector('table');
    if (!table) return null;
    return [...table.rows].map(tr => [...tr.cells].flatMap(td => [td.textContent.trim(), ...Array(Math.max(0, (td.colSpan || 1) - 1)).fill('')]));
  }

  function readFile(file, cb) {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) return showError('That file is too large (over 50 MB).');
    const run = (data) => { try { showError(''); cb(data, file); } catch (e) { showError(e.message); toast(e.message); } };
    const fail = (e) => { const msg = e && e.message ? e.message : 'Could not read that file.'; showError(msg); toast(msg); };
    const r = new FileReader();
    r.onerror = () => fail();
    r.onload = async () => {
      try {
        const buf = r.result, head = new Uint8Array(buf.slice(0, 8));
        const isZip = head[0] === 0x50 && head[1] === 0x4b;                                   // .xlsx (any extension)
        const isOldXls = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
        if (isZip) return run(await readXlsx(buf));
        if (isOldXls) throw new Error('This is an older Excel file (.xls). In Excel choose File → Save As → “Excel Workbook (.xlsx)” or “CSV”, then upload that file.');
        let text = new TextDecoder('utf-8').decode(buf);
        if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);    // older Excel CSVs
        if (/^\s*</.test(text)) { const rows = readHtmlTable(text); if (rows) return run(rows); }
        run(text);
      } catch (e) { fail(e); }
    };
    r.readAsArrayBuffer(file);
  }

  function onGradebook(text, file) {
    const guess = loadGradebook(text, file.name, file.lastModified);
    if (!$('classInput').value) $('classInput').value = guess.className;
    $('asOfInput').value = guess.asOf;
    $('gbStatus').textContent = `✓ ${file.name} · ${state.gb.rows.length} students, ${state.map.assignments.length} assignments`;
    $('gbDrop').classList.add('done');
    $('buildBtn').disabled = false;
  }
  function onRoster(text, file) {
    loadRoster(text, file.name);
    $('rosterStatus').textContent = `✓ ${file.name} · ${state.roster.rows.length} students`;
    $('rosterDrop').classList.add('done');
  }

  function build() {
    if (!state.gb) return showError('Add the gradebook file first.');
    state.className = $('classInput').value.trim();
    state.asOf = $('asOfInput').value || isoLocal(new Date());
    const pm = +$('passInput').value;
    state.passMark = pm > 0 && pm <= 100 ? pm : 70;
    saveSettings();
    showDashboard();
  }

  function setupDrop(zone, input, handler) {
    input.addEventListener('change', (e) => { readFile(e.target.files[0], handler); e.target.value = ''; });
    ['dragenter', 'dragover'].forEach(t => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(t => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.remove('over'); }));
    zone.addEventListener('drop', (e) => readFile(e.dataTransfer.files[0], handler));
  }

  // ---------- Sample files (generated, so they also work when the page is opened from disk) ----------
  function sampleFiles() {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const firsts = ['Ava', 'Liam', 'Sofia', 'Noah', 'Mia', 'Ethan', 'Isabella', 'Lucas', 'Amara', 'Mateo', 'Chloe', 'Elijah', 'Zoe', 'Jayden', 'Priya', 'Oliver', 'Layla', 'Diego', 'Hana', 'Caleb', 'Nora', 'Omar', 'Grace', 'Theo', 'Maya', 'Isaac'];
    const lasts = ['Martinez', 'Johnson', 'Nguyen', 'Williams', 'Patel', 'Brown', 'Garcia', 'Kim', 'Okafor', 'Lopez', 'Davis', 'Hernandez', 'Wilson', 'Thomas', 'Shah', 'Moore', 'Ali', 'Ramirez', 'Sato', 'Jackson', 'White', 'Hassan', 'Clark', 'Lewis', 'Reyes', 'Walker'];
    const asg = [['Syllabus Quiz', 10], ['Essay 1: Personal Narrative', 100], ['Vocabulary Quiz 1', 20], ['Reading Log Week 3', 10], ['Unit 1 Test', 50],
      ['Poetry Analysis', 40], ['Vocabulary Quiz 2', 20], ['Group Presentation', 50], ['Essay 2: Argument', 100], ['Unit 2 Test', 50], ['Reading Log Week 9', 10], ['Final Project Draft', 30]];
    const students = firsts.map((f, i) => ({ f, l: lasts[i], user: `${f.toLowerCase()}.${lasts[i].toLowerCase()}`, skill: 0.55 + rnd() * 0.45, effort: rnd() }));
    const q = (v) => /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    // Buzz-style score export: identifier columns, course grade, then one column per activity (percentages)
    const g = [['Last Name', 'First Name', 'Username', 'Course Grade', ...asg.map(([n]) => n)].map(q).join(',')];
    for (const s of students) {
      let sum = 0, n = 0;
      const cells = asg.map(([, pts], ai) => {
        if (ai >= 11) return '';                                // not graded yet
        if (rnd() < 0.03) return 'EX';
        n++;
        if (rnd() < 0.02 + 0.22 * (1 - s.effort) ** 2) return '0';  // missing work
        const v = Math.round(Math.max(0.3, Math.min(1, s.skill + (rnd() - 0.4) * 0.35)) * 100);
        sum += v;
        return String(v);
      });
      g.push([s.l, s.f, s.user, `${(sum / n).toFixed(1)}%`, ...cells].map(q).join(','));
    }
    // Genius-style roster: student and parent contact details; student phone is sometimes blank
    const r = ['Last Name,First Name,Grade,Student Email,Student Number,Parent Name,Parent Email,Parent Number'];
    const phone = () => `${['312', '773', '708'][Math.floor(rnd() * 3)]}-555-${String(1000 + Math.floor(rnd() * 8999))}`;
    students.forEach((s, i) => {
      if (i === 17) return; // one student missing from the roster, to show the notice
      const pFirst = ['Maria', 'James', 'Linh', 'Robert', 'Anita', 'David', 'Rosa', 'Kevin'][i % 8];
      r.push([s.l, s.f, '10', `${s.user}@students.example.edu`, rnd() < 0.35 ? '' : phone(), `${pFirst} ${s.l}`,
        rnd() < 0.15 ? '' : `${pFirst.toLowerCase()}.${s.l.toLowerCase()}@example.com`, phone()].map(q).join(','));
    });
    return { gradebook: g.join('\n') + '\n', roster: r.join('\n') + '\n' };
  }



  // ---------- Events ----------
  setupDrop($('gbDrop'), $('gbInput'), onGradebook);
  setupDrop($('rosterDrop'), $('rosterInput'), onRoster);
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  $('passInput').value = state.passMark;
  $('buildBtn').addEventListener('click', build);
  $('sampleBtn').addEventListener('click', () => {
    const s = sampleFiles();
    onGradebook(s.gradebook, { name: 'English 10 Period 3 scores 2026-12-04.csv' });
    onRoster(s.roster, { name: 'Genius roster.csv' });
    build();
  });
  $('rosterInput2').addEventListener('change', (e) => {
    readFile(e.target.files[0], (text, file) => { onRoster(text, file); refresh(); if (!$('mapping').hidden) renderMapping(); toast('Roster added.'); });
    e.target.value = '';
  });
  $('addRosterBtn').addEventListener('click', () => $('rosterInput2').click());
  $('startOverBtn').addEventListener('click', () => {
    state.gb = state.roster = state.map = state.rmap = null;
    ['gbDrop', 'rosterDrop'].forEach(id => $(id).classList.remove('done'));
    $('gbStatus').textContent = $('rosterStatus').textContent = 'Drop file here or click to choose';
    $('classInput').value = ''; $('buildBtn').disabled = true;
    $('dashboard').hidden = true; $('topbarActions').hidden = true; $('setup').hidden = false;
  });
  $('printBtn').addEventListener('click', () => window.print());
  $('passInline').addEventListener('change', (e) => {
    const v = +e.target.value; if (!(v > 0 && v <= 100)) { e.target.value = state.passMark; return; }
    state.passMark = v; $('passInput').value = v; saveSettings(); refresh();
  });
  $('mappingBtn').addEventListener('click', () => {
    const p = $('mapping'); p.hidden = !p.hidden;
    $('mappingBtn').setAttribute('aria-expanded', String(!p.hidden));
    if (!p.hidden) renderMapping();
  });
  let st;
  $('search').addEventListener('input', (e) => { clearTimeout(st); st = setTimeout(() => { state.search = e.target.value; renderList(); }, 120); });
  $('exportBtn').addEventListener('click', exportCSV);
  const setOrder = (o) => {
    state.asgOrder = o;
    $('orderMost').classList.toggle('on', o === 'most'); $('orderMost').setAttribute('aria-selected', String(o === 'most'));
    $('orderCourse').classList.toggle('on', o === 'course'); $('orderCourse').setAttribute('aria-selected', String(o === 'course'));
    renderCharts();
  };
  $('orderMost').addEventListener('click', () => setOrder('most'));
  $('orderCourse').addEventListener('click', () => setOrder('course'));
  const readBound = (id) => { const v = $(id).value.trim(); if (v === '') return null; const n = Math.max(0, Math.min(100, +v)); return isNaN(n) ? null : n; };
  let rangeTimer;
  ['rangeMin', 'rangeMax'].forEach(id => {
    $(id).addEventListener('input', () => { clearTimeout(rangeTimer); rangeTimer = setTimeout(() => setRange(readBound('rangeMin'), readBound('rangeMax'), false, true), 400); });
    $(id).addEventListener('change', () => { clearTimeout(rangeTimer); setRange(readBound('rangeMin'), readBound('rangeMax')); });
  });
  $('rangeClear').addEventListener('click', () => setRange(null, null));
  $('modeStudent').addEventListener('click', () => { setMode('student'); renderCharts(); renderList(); });
  $('modeAssignment').addEventListener('click', () => { setMode('assignment'); renderCharts(); renderList(); });
  $('asgSelect').addEventListener('change', (e) => {
    state.asgSel = e.target.value === 'all' ? 'all' : +e.target.value;
    if (state.asgSel === 'all') { state.asgSortKey = 'assignment'; state.asgSortDir = 1; }
    renderCharts(); renderList();
  });
  $('copyBtn').addEventListener('click', copyEmails);
  let rt;
  window.addEventListener('resize', () => { if ($('dashboard').hidden) return; clearTimeout(rt); rt = setTimeout(renderCharts, 150); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (!$('dashboard').hidden) { renderKpis(); renderCharts(); } });
})();
