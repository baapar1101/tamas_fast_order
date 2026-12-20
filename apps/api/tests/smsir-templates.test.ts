import { test } from 'node:test';
import assert from 'node:assert/strict';
import { smsIrTemplateFor } from '../src/services/sms.js';

test('a linked sms.ir template gets the variables its text uses', () => {
  const template = smsIrTemplateFor(
    'sms_template_order_new',
    { name: 'امیر', order_code: 'T123', status: 'جدید' },
    { sms_smsir_template_order_new: ' 383196 ' },
  );
  assert.deepEqual(template, {
    templateId: '383196',
    parameters: [{ name: 'NAME', value: 'امیر' }, { name: 'ORDER_CODE', value: 'T123' }],
  });
});

test('other templates receive every site variable in capitals', () => {
  const template = smsIrTemplateFor('sms_template_order_shipped', { name: 'امیر', order_code: 'T1', status: 'ارسال‌شده' }, { sms_smsir_template_order_shipped: '9' });
  assert.deepEqual(template?.parameters.map((item) => item.name), ['NAME', 'ORDER_CODE', 'STATUS']);
});

test('no template, or a non-numeric id, falls back to plain text', () => {
  assert.equal(smsIrTemplateFor('sms_template_order_new', { name: 'a' }, {}), undefined);
  assert.equal(smsIrTemplateFor('sms_template_order_new', { name: 'a' }, { sms_smsir_template_order_new: 'abc' }), undefined);
});

test('an empty value is sent as a dash so sms.ir accepts it', () => {
  const template = smsIrTemplateFor('sms_template_user_approved', { name: '' }, { sms_smsir_template_user_approved: '5' });
  assert.deepEqual(template?.parameters, [{ name: 'NAME', value: '-' }]);
});
