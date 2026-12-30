"""Exercise a disposable SRM database and local API. See scripts/test-procurement.sh."""
import datetime as dt
import json
import os
import secrets
import subprocess
import urllib.error
import urllib.request

db = os.environ['SMOKE_DB']
assert db.startswith('srm_smoke_')
password = secrets.token_hex(20)
base = 'http://127.0.0.1:8091/api/v1/'
tokens = {}
suffix = secrets.token_hex(4)


def sql(statement):
    return subprocess.check_output(['docker', 'exec', '-i', os.environ['PG_CONTAINER'],
        'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'srm_user', '-d', db],
        input=statement, text=True).strip()


def api(role, path, data=None, method='POST', expected_error=None):
    headers = {'Content-Type': 'application/json'}
    if role:
        headers['Authorization'] = 'Bearer ' + tokens[role]
    request = urllib.request.Request(base + path, json.dumps(data).encode() if data else None,
                                     headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            body = json.load(response)
    except urllib.error.HTTPError as error:
        if error.code == expected_error:
            print(method, path, 'expected', error.code)
            return
        raise RuntimeError(f'{method} {path} {error.code}: {error.read()[:300]}') from None
    assert expected_error is None, path
    assert body['success'], path
    print(method, path, 'OK', flush=True)
    return body['data']


def login(role):
    tokens[role] = api(None, 'auth/login', dict(email=role + suffix + '@example.test',
                                               password=password))['accessToken']


sql('CREATE EXTENSION IF NOT EXISTS pgcrypto')
ids = {}
for role, code in [('admin', 'SRM_ADMIN'), ('buyer', 'PROCUREMENT_BUYER'),
                   ('first', 'PROCUREMENT_APPROVER'), ('second', 'PROCUREMENT_APPROVER')]:
    ids[role] = sql(f"""
        WITH u AS (INSERT INTO srm.app_user(email,password_hash,full_name,account_status)
        VALUES ('{role}{suffix}@example.test',crypt('{password}',gen_salt('bf')), '{role}', 'ACTIVE')
        RETURNING user_id)
        INSERT INTO srm.user_role(user_id,role_id)
        SELECT user_id,role_id FROM u,srm.role WHERE role_code='{code}' RETURNING user_id;
    """)
    login(role)

supplier = api(None, 'supplier/register', dict(legalName='Test Industries ' + suffix,
    contactName='Test Supplier', email='supplier' + suffix + '@example.test',
    password=password, countryCode='IN', phone='9876543210', addressLine1='Test Street',
    city='Delhi', stateRegion='Delhi', postalCode='110001'))['supplierId']
login('supplier')
api('supplier', f'supplier/profiles/{supplier}/submit')
api('admin', f'suppliers/{supplier}/start-review')
api('admin', f'suppliers/{supplier}/decision', dict(decision='APPROVE', remarks='Verified'))
deadline = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=7)
rfq = api('buyer', 'rfqs', dict(title='Test procurement', currencyCode='INR',
    submissionDeadline=deadline.isoformat(), lines=[dict(sapMaterialCode='MAT1',
    description='Steel', quantity=10, uomCode='KG')]))
path = 'rfqs/' + rfq['rfqId']
api('buyer', path + '/invitations', dict(supplierIds=[supplier]))
api('buyer', path + '/publish')
quote = 'supplier/' + path + '/quotation'
api('supplier', quote, dict(currencyCode='INR', validityDate=deadline.date().isoformat(),
    paymentTerms='Net 30', leadTimeDays=3, lines=[dict(rfqLineId=rfq['lines'][0]['rfqLineId'],
    basicUnitPrice=100)]), 'PUT')
api('supplier', quote + '/submit')
rounds = api('buyer', path + '/negotiations', dict(supplierIds=[supplier],
    responseDeadline=deadline.isoformat(), initialRequest='Confirm lead time'))
round_id = rounds[0]['negotiationRoundId']
api('supplier', f'supplier/negotiations/{round_id}/messages', dict(message='Three days confirmed'))
api('buyer', path + f'/negotiations/{round_id}/close', dict(outcome='AGREED', remarks='Confirmed'))
evaluation = api('buyer', path + '/evaluations', dict(supplierId=supplier,
    technicalStatus='TECHNICALLY_ACCEPTED', technicalRemarks='Matches specification',
    commercialRemarks='Within budget', recommendSupplier=True,
    recommendationJustification='Meets quality and price criteria'))
api('admin', 'approval-policies', dict(policyCode='TEST' + suffix.upper(), policyName='Two stages',
    currencyCode='INR', minimumAmount=0, approverUserIds=[ids['first'], ids['second']],
    reason='Test procurement'))
approval = api('buyer', path + '/award-approvals',
    dict(recommendationId=evaluation['recommendations'][0]['recommendationId']))
for role in ['first', 'second']:
    tasks = api(role, 'approvals/my-tasks', method='GET')
    task = next(t for t in tasks if t['rfqId'] == rfq['rfqId'])
    api(role, 'approvals/tasks/' + task['approvalTaskId'] + '/decision',
        dict(decision='APPROVE', comments='Approved'))
api('buyer', path + '/award', expected_error=400)
award = api('buyer', path + '/award?approvalRequestId=' + approval['approvalRequestId'])
assert award['supplierId'] == supplier
api('buyer', path + '/award?approvalRequestId=' + approval['approvalRequestId'], expected_error=409)
assert award['approvedValue'] == 1000
api('admin', f'suppliers/{supplier}/sap-vendor-mappings',
    dict(sapSystemCode='TEST', sapVendorCode='VENDOR1', reason='Test mapping'), 'PUT')
pir = api('buyer', 'awards/' + award['awardId'] + '/sap-pir', dict(sapSystemCode='TEST'))
assert pir['status'] == 'QUEUED'
assert sql("SELECT count(*) FROM srm.notification WHERE event_type='AWARD_SELECTED' AND channel='EMAIL' AND delivery_status='QUEUED'") == '1'
assert api('buyer', 'reports/dashboard', method='GET')['awards'] == 1
api('supplier', 'notifications', method='GET')
print('Verified award, SAP PIR outbox, queued email, dashboard and notifications.')
