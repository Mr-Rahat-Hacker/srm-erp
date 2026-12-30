// Run through demo.sh only. All addresses and transactions are fictional.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const password = readFileSync(0, 'utf8');
assert(/^[ -~]{12,72}$/.test(password));
const email = name => name + '@demo.test';
const tokens = {};
const ids = {};
const staff = {
  super: 'SUPER_ADMIN', admin: 'SRM_ADMIN', buyer: 'PROCUREMENT_BUYER',
  verifier: 'SUPPLIER_VERIFIER', first: 'PROCUREMENT_APPROVER',
  second: 'PROCUREMENT_APPROVER', auditor: 'AUDITOR'
};

function sql(input) {
  return execFileSync('docker', ['exec', '-i', process.env.PG_CONTAINER, 'psql',
    '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'srm_user', '-d', 'srm_demo'],
    { input, encoding: 'utf8' }).trim();
}

assert.equal(sql('SELECT count(*) FROM srm.app_user;'), '0', 'Expected an empty demo database');
sql(`BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TEMP TABLE tmp_password (encoded text);
COPY tmp_password FROM STDIN;
${Buffer.from(password).toString('base64')}
\\.
${Object.entries(staff).map(([name, role]) => `
WITH u AS (
  INSERT INTO srm.app_user(email, password_hash, full_name, account_status)
  SELECT '${email(name)}', crypt(convert_from(decode(encoded,'base64'),'UTF8'), gen_salt('bf',12)),
         'Demo ${name}', 'ACTIVE' FROM tmp_password RETURNING user_id
)
INSERT INTO srm.user_role(user_id,role_id)
SELECT user_id,role_id FROM u,srm.role WHERE role_code='${role}';`).join('\n')}
COMMIT;`);

async function api(user, path, data, method = 'POST') {
  const headers = {};
  if (user) headers.Authorization = 'Bearer ' + tokens[user];
  const multipart = data instanceof FormData;
  if (!multipart && data) headers['Content-Type'] = 'application/json';
  const res = await fetch('http://127.0.0.1:8080/api/v1/' + path, {
    method, headers, body: multipart ? data : JSON.stringify(data), redirect: 'error'
  });
  const result = await res.json();
  if (!res.ok || !result.success) throw Error(path + ' ' + res.status + ' ' + result.message);
  return result.data;
}

async function login(name) {
  const account = await api(null, 'auth/login', { email: email(name), password });
  tokens[name] = account.accessToken;
  ids[name] = account.userId;
}
for (const name of Object.keys(staff)) await login(name);
await api('admin', 'approval-policies', {
  policyCode: 'DEMO_INR', policyName: 'Two stage INR approval', currencyCode: 'INR',
  minimumAmount: 0, approverUserIds: [ids.first, ids.second], reason: 'Training'
});

const suppliers = {};
for (const [name, company, city] of [
  ['steel', 'Demo Steel Works', 'Pune'], ['alloy', 'Demo Alloy Forge', 'Delhi'],
  ['pending', 'Demo Precision Parts', 'Surat'], ['draft', 'Demo Motors', 'Jaipur']
]) {
  const { supplierId } = await api(null, 'supplier/register', {
    legalName: company, contactName: 'Demo ' + name, email: email(name), password,
    addressLine1: '12 Sample Industrial Park', city, countryCode: 'IN'
  });
  suppliers[name] = supplierId;
  await login(name);
  if (name === 'draft') continue;
  const path = 'suppliers/' + supplierId;
  const form = new FormData();
  form.append('documentType', 'OTHER');
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  form.append('file', new Blob([pixel], { type: 'image/png' }), 'demo-placeholder.png');
  const doc = await api(name, path + '/documents', form);
  await api(name, 'supplier/profiles/' + supplierId + '/submit');
  if (name === 'pending') continue;
  await api('verifier', path + '/start-review');
  await api('verifier', path + '/documents/' + doc.documentId + '/review',
    { decision: 'VERIFY', remarks: 'Demo only' });
  await api('verifier', path + '/decision', { decision: 'APPROVE', remarks: 'Demo only' });
}
console.log('Created 7 staff logins and 4 suppliers.');
const deadline = days => new Date(Date.now() + days * 86400000).toISOString();
const winner = suppliers.steel;
await api('admin', 'suppliers/' + winner + '/sap-vendor-mappings',
  { sapSystemCode: 'TEST', sapVendorCode: 'DEMO001', reason: 'Training' }, 'PUT');

async function scenario(stage, material, price) {
  const title = 'Demo ' + material + ' - ' + stage;
  const rfq = await api('buyer', 'rfqs', {
    title, submissionDeadline: deadline(14), currencyCode: 'INR', plantCode: 'P100',
    lines: [{ sapMaterialCode: 'MAT-' + price, description: material, quantity: 100, uomCode: 'EA' }]
  });
  const path = 'rfqs/' + rfq.rfqId;
  await api('buyer', path + '/invitations', { supplierIds: [winner, suppliers.alloy] });
  await api('buyer', path + '/publish');
  console.log(title);
  if (stage === 'Open') return;
  for (const name of ['steel', 'alloy']) {
    const quote = 'supplier/' + path + '/quotation';
    await api(name, quote, {
      currencyCode: 'INR', validityDate: deadline(45).slice(0, 10), paymentTerms: 'Net 30',
      leadTimeDays: 7, lines: [{ rfqLineId: rfq.lines[0].rfqLineId,
        basicUnitPrice: name === 'steel' ? price : price + 25 }]
    }, 'PUT');
    await api(name, quote + '/submit');
  }
  if (stage === 'Compare') return;
  if (stage === 'Negotiate') {
    await api('buyer', path + '/negotiations', { supplierIds: [winner],
      responseDeadline: deadline(5), initialRequest: 'Can you deliver in five days?' });
    return;
  }
  const evaluation = await api('buyer', path + '/evaluations', {
    supplierId: winner, technicalStatus: 'TECHNICALLY_ACCEPTED', technicalRemarks: 'Meets specification',
    commercialRemarks: 'Lowest cost', recommendSupplier: true, recommendationJustification: 'Lowest qualifying bid'
  });
  const approval = await api('buyer', path + '/award-approvals',
    { recommendationId: evaluation.recommendations[0].recommendationId });
  for (const role of ['first', 'second']) {
    if (stage === role) return;
    const tasks = await api(role, 'approvals/my-tasks', undefined, 'GET');
    const task = tasks.find(t => t.rfqId === rfq.rfqId);
    await api(role, 'approvals/tasks/' + task.approvalTaskId + '/decision',
      { decision: 'APPROVE', comments: 'Reviewed in training' });
  }
  const award = await api('buyer', path + '/award?approvalRequestId=' + approval.approvalRequestId);
  const pir = await api('buyer', 'awards/' + award.awardId + '/sap-pir', { sapSystemCode: 'TEST' });
  assert.equal(pir.status, 'QUEUED');
}
await scenario('Open', 'Washers', 12);
await scenario('Compare', 'Bearings', 220);
await scenario('Negotiate', 'Shafts', 480);
await scenario('first', 'Gears', 650);
await scenario('second', 'Valves', 810);
await scenario('Awarded', 'Pumps', 1800);
const report = await api('buyer', 'reports/dashboard', undefined, 'GET');
assert.equal(report.awards, 1);
for (const role of ['first', 'second']) {
  assert((await api(role, 'approvals/my-tasks', undefined, 'GET')).length > 0);
}
console.log('Verified logins, approval tasks, dashboard and queued SAP event.');
